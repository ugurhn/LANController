import { type CSSProperties, useState } from "react";
import {
  ArrowsOut,
  FastForward,
  FilmStrip,
  ListBullets,
  Moon,
  Pause,
  Play,
  Rewind,
  SkipBack,
  SkipForward,
  SpeakerHigh,
  SpeakerSlash,
  Subtitles,
  Trash,
} from "@phosphor-icons/react";
import { getDict, type Locale } from "../i18n";
import type { MediaState } from "../types/protocol";
import { formatTime } from "./formatTime";
import { JogWheel } from "./JogWheel";
import { EpisodesDrawer } from "./EpisodesDrawer";
import { EyeFreeOverlay } from "./EyeFreeOverlay";

const SPEEDS = [1, 1.25, 1.5, 2, 0.75];

export function VideoRemote({
  media,
  popupCount,
  send,
  locale,
}: {
  media: MediaState;
  popupCount: number;
  send: (type: string, payload?: Record<string, unknown>) => void;
  locale?: Locale;
}) {
  const t = getDict(locale);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [eyeFree, setEyeFree] = useState(false);
  const [scrubTime, setScrubTime] = useState<number | null>(null);

  const cycleSpeed = () => {
    const idx = SPEEDS.indexOf(media.playbackRate);
    const next = SPEEDS[(idx + 1) % SPEEDS.length];
    send("media:command", { action: "setRate", value: next });
  };

  const durationSafe = Math.max(1, media.duration);
  const displayTime = Math.min(scrubTime ?? media.currentTime, durationSafe);
  const progressPct = media.duration > 0 ? Math.max(0, Math.min(100, (displayTime / durationSafe) * 100)) : 0;

  return (
    <div className="flex flex-col gap-4">
      <section className="lc-card p-4 flex flex-col gap-3.5">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 text-[11px] text-slate-400">
              <span className="uppercase tracking-wider font-medium truncate">
                {media.site || t.readyForOpera}
              </span>
              {media.playerKind && (
                <span className="px-2 py-0.5 rounded-full bg-[#161618] border border-white/10 text-slate-300 font-medium shrink-0">
                  {media.playerKind}
                </span>
              )}
            </div>
            <h1 className="text-lg font-semibold text-slate-50 truncate mt-1 leading-snug">
              {media.title || t.openVideoPrompt}
            </h1>
          </div>
          <button
            type="button"
            aria-label={t.eyeFreeMode}
            onClick={() => setEyeFree(true)}
            className="min-w-[44px] min-h-[44px] rounded-xl lc-surface flex items-center justify-center text-slate-200 shrink-0 active:bg-[#222226]"
          >
            <Moon size={20} aria-hidden="true" />
          </button>
        </div>

        <div className="flex flex-col gap-1">
          <input
            type="range"
            aria-label={t.seekSlider}
            min={0}
            max={durationSafe}
            value={displayTime}
            disabled={!media.canSeek}
            onChange={(e) => {
              const val = Number(e.target.value);
              setScrubTime(val);
              send("media:command", { action: "seek", value: val });
            }}
            onPointerUp={() => setScrubTime(null)}
            style={{ "--range-pct": `${progressPct}%` } as CSSProperties}
            className="lc-range"
          />
          <div className="flex justify-between text-xs text-slate-400 tabular-mono px-0.5">
            <span className="text-slate-200">{formatTime(displayTime)}</span>
            <span>{formatTime(media.duration)}</span>
          </div>
        </div>

        <JogWheel onSeekDelta={(delta) => send("media:command", { action: "seekDelta", value: delta })} locale={locale} />
      </section>

      {media.skipAdAvailable && (
        <button
          type="button"
          onClick={() => send("media:command", { action: "skipAd" })}
          className="min-h-[48px] rounded-2xl bg-[#E11D48] hover:bg-[#be123c] active:bg-[#9f1239] text-white font-semibold flex items-center justify-center gap-2 shadow-lg shadow-rose-950/45"
        >
          <SkipForward size={20} weight="fill" aria-hidden="true" /> {t.skipAd}
        </button>
      )}

      {popupCount > 0 && (
        <button
          type="button"
          onClick={() => send("tabs:close_popup")}
          className="min-h-[44px] rounded-2xl bg-rose-950/35 border border-rose-500/40 text-rose-200 text-sm font-medium flex items-center justify-center gap-2 active:bg-rose-950/55"
        >
          <Trash size={18} aria-hidden="true" /> {t.closeAdTab} ({popupCount})
        </button>
      )}

      <div className="grid grid-cols-[1fr_1fr_1.35fr_1fr_1fr] gap-2 items-center">
        <button
          type="button"
          aria-label="-30s"
          onClick={() => send("media:command", { action: "seekDelta", value: -30 })}
          className="min-h-[56px] rounded-2xl lc-card flex flex-col items-center justify-center gap-0.5 text-xs font-medium text-slate-200 tabular-mono active:bg-[#161618]"
        >
          <Rewind size={19} aria-hidden="true" /> -30s
        </button>
        <button
          type="button"
          aria-label="-10s"
          onClick={() => send("media:command", { action: "seekDelta", value: -10 })}
          className="min-h-[56px] rounded-2xl lc-card flex flex-col items-center justify-center gap-0.5 text-xs font-medium text-slate-200 tabular-mono active:bg-[#161618]"
        >
          <Rewind size={19} aria-hidden="true" /> -10s
        </button>
        <button
          type="button"
          aria-label={media.paused ? t.play : t.pause}
          onClick={() => send("media:command", { action: "toggle" })}
          className="min-h-[64px] rounded-2xl bg-[#E11D48] hover:bg-[#be123c] active:bg-[#9f1239] text-white flex items-center justify-center shadow-lg shadow-rose-950/45"
        >
          {media.paused ? (
            <Play size={28} weight="fill" aria-hidden="true" />
          ) : (
            <Pause size={28} weight="fill" aria-hidden="true" />
          )}
        </button>
        <button
          type="button"
          aria-label="+10s"
          onClick={() => send("media:command", { action: "seekDelta", value: 10 })}
          className="min-h-[56px] rounded-2xl lc-card flex flex-col items-center justify-center gap-0.5 text-xs font-medium text-slate-200 tabular-mono active:bg-[#161618]"
        >
          <FastForward size={19} aria-hidden="true" /> +10s
        </button>
        <button
          type="button"
          aria-label="+30s"
          onClick={() => send("media:command", { action: "seekDelta", value: 30 })}
          className="min-h-[56px] rounded-2xl lc-card flex flex-col items-center justify-center gap-0.5 text-xs font-medium text-slate-200 tabular-mono active:bg-[#161618]"
        >
          <FastForward size={19} aria-hidden="true" /> +30s
        </button>
      </div>

      <div className="grid grid-cols-4 gap-2">
        <button
          type="button"
          onClick={() => send("media:command", { action: "seekDelta", value: 85 })}
          className="min-h-[44px] rounded-xl lc-card text-xs font-medium text-slate-200 active:bg-[#161618]"
        >
          {t.introSkip}
        </button>
        <button
          type="button"
          aria-label={`Playback speed ${media.playbackRate}x`}
          onClick={cycleSpeed}
          className={`min-h-[44px] rounded-xl text-xs font-semibold tabular-mono border ${
            media.playbackRate !== 1
              ? "bg-[#E11D48]/15 border-[#E11D48]/50 text-rose-200"
              : "bg-[#0C0C0E] border-white/10 text-slate-200 active:bg-[#161618]"
          }`}
        >
          {media.playbackRate}x
        </button>
        <button
          type="button"
          aria-label={t.muteToggle}
          aria-pressed={media.muted}
          onClick={() => send("media:command", { action: "toggleMute" })}
          className={`min-h-[44px] rounded-xl flex items-center justify-center border ${
            media.muted
              ? "bg-rose-950/35 border-rose-500/45 text-rose-300"
              : "bg-[#0C0C0E] border-white/10 text-slate-200 active:bg-[#161618]"
          }`}
        >
          {media.muted ? (
            <SpeakerSlash size={20} aria-hidden="true" />
          ) : (
            <SpeakerHigh size={20} aria-hidden="true" />
          )}
        </button>
        <button
          type="button"
          aria-label={t.fullscreen}
          onClick={() => send("media:command", { action: "fullscreen" })}
          className="min-h-[44px] rounded-xl lc-card flex items-center justify-center text-slate-200 active:bg-[#161618]"
        >
          <ArrowsOut size={20} aria-hidden="true" />
        </button>
      </div>

      {(media.episodes.length > 0 || media.sources.length > 0 || media.hasNextEpisode || media.hasPrevEpisode) && (
        <div className="flex gap-2">
          {media.hasPrevEpisode && (
            <button
              type="button"
              onClick={() => send("browser:prev_episode")}
              className="min-h-[46px] px-3.5 rounded-xl lc-card flex items-center gap-1.5 text-xs font-medium text-slate-200 active:bg-[#161618]"
            >
              <SkipBack size={16} aria-hidden="true" /> {t.prevEp}
            </button>
          )}
          <button
            type="button"
            onClick={() => setDrawerOpen(true)}
            className="flex-1 min-h-[46px] rounded-xl lc-surface flex items-center justify-center gap-2 text-sm font-medium text-slate-100 active:bg-[#222226]"
          >
            <ListBullets size={18} aria-hidden="true" /> {t.episodesSources}
          </button>
          {media.hasNextEpisode && (
            <button
              type="button"
              onClick={() => send("browser:next_episode")}
              className="min-h-[46px] px-3.5 rounded-xl lc-card flex items-center gap-1.5 text-xs font-medium text-slate-200 active:bg-[#161618]"
            >
              {t.nextEp} <SkipForward size={16} aria-hidden="true" />
            </button>
          )}
        </div>
      )}

      {(media.subtitles.length > 0 || media.qualities.length > 0) && (
        <section className="lc-card p-3.5 flex flex-col gap-3">
          {media.subtitles.length > 0 && (
            <div className="flex flex-col gap-2">
              <div className="flex items-center gap-1.5 text-[11px] uppercase tracking-wider text-slate-400 font-medium">
                <Subtitles size={14} aria-hidden="true" />
                <span>{t.subtitlesLabel}</span>
              </div>
              <div className="flex items-center gap-2 overflow-x-auto lc-scroll-hidden pb-0.5">
                {media.subtitles.map((sub) => (
                  <button
                    key={sub.id}
                    type="button"
                    aria-pressed={sub.active}
                    onClick={() => send("media:command", { action: "setSubtitle", value: sub.id })}
                    className={`min-h-[44px] px-3.5 rounded-xl text-xs font-medium shrink-0 border ${
                      sub.active
                        ? "bg-[#E11D48] border-[#E11D48] text-white"
                        : "bg-[#161618] border-white/10 text-slate-200 active:bg-[#222226]"
                    }`}
                  >
                    {sub.id === "ytcap-toggle" ? (sub.active ? t.captionsOn : t.captionsOff) : sub.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {media.subtitles.length > 0 && media.qualities.length > 0 && (
            <div className="border-t border-white/8" aria-hidden="true" />
          )}

          {media.qualities.length > 0 && (
            <div className="flex flex-col gap-2">
              <div className="flex items-center gap-1.5 text-[11px] uppercase tracking-wider text-slate-400 font-medium">
                <FilmStrip size={14} aria-hidden="true" />
                <span>{t.qualityLabel}</span>
              </div>
              <div className="flex items-center gap-2 overflow-x-auto lc-scroll-hidden pb-0.5">
                {media.qualities.map((q) => (
                  <button
                    key={q.id}
                    type="button"
                    aria-pressed={q.active}
                    onClick={() => send("media:command", { action: "setQuality", value: q.id })}
                    className={`min-h-[44px] px-3.5 rounded-xl text-xs font-medium shrink-0 tabular-mono border ${
                      q.active
                        ? "bg-[#E11D48] border-[#E11D48] text-white"
                        : "bg-[#161618] border-white/10 text-slate-200 active:bg-[#222226]"
                    }`}
                  >
                    {q.label}
                  </button>
                ))}
              </div>
            </div>
          )}
        </section>
      )}

      <EpisodesDrawer open={drawerOpen} media={media} onClose={() => setDrawerOpen(false)} send={send} locale={locale} />
      <EyeFreeOverlay open={eyeFree} media={media} onClose={() => setEyeFree(false)} send={send} locale={locale} />
    </div>
  );
}
