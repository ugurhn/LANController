interface AnyPlayerWindow extends Window {
  jwplayer?: () => {
    getCaptionsList?: () => Array<{ label?: string }>;
    getCurrentCaptions?: () => number;
    setCurrentCaptions?: (idx: number) => void;
    getQualityLevels?: () => Array<{ label?: string }>;
    getCurrentQuality?: () => number;
    setCurrentQuality?: (idx: number) => void;
  };
  videojs?: {
    getAllPlayers?: () => Array<{
      textTracks?: () => {
        length: number;
        [idx: number]: { label?: string; language?: string; kind?: string; mode?: string };
      };
    }>;
  };
}

const win = window as AnyPlayerWindow;

const SKIP_SELECTOR =
  ".ytp-skip-ad-button, .ytp-ad-skip-button, .ytp-ad-skip-button-modern, [class*='skip-intro'], [class*='skipIntro'], button[aria-label*='Skip']";

function isVisible(el: HTMLElement | null): boolean {
  if (!el) return false;
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0;
}

function collectBridgeSnapshot() {
  const ytPlayer = document.getElementById("movie_player") as
    | (HTMLElement & {
        getAvailableQualityLabels?: () => string[];
        getPlaybackQualityLabel?: () => string;
        setPlaybackQualityRange?: (q: string) => void;
      })
    | null;

  const skipBtn = document.querySelector<HTMLElement>(SKIP_SELECTOR);
  const skipAdAvailable = isVisible(skipBtn);

  if (ytPlayer) {
    const qualities = (ytPlayer.getAvailableQualityLabels?.() || []).map((q) => ({
      id: `ytq-${q}`,
      label: q,
      active: ytPlayer.getPlaybackQualityLabel?.() === q,
    }));
    return { playerKind: "youtube", qualities, skipAdAvailable };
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
          label: c.label || `Altyazı ${idx}`,
          active: idx === curCap,
        })),
        qualities: quals.map((q, idx) => ({
          id: `jwq-${idx}`,
          label: q.label || `Kalite ${idx}`,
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
              label: t.label || t.language || `Altyazı ${i + 1}`,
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

window.addEventListener("message", (ev) => {
  if (ev.source !== window || ev.data?.source !== "lancontroller-sensor") return;
  const { action, value } = ev.data;
  if (action === "skipAd") {
    document.querySelector<HTMLElement>(SKIP_SELECTOR)?.click();
  } else if (action === "setSubtitle" && typeof value === "string") {
    if (value.startsWith("jwcap-")) {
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
      const q = value.slice(4);
      const ytPlayer = document.getElementById("movie_player") as
        | (HTMLElement & { setPlaybackQualityRange?: (q: string) => void })
        | null;
      ytPlayer?.setPlaybackQualityRange?.(q);
    }
  }
});

setInterval(() => {
  window.postMessage(
    { source: "lancontroller-page-bridge", type: "snapshot", payload: collectBridgeSnapshot() },
    "*",
  );
}, 1000);
