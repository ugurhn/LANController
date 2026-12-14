import { extractStreamingIntelligence, type ExtractedStreamingResult } from "./adapters/streaming_extractor";

let latest: ExtractedStreamingResult | null = null;
let debounceId: ReturnType<typeof setTimeout> | null = null;

function publish(): void {
  latest = extractStreamingIntelligence(document, location.hostname);
  chrome.runtime
    .sendMessage({
      type: "top:intelligence",
      payload: {
        title: latest.title,
        site: latest.site,
        episodes: latest.episodes,
        sources: latest.sources,
        hasNextEpisode: latest.hasNextEpisode,
        hasPrevEpisode: latest.hasPrevEpisode,
        skipAdAvailable: Boolean(document.querySelector(".ytp-skip-ad-button, .ytp-ad-skip-button, .ytp-ad-skip-button-modern")),
      },
    })
    .catch(() => {});
}

function schedulePublish(): void {
  if (debounceId) clearTimeout(debounceId);
  debounceId = setTimeout(publish, 200);
}

chrome.runtime.onMessage.addListener((msg) => {
  if (!latest) publish();
  if (!latest) return;

  if (msg.type === "browser:select_episode" && typeof msg.payload?.id === "string") {
    const el = latest.episodeElements.get(msg.payload.id);
    if (el instanceof HTMLOptionElement && el.parentElement instanceof HTMLSelectElement) {
      el.parentElement.value = el.value;
      el.parentElement.dispatchEvent(new Event("change", { bubbles: true }));
    } else {
      el?.click();
    }
  } else if (msg.type === "browser:select_source" && typeof msg.payload?.id === "string") {
    latest.sourceElements.get(msg.payload.id)?.click();
  } else if (msg.type === "browser:next_episode") {
    latest.nextElement?.click();
  } else if (msg.type === "browser:prev_episode") {
    latest.prevElement?.click();
  } else if (msg.type === "media:command" && msg.payload?.action === "skipAd") {
    document
      .querySelector<HTMLElement>(".ytp-skip-ad-button, .ytp-ad-skip-button, .ytp-ad-skip-button-modern")
      ?.click();
  }
});

const obs = new MutationObserver(() => schedulePublish());
obs.observe(document.documentElement, { childList: true, subtree: true });
publish();
