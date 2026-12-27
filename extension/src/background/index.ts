import { pickBestCandidate, scoreCandidate } from "./arbitrator";
import { PopupTracker, snapshotTabs } from "./tabs";
import type { FrameMediaCandidate, TopIntelligenceSnapshot } from "../shared/protocol";

const WS_URL = "ws://127.0.0.1:8765/ws/extension";

const candidates = new Map<string, FrameMediaCandidate>();
const topIntel = new Map<number, TopIntelligenceSnapshot>();
const popups = new PopupTracker();

let ws: WebSocket | null = null;
let autoClosePopups = false;
let heartbeatId: ReturnType<typeof setInterval> | null = null;

function keyFor(tabId: number, frameId: number): string {
  return `${tabId}:${frameId}`;
}

const STALE_CANDIDATE_MS = 6000;

function pruneStaleCandidates(): void {
  const now = Date.now();
  for (const [k, c] of candidates.entries()) {
    if (now - c.updatedAt > STALE_CANDIDATE_MS) {
      candidates.delete(k);
    }
  }
}

async function emitState(): Promise<void> {
  if (!ws || ws.readyState !== WebSocket.OPEN) return;
  pruneStaleCandidates();
  const tabs = await snapshotTabs(popups);
  const activeTab = tabs.find((t) => t.active);
  const audibleIds = new Set(tabs.filter((t) => t.audible).map((t) => t.id));
  const best = pickBestCandidate(Array.from(candidates.values()), activeTab?.id ?? null, audibleIds);
  const intel = best ? topIntel.get(best.tabId) : activeTab ? topIntel.get(activeTab.id) : undefined;

  ws.send(
    JSON.stringify({
      type: "ext:state",
      payload: {
        connected: true,
        media: best
          ? {
              source: "opera",
              tabId: best.tabId,
              frameId: best.frameId,
              title: intel?.title || best.title || activeTab?.title || "Opera GX",
              site: intel?.site || best.site,
              paused: best.paused,
              currentTime: best.currentTime,
              duration: best.duration,
              playbackRate: best.playbackRate,
              volume: best.volume,
              muted: best.muted,
              canSeek: best.canSeek,
              skipAdAvailable: best.skipAdAvailable || Boolean(intel?.skipAdAvailable),
              episodes: intel?.episodes ?? [],
              sources: intel?.sources ?? [],
              subtitles: best.subtitles,
              qualities: best.qualities,
              chapters: best.chapters,
              hasNextEpisode: Boolean(intel?.hasNextEpisode),
              hasPrevEpisode: Boolean(intel?.hasPrevEpisode),
              playerKind: best.playerKind,
            }
          : { source: "none" },
        tabs,
        popupCount: popups.count(),
      },
    }),
  );
}

async function routeCommand(msg: { type: string; payload: Record<string, unknown> }): Promise<void> {
  const { type, payload } = msg;

  if (type === "tabs:switch" && typeof payload.tabId === "number") {
    await chrome.tabs.update(payload.tabId, { active: true });
    await emitState();
    return;
  }
  if (type === "tabs:close" && typeof payload.tabId === "number") {
    await chrome.tabs.remove(payload.tabId);
    await emitState();
    return;
  }
  if (type === "tabs:mute" && typeof payload.tabId === "number") {
    const tab = await chrome.tabs.get(payload.tabId);
    await chrome.tabs.update(payload.tabId, { muted: !tab.mutedInfo?.muted });
    await emitState();
    return;
  }
  if (type === "tabs:open" && typeof payload.url === "string") {
    const targetUrl = /^https?:\/\//i.test(payload.url)
      ? payload.url
      : `https://www.google.com/search?q=${encodeURIComponent(payload.url)}`;
    await chrome.tabs.create({ url: targetUrl, active: true });
    await emitState();
    return;
  }
  if (type === "tabs:close_popup") {
    const id = popups.popLastPopup();
    if (id != null) {
      await chrome.tabs.remove(id).catch(() => {});
    }
    await emitState();
    return;
  }
  if (type === "browser:popup_guard") {
    autoClosePopups = Boolean(payload.enabled);
    return;
  }

  pruneStaleCandidates();
  const tabs = await snapshotTabs(popups);
  const activeTab = tabs.find((t) => t.active);
  const audibleIds = new Set(tabs.filter((t) => t.audible).map((t) => t.id));
  const best = pickBestCandidate(Array.from(candidates.values()), activeTab?.id ?? null, audibleIds);

  if (type.startsWith("browser:") && activeTab) {
    await chrome.tabs.sendMessage(activeTab.id, msg, { frameId: 0 }).catch(() => {});
    return;
  }

  if (type === "media:command") {
    const action = typeof payload.action === "string" ? payload.action : "";
    const ordered = Array.from(candidates.values())
      .filter((c) => (best ? c.tabId === best.tabId : activeTab ? c.tabId === activeTab.id : false))
      .sort(
        (a, b) =>
          scoreCandidate(b, activeTab?.id ?? null, audibleIds) -
          scoreCandidate(a, activeTab?.id ?? null, audibleIds),
      );

    if (action === "fullscreen") {
      for (const c of ordered) {
        const res = await chrome.tabs.sendMessage(c.tabId, msg, { frameId: c.frameId }).catch(() => null);
        if (res?.ok) return;
      }
      if (ws?.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: "ext:fullscreen_fallback", payload: { key: "f" } }));
      }
      return;
    }

    let handled = false;
    for (const c of ordered) {
      const res = await chrome.tabs.sendMessage(c.tabId, msg, { frameId: c.frameId }).catch(() => null);
      if (res?.ok) {
        handled = true;
        break;
      }
    }

    if (action === "skipAd" && activeTab) {
      await chrome.tabs.sendMessage(activeTab.id, msg, { frameId: 0 }).catch(() => {});
    }

    if (!handled && ws?.readyState === WebSocket.OPEN) {
      if (action === "seekDelta" || action === "toggle" || action === "play" || action === "pause") {
        ws.send(JSON.stringify({ type: "ext:seek_fallback", payload }));
      }
    }
  }
}

function connect(): void {
  if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) return;
  ws = new WebSocket(WS_URL);
  ws.onopen = () => {
    void emitState();
    if (heartbeatId) clearInterval(heartbeatId);
    heartbeatId = setInterval(() => {
      if (ws?.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: "ext:ping", payload: {} }));
      }
    }, 20000);
  };
  ws.onmessage = (ev) => {
    try {
      const parsed = JSON.parse(String(ev.data));
      void routeCommand(parsed);
    } catch {
      // Ignore malformed payloads
    }
  };
  ws.onclose = () => {
    ws = null;
    if (heartbeatId) clearInterval(heartbeatId);
    setTimeout(connect, 1500);
  };
}

chrome.runtime.onMessage.addListener((msg, sender) => {
  const tabId = sender.tab?.id;
  const frameId = sender.frameId ?? 0;
  if (tabId == null) return;

  if (msg.type === "frame:media_report") {
    candidates.set(keyFor(tabId, frameId), { ...msg.payload, tabId, frameId, updatedAt: Date.now() });
    void emitState();
  } else if (msg.type === "frame:media_gone") {
    candidates.delete(keyFor(tabId, frameId));
    void emitState();
  } else if (msg.type === "top:intelligence") {
    topIntel.set(tabId, { ...msg.payload, tabId });
    void emitState();
  }
});

chrome.tabs.onCreated.addListener((tab) => {
  if (autoClosePopups && tab.id != null && tab.openerTabId != null) {
    void chrome.tabs.remove(tab.id).catch(() => {});
    return;
  }
  popups.onTabCreated(tab);
  void emitState();
});

chrome.tabs.onRemoved.addListener((tabId) => {
  popups.onTabRemoved(tabId);
  topIntel.delete(tabId);
  for (const k of Array.from(candidates.keys())) {
    if (k.startsWith(`${tabId}:`)) candidates.delete(k);
  }
  void emitState();
});

chrome.tabs.onActivated.addListener(() => void emitState());
chrome.tabs.onUpdated.addListener(() => void emitState());
chrome.alarms.create("keepalive", { periodInMinutes: 0.5 });
chrome.alarms.onAlarm.addListener(() => connect());

connect();
