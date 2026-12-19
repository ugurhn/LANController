import type { EpisodeItem, SourceItem } from "../../shared/protocol";

// Multi-language heuristic patterns aligned with the app's supported locales (en, tr, de, es, fr, ru, pt, ja).
const EPISODE_TERMS = [
  "episode",
  "ep\\s*\\d+",
  "season\\s*\\d+",
  "bölüm",
  "sezon\\s*\\d+",
  "folge",
  "staffel\\s*\\d+",
  "episodio",
  "temporada\\s*\\d+",
  "épisode",
  "saison\\s*\\d+",
  "серия",
  "сезон\\s*\\d+",
  "episódio",
  "第\\s*\\d+\\s*話",
];

const SOURCE_TERMS = [
  "\\b(dual|sub|dub|subbed|dubbed|server|mirror|source|player|trailer)\\b",
  "\\bpart\\s*\\d+\\b",
  "\\b(2160p|1080p|720p|480p|4k)\\b",
  "altyaz",
  "dublaj",
  "fragman",
  "alternatif",
  "kaynak",
  "untertitel",
  "subt[ií]tulo",
  "sous-titre",
  "субтитр",
  "озвучк",
  "legendad",
  "dublad",
  "字幕",
  "吹替",
];

const NEXT_EP_TERMS = [
  "next\\s*episode",
  "next",
  "sonraki\\s*bölüm",
  "sonraki",
  "nächste\\s*folge",
  "weiter",
  "siguiente\\s*episodio",
  "siguiente",
  "épisode\\s*suivant",
  "suivant",
  "следующая\\s*серия",
  "далее",
  "próximo\\s*episódio",
  "próximo",
  "次の話",
  "次へ",
];

const PREV_EP_TERMS = [
  "prev(ious)?\\s*episode",
  "prev(ious)?",
  "önceki\\s*bölüm",
  "önceki",
  "vorherige\\s*folge",
  "zurück",
  "episodio\\s*anterior",
  "anterior",
  "épisode\\s*précédent",
  "précédent",
  "предыдущая\\s*серия",
  "назад",
  "episódio\\s*anterior",
  "前の話",
  "前へ",
];

const EPISODE_RE = new RegExp(`(${EPISODE_TERMS.join("|")})`, "i");
const SOURCE_RE = new RegExp(`(${SOURCE_TERMS.join("|")})`, "i");
const NEXT_EP_RE = new RegExp(`^(${NEXT_EP_TERMS.join("|")})$`, "i");
const PREV_EP_RE = new RegExp(`^(${PREV_EP_TERMS.join("|")})$`, "i");

export interface ExtractedStreamingResult {
  title: string;
  site: string;
  episodes: EpisodeItem[];
  sources: SourceItem[];
  hasNextEpisode: boolean;
  hasPrevEpisode: boolean;
  nextElement: HTMLElement | null;
  prevElement: HTMLElement | null;
  episodeElements: Map<string, HTMLElement>;
  sourceElements: Map<string, HTMLElement>;
}

export function extractStreamingIntelligence(doc: Document, hostname: string): ExtractedStreamingResult {
  const site = hostname.replace(/^www\./, "");
  const episodeElements = new Map<string, HTMLElement>();
  const sourceElements = new Map<string, HTMLElement>();
  const episodes: EpisodeItem[] = [];
  const sources: SourceItem[] = [];
  const seenEpisodes = new Set<string>();
  const seenSources = new Set<string>();

  let nextElement: HTMLElement | null = doc.querySelector<HTMLElement>(
    "a[rel='next'], link[rel='next'], .ytp-next-button",
  );
  let prevElement: HTMLElement | null = doc.querySelector<HTMLElement>(
    "a[rel='prev'], link[rel='prev'], .ytp-prev-button",
  );

  if (site.includes("youtube.com")) {
    const playlistLinks = Array.from(doc.querySelectorAll<HTMLElement>("ytd-playlist-panel-video-renderer a#wc-endpoint"));
    for (const el of playlistLinks) {
      const label = (el.querySelector("#video-title")?.textContent || el.textContent || "").replace(/\s+/g, " ").trim();
      if (!label || seenEpisodes.has(label) || episodes.length >= 40) continue;
      seenEpisodes.add(label);
      const id = `ep-${episodes.length}`;
      const selected = Boolean(el.closest("ytd-playlist-panel-video-renderer[selected]"));
      episodes.push({ id, label, active: selected, href: el.getAttribute("href") });
      episodeElements.set(id, el);
    }

    return {
      title: doc.title.trim(),
      site,
      episodes,
      sources,
      hasNextEpisode: Boolean(nextElement),
      hasPrevEpisode: Boolean(prevElement),
      nextElement,
      prevElement,
      episodeElements,
      sourceElements,
    };
  }

  const clickables = Array.from(
    doc.querySelectorAll<HTMLElement>("a, button, [role='tab'], [role='button'], option"),
  );

  for (const el of clickables) {
    const label = (el.textContent || "").replace(/\s+/g, " ").trim();
    if (!label || label.length > 60) continue;

    if (!nextElement && NEXT_EP_RE.test(label)) {
      nextElement = el;
      continue;
    }
    if (!prevElement && PREV_EP_RE.test(label)) {
      prevElement = el;
      continue;
    }

    const isActive =
      el.classList.contains("active") ||
      el.classList.contains("selected") ||
      el.getAttribute("aria-selected") === "true" ||
      (el instanceof HTMLOptionElement && el.selected);

    if (EPISODE_RE.test(label) && episodes.length < 40 && !seenEpisodes.has(label)) {
      seenEpisodes.add(label);
      const id = `ep-${episodes.length}`;
      const href = el instanceof HTMLAnchorElement ? el.getAttribute("href") : null;
      episodes.push({ id, label, active: isActive, href });
      episodeElements.set(id, el);
      continue;
    }

    if (SOURCE_RE.test(label) && sources.length < 16 && !seenSources.has(label)) {
      seenSources.add(label);
      const id = `src-${sources.length}`;
      sources.push({ id, label, active: isActive });
      sourceElements.set(id, el);
    }
  }

  return {
    title: doc.title.trim(),
    site,
    episodes,
    sources,
    hasNextEpisode: Boolean(nextElement),
    hasPrevEpisode: Boolean(prevElement),
    nextElement,
    prevElement,
    episodeElements,
    sourceElements,
  };
}
