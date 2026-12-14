export interface EpisodeItem {
  id: string;
  label: string;
  active: boolean;
  href?: string | null;
}

export interface SourceItem {
  id: string;
  label: string;
  active: boolean;
}

export interface TrackItem {
  id: string;
  label: string;
  active: boolean;
}

export interface ChapterItem {
  title: string;
  startTime: number;
}

export interface FrameMediaCandidate {
  tabId: number;
  frameId: number;
  frameUrl: string;
  title: string;
  site: string;
  paused: boolean;
  currentTime: number;
  duration: number;
  playbackRate: number;
  volume: number;
  muted: boolean;
  canSeek: boolean;
  area: number;
  readyState: number;
  skipAdAvailable: boolean;
  subtitles: TrackItem[];
  qualities: TrackItem[];
  chapters: ChapterItem[];
  playerKind: string;
  updatedAt: number;
}

export interface TopIntelligenceSnapshot {
  tabId: number;
  title: string;
  site: string;
  episodes: EpisodeItem[];
  sources: SourceItem[];
  hasNextEpisode: boolean;
  hasPrevEpisode: boolean;
  skipAdAvailable: boolean;
}

export interface BrowserTabInfo {
  id: number;
  title: string;
  url: string;
  active: boolean;
  audible: boolean;
  muted: boolean;
  favIconUrl?: string;
  isPopupCandidate: boolean;
}
