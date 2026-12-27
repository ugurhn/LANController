import { buildYouTubeQualities, resolveYouTubeQualityTarget } from "./youtube_utils";

interface AnyPlayerWindow extends Window {
  jwplayer?: () => {
    getCaptionsList?: () => Array<{ label?: string }>;
    getCurrentCaptions?: () => number;
    setCurrentCaptions?: (idx: number) => void;
    getQualityLevels?: () => Array<{ label?: string }>;
    getCurrentQuality?: () => number;
    setCurrentQuality?: (idx: number) => void;
    getPosition?: () => number;
    getDuration?: () => number;
    seek?: (pos: number) => void;
  };
  videojs?: {
    getAllPlayers?: () => Array<{
      currentTime?: (sec?: number) => number;
      duration?: () => number;
      textTracks?: () => {
        length: number;
        [idx: number]: { label?: string; language?: string; kind?: string; mode?: string };
      };
    }>;
  };
}

interface YTMoviePlayer extends HTMLElement {
  getAvailableQualityLevels?: () => string[];
  getAvailableQualityLabels?: () => string[];
  getPlaybackQuality?: () => string;
  getPlaybackQualityLabel?: () => string;
  setPlaybackQuality?: (q: string) => void;
  setPlaybackQualityRange?: (minQ: string, maxQ?: string) => void;
  getOption?: (mod: string, key: string) => unknown;
  setOption?: (mod: string, key: string, val: unknown) => void;
}

const win = window as AnyPlayerWindow;

const SKIP_SELECTOR =
  ".ytp-skip-ad-button, .ytp-ad-skip-button, .ytp-ad-skip-button-modern, [class*='skip-intro'], [class*='skipIntro'], button[aria-label*='Skip']";

function isVisible(el: HTMLElement | null): boolean {
  if (!el) return false;
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0;
}

function closeYouTubeMenuSafely(): void {
  const menu = document.querySelector<HTMLElement>(".ytp-settings-menu");
  if (menu && menu.style.display !== "none") {
    const gear = document.querySelector<HTMLElement>(".ytp-settings-button");
    if (gear && gear.getAttribute("aria-expanded") === "true") {
      gear.click();
    } else {
      document.getElementById("movie_player")?.click();
    }
  }
}

function selectYouTubeQualityViaMenu(label: string): void {
  const gear = document.querySelector<HTMLElement>(".ytp-settings-button");
  if (!gear) return;
  if (gear.getAttribute("aria-expanded") !== "true") {
    gear.click();
  }
  setTimeout(() => {
    const items = Array.from(document.querySelectorAll<HTMLElement>(".ytp-settings-menu .ytp-menuitem"));
    const qualityRow = items.find((item) => {
      const content = item.querySelector(".ytp-menuitem-content")?.textContent?.trim() || "";
      return /\d{3,4}p|Auto|Otomatik/i.test(content);
    });
    if (!qualityRow) {
      closeYouTubeMenuSafely();
      return;
    }
    qualityRow.click();
    setTimeout(() => {
      const targetNorm = label.toLowerCase().replace(/\s+/g, "");
      const opts = Array.from(document.querySelectorAll<HTMLElement>(".ytp-quality-menu .ytp-menuitem"));
      const match = opts.find((opt) => {
        const txt = (opt.querySelector(".ytp-menuitem-label")?.textContent || opt.textContent || "")
          .toLowerCase()
          .replace(/\s+/g, "");
        return txt.startsWith(targetNorm) || txt.includes(targetNorm);
      });
      if (match) {
        match.click();
      } else {
        closeYouTubeMenuSafely();
      }
    }, 100);
  }, 80);
}

function collectYouTubeSubtitles(ytPlayer: YTMoviePlayer) {
  const subtitles: Array<{ id: string; label: string; active: boolean }> = [];
  const ccBtn = document.querySelector<HTMLElement>(".ytp-subtitles-button");
  if (ccBtn && ccBtn.style.display !== "none") {
    const pressed = ccBtn.getAttribute("aria-pressed") === "true";
    subtitles.push({
      id: "ytcap-toggle",
      label: pressed ? "Captions (On)" : "Captions (Off)",
      active: pressed,
    });
  }
  const trackList = ytPlayer.getOption?.("captions", "tracklist");
  const curTrack = ytPlayer.getOption?.("captions", "track") as { languageCode?: string } | undefined;
  if (Array.isArray(trackList)) {
    for (const tr of trackList as Array<{ languageCode?: string; displayName?: string; languageName?: string }>) {
      if (!tr.languageCode) continue;
      subtitles.push({
        id: `ytcap-${tr.languageCode}`,
        label: tr.displayName || tr.languageName || tr.languageCode,
        active: Boolean(curTrack?.languageCode && curTrack.languageCode === tr.languageCode),
      });
    }
  }
  return subtitles;
}

function collectBridgeSnapshot() {
  const ytPlayer = document.getElementById("movie_player") as YTMoviePlayer | null;
  const skipBtn = document.querySelector<HTMLElement>(SKIP_SELECTOR);
  const skipAdAvailable = isVisible(skipBtn);

  if (ytPlayer) {
    const levels = ytPlayer.getAvailableQualityLevels?.() || [];
    const labels = ytPlayer.getAvailableQualityLabels?.() || [];
    const curLevel = ytPlayer.getPlaybackQuality?.() || "";
    const curLabel = ytPlayer.getPlaybackQualityLabel?.() || "";
    const qualities = buildYouTubeQualities(levels, labels, curLevel, curLabel);
    const subtitles = collectYouTubeSubtitles(ytPlayer);
    return { playerKind: "youtube", qualities, subtitles, skipAdAvailable };
  }

  if (typeof win.jwplayer === "function") {
    try {
      const jw = win.jwplayer();
      const caps = jw.getCaptionsList?.() || [];
      const curCap = jw.getCurrentCaptions?.() ?? -1;
      const quals = jw.getQualityLevels?.() || [];
      const curQual = jw.getCurrentQuality?.() ?? -1;
      return {
        playerKind: "jwplayer",
        subtitles: caps.map((c, idx) => ({
          id: `jwcap-${idx}`,
          label: c.label || `Subtitle ${idx}`,
          active: idx === curCap,
        })),
        qualities: quals.map((q, idx) => ({
          id: `jwq-${idx}`,
          label: q.label || `Quality ${idx}`,
          active: idx === curQual,
        })),
        skipAdAvailable,
      };
    } catch {
      // Ignore partial jwplayer init
    }
  }

  if (typeof win.videojs?.getAllPlayers === "function") {
    try {
      const vjs = win.videojs.getAllPlayers()[0];
      const tracks = vjs?.textTracks?.();
      if (tracks) {
        const subtitles = [];
        for (let i = 0; i < tracks.length; i++) {
          const t = tracks[i];
          if (t && (t.kind === "subtitles" || t.kind === "captions")) {
            subtitles.push({
              id: `vjs-${i}`,
              label: t.label || t.language || `Subtitle ${i + 1}`,
              active: t.mode === "showing",
            });
          }
        }
        return { playerKind: "videojs", subtitles, skipAdAvailable };
      }
    } catch {
      // Ignore partial videojs init
    }
  }

  return { playerKind: "html5", skipAdAvailable };
}

function pushSnapshot() {
  window.postMessage(
    { source: "lancontroller-page-bridge", type: "snapshot", payload: collectBridgeSnapshot() },
    "*",
  );
}

window.addEventListener("message", (ev) => {
  if (ev.source !== window || ev.data?.source !== "lancontroller-sensor") return;
  const { action, value } = ev.data;
  if (action === "skipAd") {
    document.querySelector<HTMLElement>(SKIP_SELECTOR)?.click();
  } else if (action === "seek" && typeof value === "number") {
    if (typeof win.jwplayer === "function") {
      try {
        const jw = win.jwplayer();
        const dur = jw.getDuration?.() ?? Infinity;
        const maxT = Number.isFinite(dur) && dur > 0 ? Math.max(0, dur - 0.5) : value;
        jw.seek?.(Math.max(0, Math.min(maxT, value)));
      } catch {
        // Ignore partial jwplayer init
      }
    } else if (typeof win.videojs?.getAllPlayers === "function") {
      try {
        const vjs = win.videojs.getAllPlayers()[0];
        vjs?.currentTime?.(Math.max(0, value));
      } catch {
        // Ignore partial videojs init
      }
    }
  } else if (action === "seekDelta" && typeof value === "number") {
    if (typeof win.jwplayer === "function") {
      try {
        const jw = win.jwplayer();
        const cur = jw.getPosition?.() ?? 0;
        const dur = jw.getDuration?.() ?? Infinity;
        const maxT = Number.isFinite(dur) && dur > 0 ? Math.max(0, dur - 0.5) : Infinity;
        jw.seek?.(Math.max(0, Math.min(maxT, cur + value)));
      } catch {
        // Ignore partial jwplayer init
      }
    } else if (typeof win.videojs?.getAllPlayers === "function") {
      try {
        const vjs = win.videojs.getAllPlayers()[0];
        const cur = vjs?.currentTime?.() ?? 0;
        const dur = vjs?.duration?.() ?? Infinity;
        const maxT = Number.isFinite(dur) && dur > 0 ? Math.max(0, dur - 0.5) : Infinity;
        vjs?.currentTime?.(Math.max(0, Math.min(maxT, cur + value)));
      } catch {
        // Ignore partial videojs init
      }
    }
  } else if (action === "prepareFocus") {
    (document.activeElement as HTMLElement | null)?.blur?.();
    const ytPlayer = document.getElementById("movie_player");
    ytPlayer?.focus?.({ preventScroll: true });
  } else if (action === "setSubtitle" && typeof value === "string") {
    if (value === "ytcap-toggle") {
      document.querySelector<HTMLElement>(".ytp-subtitles-button")?.click();
      setTimeout(pushSnapshot, 120);
    } else if (value.startsWith("ytcap-")) {
      const lang = value.slice(6);
      const ytPlayer = document.getElementById("movie_player") as YTMoviePlayer | null;
      const ccBtn = document.querySelector<HTMLElement>(".ytp-subtitles-button");
      if (ccBtn && ccBtn.getAttribute("aria-pressed") !== "true") {
        ccBtn.click();
      }
      ytPlayer?.setOption?.("captions", "track", { languageCode: lang });
      setTimeout(pushSnapshot, 120);
    } else if (value.startsWith("jwcap-")) {
      win.jwplayer?.().setCurrentCaptions?.(Number(value.slice(6)));
    } else if (value.startsWith("vjs-")) {
      const idx = Number(value.slice(4));
      const tracks = win.videojs?.getAllPlayers?.()[0]?.textTracks?.();
      if (tracks) {
        for (let i = 0; i < tracks.length; i++) {
          if (tracks[i]) tracks[i].mode = i === idx ? "showing" : "disabled";
        }
      }
    }
  } else if (action === "setQuality" && typeof value === "string") {
    if (value.startsWith("jwq-")) {
      win.jwplayer?.().setCurrentQuality?.(Number(value.slice(4)));
    } else if (value.startsWith("ytq-")) {
      const { level, label } = resolveYouTubeQualityTarget(value);
      const ytPlayer = document.getElementById("movie_player") as YTMoviePlayer | null;
      if (ytPlayer) {
        if (typeof ytPlayer.setPlaybackQualityRange === "function") {
          ytPlayer.setPlaybackQualityRange(level, level);
          ytPlayer.setPlaybackQuality?.(level);
          setTimeout(() => {
            const activeLevel = ytPlayer.getPlaybackQuality?.();
            const activeLabel = ytPlayer.getPlaybackQualityLabel?.();
            if (level !== "auto" && activeLevel !== level && activeLabel !== label) {
              selectYouTubeQualityViaMenu(label);
            }
            setTimeout(pushSnapshot, 250);
          }, 650);
        } else {
          selectYouTubeQualityViaMenu(label);
          setTimeout(pushSnapshot, 350);
        }
      }
    }
  }
});

setInterval(pushSnapshot, 1000);
