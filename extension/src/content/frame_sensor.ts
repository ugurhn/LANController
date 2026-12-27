import { findDeepMediaElements, pickPrimaryVideoInFrame } from "./media_utils";
import type { ChapterItem, TrackItem } from "../shared/protocol";

interface BridgeSnapshot {
  playerKind?: string;
  subtitles?: TrackItem[];
  qualities?: TrackItem[];
  chapters?: ChapterItem[];
  skipAdAvailable?: boolean;
}

let bridgeData: BridgeSnapshot = {};
let lastReportAt = 0;

function readTextTracks(el: HTMLMediaElement): TrackItem[] {
  const tracks: TrackItem[] = [];
  for (let i = 0; i < el.textTracks.length; i++) {
    const t = el.textTracks[i];
    tracks.push({
      id: `tt-${i}`,
      label: t.label || t.language || `Track ${i + 1}`,
      active: t.mode === "showing",
    });
  }
  return tracks;
}

function report(force = false): void {
  const now = Date.now();
  if (!force && now - lastReportAt < 240) return;
  lastReportAt = now;

  const list = findDeepMediaElements(document);
  const el = pickPrimaryVideoInFrame(list);
  if (!el) {
    chrome.runtime.sendMessage({ type: "frame:media_gone" }).catch(() => {});
    return;
  }
  const rect = el.getBoundingClientRect();
  const subtitles = bridgeData.subtitles?.length ? bridgeData.subtitles : readTextTracks(el);

  chrome.runtime
    .sendMessage({
      type: "frame:media_report",
      payload: {
        frameUrl: location.href,
        title: document.title,
        site: location.hostname,
        paused: el.paused,
        currentTime: Number.isFinite(el.currentTime) ? el.currentTime : 0,
        duration: Number.isFinite(el.duration) ? el.duration : 0,
        playbackRate: el.playbackRate || 1,
        volume: el.volume,
        muted: el.muted,
        canSeek: Number.isFinite(el.duration) && el.duration > 0,
        area: Math.round(rect.width * rect.height),
        readyState: el.readyState,
        skipAdAvailable: Boolean(bridgeData.skipAdAvailable),
        subtitles,
        qualities: bridgeData.qualities ?? [],
        chapters: bridgeData.chapters ?? [],
        playerKind: bridgeData.playerKind || "html5",
      },
    })
    .catch(() => {});
}

window.addEventListener("message", (ev) => {
  if (ev.source !== window || ev.data?.source !== "lancontroller-page-bridge") return;
  if (ev.data.type === "snapshot") {
    bridgeData = ev.data.payload || {};
    report(true);
  }
});

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg.type !== "media:command") return;
  const el = pickPrimaryVideoInFrame(findDeepMediaElements(document));
  if (!el) return;

  const { action, value } = msg.payload || {};
  if (action === "play") void el.play().catch(() => {});
  else if (action === "pause") el.pause();
  else if (action === "toggle") {
    if (el.paused) void el.play().catch(() => {});
    else el.pause();
  } else if (action === "seek" && typeof value === "number") {
    const maxT = Number.isFinite(el.duration) && el.duration > 0 ? Math.max(0, el.duration - 0.5) : value;
    const target = Math.max(0, Math.min(maxT, value));
    el.currentTime = target;
    window.postMessage({ source: "lancontroller-sensor", type: "cmd", action: "seek", value: target }, "*");
  } else if (action === "seekDelta" && typeof value === "number") {
    if (el.readyState === 0) {
      sendResponse({ ok: false });
      return;
    }
    const maxT =
      Number.isFinite(el.duration) && el.duration > 0 ? Math.max(0, el.duration - 0.5) : Infinity;
    const target = Math.max(0, Math.min(maxT, el.currentTime + value));
    const before = el.currentTime;
    el.currentTime = target;
    // Also delegate to JWPlayer / Video.js MAIN-world API if direct assignment is blocked or managed virtually
    if (bridgeData.playerKind === "jwplayer" || bridgeData.playerKind === "videojs") {
      window.postMessage({ source: "lancontroller-sensor", type: "cmd", action: "seekDelta", value }, "*");
    } else if (Math.abs(el.currentTime - before) < 0.05 && Math.abs(target - before) >= 0.5) {
      sendResponse({ ok: false });
      return;
    }
  } else if (action === "setRate" && typeof value === "number") {
    el.playbackRate = Math.max(0.25, Math.min(4.0, value));
  } else if (action === "toggleMute") {
    el.muted = !el.muted;
  } else if (action === "setSubtitle" && typeof value === "string") {
    if (value.startsWith("tt-")) {
      const idx = Number(value.slice(3));
      for (let i = 0; i < el.textTracks.length; i++) {
        el.textTracks[i].mode = i === idx ? "showing" : "disabled";
      }
    } else {
      window.postMessage({ source: "lancontroller-sensor", type: "cmd", action, value }, "*");
    }
  } else if (action === "setQuality" || action === "skipAd") {
    window.postMessage({ source: "lancontroller-sensor", type: "cmd", action, value }, "*");
  } else if (action === "fullscreen") {
    if (document.fullscreenElement) {
      void document
        .exitFullscreen()
        .then(() => sendResponse({ ok: true }))
        .catch(() => sendResponse({ ok: false }));
      return true;
    }
    window.postMessage({ source: "lancontroller-sensor", type: "cmd", action: "prepareFocus" }, "*");
    (document.activeElement as HTMLElement | null)?.blur?.();
    el.focus({ preventScroll: true });
    const ytPlayer = document.getElementById("movie_player");
    const target = ytPlayer || el.parentElement || el;
    void target
      .requestFullscreen()
      .then(() => sendResponse({ ok: true }))
      .catch(() => sendResponse({ ok: false }));
    return true;
  }
  setTimeout(() => report(true), 50);
  sendResponse({ ok: true });
});

const attachListeners = (el: HTMLMediaElement) => {
  if ((el as unknown as Record<string, boolean>).__lcHooked) return;
  (el as unknown as Record<string, boolean>).__lcHooked = true;
  for (const ev of ["play", "pause", "timeupdate", "ratechange", "volumechange", "loadedmetadata", "seeking"]) {
    el.addEventListener(ev, () => report(ev !== "timeupdate"));
  }
};

const scanAndHook = () => {
  const list = findDeepMediaElements(document);
  list.forEach(attachListeners);
  if (list.length > 0) report(true);
};

const observer = new MutationObserver(() => scanAndHook());
observer.observe(document.documentElement, { childList: true, subtree: true });
scanAndHook();
setInterval(() => {
  if (findDeepMediaElements(document).length > 0) report(false);
}, 1000);
