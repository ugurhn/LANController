import { useState } from "react";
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
}: {
  media: MediaState;
  popupCount: number;
  send: (type: string, payload?: Record<string, unknown>) => void;
}) {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [eyeFree, setEyeFree] = useState(false);
  const [scrubTime, setScrubTime] = useState<number | null>(null);

  const cycleSpeed = () => {
    const idx = SPEEDS.indexOf(media.playbackRate);
    const next = SPEEDS[(idx + 1) % SPEEDS.length];
    send("media:command", { action: "setRate", value: next });
  };

  const displayTime = scrubTime ?? media.currentTime;

  return (
    <div className="flex flex-col gap-4">
      <div className="rounded-3xl bg-[#0C0C0D] border border-white/10 p-4 flex flex-col gap-3">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-xs text-slate-400">
              <span className="uppercase tracking-wider truncate">{media.site || "Operaya Hazır"}</span>
              {media.playerKind && (
                <span className="px-2 py-0.5 rounded-full bg-[#181818] text-slate-300 shrink-0">
                  {media.playerKind}
                </span>
              )}
            </div>
            <h2 className="text-base font-semibold text-slate-50 truncate mt-1">
              {media.title || "Opera GX üzerinde bir video aç"}
            </h2>
          </div>
          <button
            type="button"
            aria-label="Kör Modu"
            onClick={() => setEyeFree(true)}
            className="min-w-[44px] min-h-[44px] rounded-xl bg-[#181818] flex items-center justify-center text-slate-200 shrink-0"
          >
            <Moon size={20} />
          </button>
        </div>

        <div className="flex flex-col gap-1.5">
          <input
            type="range"
            aria-label="Video Zaman Çubuğu"
            min={0}
            max={Math.max(1, media.duration)}
            value={Math.min(displayTime, Math.max(1, media.duration))}
            disabled={!media.canSeek}
            onChange={(e) => {
              const val = Number(e.target.value);
              setScrubTime(val);
              send("media:command", { action: "seek", value: val });
            }}
            onPointerUp={() => setScrubTime(null)}
            className="w-full accent-[#E11D48] h-8 cursor-pointer"
          />
          <div className="flex justify-between text-xs text-slate-400 tabular-mono">
            <span>{formatTime(displayTime)}</span>
            <span>{formatTime(media.duration)}</span>
          </div>
        </div>

        <JogWheel onSeekDelta={(delta) => send("media:command", { action: "seekDelta", value: delta })} />
      </div>

      {media.skipAdAvailable && (
        <button
          type="button"
          onClick={() => send("media:command", { action: "skipAd" })}
          className="min-h-[48px] rounded-2xl bg-[#E11D48] text-white font-semibold flex items-center justify-center gap-2 shadow-lg shadow-rose-950/50"
        >
          <SkipForward size={20} weight="fill" /> Reklamı Atla (Skip Ad)
        </button>
      )}

      {popupCount > 0 && (
        <button
          type="button"
          onClick={() => send("tabs:close_popup")}
          className="min-h-[44px] rounded-2xl bg-[#181818] border border-rose-500/40 text-rose-300 text-sm font-medium flex items-center justify-center gap-2"
        >
          <Trash size={18} /> Reklam Sekmesini Kapat ({popupCount})
        </button>
      )}

      <div className="grid grid-cols-5 gap-2">
        <button
          type="button"
          aria-label="-30 sn"
          onClick={() => send("media:command", { action: "seekDelta", value: -30 })}
          className="min-h-[56px] rounded-2xl bg-[#0C0C0D] border border-white/10 flex flex-col items-center justify-center text-xs font-medium"
        >
          <Rewind size={20} /> -30s
        </button>
        <button
          type="button"
          aria-label="-10 sn"
          onClick={() => send("media:command", { action: "seekDelta", value: -10 })}
          className="min-h-[56px] rounded-2xl bg-[#0C0C0D] border border-white/10 flex flex-col items-center justify-center text-xs font-medium"
        >
          <Rewind size={20} /> -10s
        </button>
        <button
          type="button"
          aria-label={media.paused ? "Oynat" : "Duraklat"}
          onClick={() => send("media:command", { action: "toggle" })}
          className="min-h-[56px] rounded-2xl bg-[#E11D48] text-white flex items-center justify-center"
        >
          {media.paused ? <Play size={26} weight="fill" /> : <Pause size={26} weight="fill" />}
        </button>
        <button
          type="button"
          aria-label="+10 sn"
          onClick={() => send("media:command", { action: "seekDelta", value: 10 })}
          className="min-h-[56px] rounded-2xl bg-[#0C0C0D] border border-white/10 flex flex-col items-center justify-center text-xs font-medium"
        >
          <FastForward size={20} /> +10s
        </button>
        <button
          type="button"
          aria-label="+30 sn"
          onClick={() => send("media:command", { action: "seekDelta", value: 30 })}
          className="min-h-[56px] rounded-2xl bg-[#0C0C0D] border border-white/10 flex flex-col items-center justify-center text-xs font-medium"
        >
          <FastForward size={20} /> +30s
        </button>
      </div>

      <div className="grid grid-cols-4 gap-2">
        <button
          type="button"
          onClick={() => send("media:command", { action: "seekDelta", value: 85 })}
          className="min-h-[44px] rounded-xl bg-[#0C0C0D] border border-white/10 text-xs font-medium"
        >
          +85s İntro
        </button>
        <button
          type="button"
          onClick={cycleSpeed}
          className="min-h-[44px] rounded-xl bg-[#0C0C0D] border border-white/10 text-xs font-semibold tabular-mono"
        >
          {media.playbackRate}x
        </button>
        <button
          type="button"
          aria-label="Ses Aç/Kapat"
          onClick={() => send("media:command", { action: "toggleMute" })}
          className="min-h-[44px] rounded-xl bg-[#0C0C0D] border border-white/10 flex items-center justify-center"
        >
          {media.muted ? <SpeakerSlash size={20} className="text-rose-400" /> : <SpeakerHigh size={20} />}
        </button>
        <button
          type="button"
          aria-label="Tam Ekran"
          onClick={() => send("media:command", { action: "fullscreen" })}
          className="min-h-[44px] rounded-xl bg-[#0C0C0D] border border-white/10 flex items-center justify-center"
        >
          <ArrowsOut size={20} />
        </button>
      </div>

      {(media.episodes.length > 0 || media.sources.length > 0 || media.hasNextEpisode || media.hasPrevEpisode) && (
        <div className="flex gap-2">
          {media.hasPrevEpisode && (
            <button
              type="button"
              onClick={() => send("browser:prev_episode")}
              className="min-h-[44px] px-3 rounded-xl bg-[#0C0C0D] border border-white/10 flex items-center gap-1 text-xs"
            >
              <SkipBack size={16} /> Önceki
            </button>
          )}
          <button
            type="button"
            onClick={() => setDrawerOpen(true)}
            className="flex-1 min-h-[44px] rounded-xl bg-[#181818] flex items-center justify-center gap-2 text-sm font-medium"
          >
            <ListBullets size={18} /> Bölümler & Kaynaklar
          </button>
          {media.hasNextEpisode && (
            <button
              type="button"
              onClick={() => send("browser:next_episode")}
              className="min-h-[44px] px-3 rounded-xl bg-[#0C0C0D] border border-white/10 flex items-center gap-1 text-xs"
            >
              Sonraki <SkipForward size={16} />
            </button>
          )}
        </div>
      )}

      {media.subtitles.length > 0 && (
        <div className="flex items-center gap-2 overflow-x-auto pb-1">
          <Subtitles size={18} className="text-slate-400 shrink-0" />
          {media.subtitles.map((sub) => (
            <button
              key={sub.id}
              type="button"
              onClick={() => send("media:command", { action: "setSubtitle", value: sub.id })}
              className={`min-h-[44px] px-3 rounded-lg text-xs shrink-0 ${
                sub.active ? "bg-[#E11D48] text-white" : "bg-[#181818] text-slate-300"
              }`}
            >
              {sub.label}
            </button>
          ))}
        </div>
      )}

      {media.qualities.length > 0 && (
        <div className="flex items-center gap-2 overflow-x-auto pb-1">
          <FilmStrip size={18} className="text-slate-400 shrink-0" />
          {media.qualities.map((q) => (
            <button
              key={q.id}
              type="button"
              onClick={() => send("media:command", { action: "setQuality", value: q.id })}
              className={`min-h-[44px] px-3 rounded-lg text-xs shrink-0 ${
                q.active ? "bg-[#E11D48] text-white" : "bg-[#181818] text-slate-300"
              }`}
            >
              {q.label}
            </button>
          ))}
        </div>
      )}

      <EpisodesDrawer open={drawerOpen} media={media} onClose={() => setDrawerOpen(false)} send={send} />
      <EyeFreeOverlay open={eyeFree} media={media} onClose={() => setEyeFree(false)} send={send} />
    </div>
  );
}
