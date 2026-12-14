import { FastForward, Pause, Play, Rewind, SpeakerHigh, SpeakerLow, X } from "@phosphor-icons/react";
import { getDict, type Locale } from "../i18n";
import type { MediaState } from "../types/protocol";

export function EyeFreeOverlay({
  open,
  media,
  onClose,
  send,
  locale,
}: {
  open: boolean;
  media: MediaState;
  onClose: () => void;
  send: (type: string, payload?: Record<string, unknown>) => void;
  locale?: Locale;
}) {
  if (!open) return null;
  const t = getDict(locale);

  return (
    <div className="fixed inset-0 z-50 bg-black flex flex-col justify-between p-5 safe-top safe-bottom">
      <div className="flex justify-between items-center">
        <span className="text-xs uppercase tracking-widest text-slate-500">{t.eyeFreeMode}</span>
        <button
          type="button"
          aria-label={t.eyeFreeExit}
          onClick={onClose}
          className="min-w-[44px] min-h-[44px] rounded-full bg-[#121212] flex items-center justify-center text-slate-400"
        >
          <X size={22} />
        </button>
      </div>

      <button
        type="button"
        aria-label={media.paused ? t.play : t.pause}
        onClick={() => send("media:command", { action: "toggle" })}
        className="flex-1 my-4 rounded-3xl bg-[#0C0C0D] border border-white/10 active:bg-[#181818] flex items-center justify-center"
      >
        {media.paused ? (
          <Play size={72} weight="fill" className="text-[#E11D48]" />
        ) : (
          <Pause size={72} weight="fill" className="text-slate-100" />
        )}
      </button>

      <div className="grid grid-cols-2 gap-3">
        <button
          type="button"
          onClick={() => send("media:command", { action: "seekDelta", value: -10 })}
          className="h-24 rounded-2xl bg-[#0C0C0D] border border-white/10 flex items-center justify-center gap-2 text-lg font-semibold"
        >
          <Rewind size={28} /> -10s
        </button>
        <button
          type="button"
          onClick={() => send("media:command", { action: "seekDelta", value: 10 })}
          className="h-24 rounded-2xl bg-[#0C0C0D] border border-white/10 flex items-center justify-center gap-2 text-lg font-semibold"
        >
          +10s <FastForward size={28} />
        </button>
        <button
          type="button"
          onClick={() => send("input:hotkey", { keys: ["volume_down"] })}
          className="h-20 rounded-2xl bg-[#0C0C0D] border border-white/10 flex items-center justify-center gap-2"
        >
          <SpeakerLow size={26} /> {t.volDown}
        </button>
        <button
          type="button"
          onClick={() => send("input:hotkey", { keys: ["volume_up"] })}
          className="h-20 rounded-2xl bg-[#0C0C0D] border border-white/10 flex items-center justify-center gap-2"
        >
          <SpeakerHigh size={26} /> {t.volUp}
        </button>
      </div>
    </div>
  );
}
