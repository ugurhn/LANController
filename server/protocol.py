from __future__ import annotations

from typing import Any, Literal
from pydantic import BaseModel, Field


class EpisodeItem(BaseModel):
    id: str
    label: str
    active: bool = False
    href: str | None = None


class SourceItem(BaseModel):
    id: str
    label: str
    active: bool = False


class TrackItem(BaseModel):
    id: str
    label: str
    active: bool = False


class ChapterItem(BaseModel):
    title: str
    startTime: float


class MediaState(BaseModel):
    source: Literal["opera", "smtc", "none"] = "none"
    tabId: int | None = None
    frameId: int | None = None
    title: str = ""
    site: str = ""
    paused: bool = True
    currentTime: float = 0.0
    duration: float = 0.0
    playbackRate: float = 1.0
    volume: float = 1.0
    muted: bool = False
    canSeek: bool = False
    skipAdAvailable: bool = False
    episodes: list[EpisodeItem] = Field(default_factory=list)
    sources: list[SourceItem] = Field(default_factory=list)
    subtitles: list[TrackItem] = Field(default_factory=list)
    qualities: list[TrackItem] = Field(default_factory=list)
    chapters: list[ChapterItem] = Field(default_factory=list)
    hasNextEpisode: bool = False
    hasPrevEpisode: bool = False
    playerKind: str = "html5"


class BrowserTab(BaseModel):
    id: int
    title: str
    url: str
    active: bool = False
    audible: bool = False
    muted: bool = False
    favIconUrl: str | None = None
    isPopupCandidate: bool = False


class AudioSessionInfo(BaseModel):
    pid: int
    name: str
    volume: float
    muted: bool


class AudioOutputDevice(BaseModel):
    id: str
    name: str
    active: bool = False


class AudioState(BaseModel):
    masterVolume: float = 1.0
    masterMuted: bool = False
    sessions: list[AudioSessionInfo] = Field(default_factory=list)
    outputs: list[AudioOutputDevice] = Field(default_factory=list)


class SleepTimerState(BaseModel):
    active: bool = False
    remainingSeconds: int = 0
    action: Literal["monitor_off", "lock", "sleep"] = "monitor_off"


class Envelope(BaseModel):
    type: str
    payload: dict[str, Any] = Field(default_factory=dict)
