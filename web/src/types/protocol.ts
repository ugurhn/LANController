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

export interface MediaState {
  source: "opera" | "smtc" | "none";
  tabId?: number | null;
  frameId?: number | null;
  title: string;
  site: string;
  paused: boolean;
  currentTime: number;
  duration: number;
  playbackRate: number;
  volume: number;
  muted: boolean;
  canSeek: boolean;
  skipAdAvailable: boolean;
  episodes: EpisodeItem[];
  sources: SourceItem[];
  subtitles: TrackItem[];
  qualities: TrackItem[];
  chapters: ChapterItem[];
  hasNextEpisode: boolean;
  hasPrevEpisode: boolean;
  playerKind: string;
}

export interface BrowserTab {
  id: number;
  title: string;
  url: string;
  active: boolean;
  audible: boolean;
  muted: boolean;
  favIconUrl?: string;
  isPopupCandidate: boolean;
}

export interface AudioState {
  masterVolume: number;
  masterMuted: boolean;
  sessions: Array<{ pid: number; name: string; volume: number; muted: boolean }>;
  outputs: Array<{ id: string; name: string; active: boolean }>;
}

export interface SleepTimerState {
  active: boolean;
  remainingSeconds: number;
  action: "monitor_off" | "lock" | "sleep";
}

export interface WindowInfo {
  hwnd: number;
  title: string;
  active?: boolean;
  process?: string;
}

export interface ControllerSnapshot {
  extensionConnected: boolean;
  media: MediaState;
  tabs: BrowserTab[];
  popupCount: number;
  audio: AudioState;
  sleepTimer: SleepTimerState;
}
