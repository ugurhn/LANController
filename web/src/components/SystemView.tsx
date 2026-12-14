import { useEffect, useState } from "react";
import { Desktop, Lock, MoonStars, SpeakerHigh, SpeakerSlash, Timer } from "@phosphor-icons/react";
import { getDict, type Locale } from "../i18n";
import type { AudioState, SleepTimerState, WindowInfo } from "../types/protocol";
import { formatTime } from "./formatTime";

export function SystemView({
  audio,
  sleepTimer,
  windows,
  send,
  locale,
}: {
  audio: AudioState;
  sleepTimer: SleepTimerState;
  windows: WindowInfo[];
  send: (type: string, payload?: Record<string, unknown>) => void;
  locale?: Locale;
}) {
  const t = getDict(locale);
  const [timerAction, setTimerAction] = useState<"monitor_off" | "lock" | "sleep">("monitor_off");

  useEffect(() => {
    send("audio:refresh");
    send("system:windows_list");
  }, [send]);

  return (
    <div className="flex flex-col gap-4">
      <div className="rounded-3xl bg-[#0C0C0D] border border-white/10 p-4 flex flex-col gap-3">
        <div className="flex items-center justify-between">
          <button
            type="button"
            onClick={() => send("audio:master_mute", { muted: !audio.masterMuted })}
            className="min-h-[44px] flex items-center gap-2 text-sm font-semibold"
          >
            {audio.masterMuted ? (
              <SpeakerSlash size={18} className="text-rose-400" />
            ) : (
              <SpeakerHigh size={18} />
            )}
            {t.masterVolume}
          </button>
          <span className="text-xs text-slate-400 tabular-mono">{Math.round(audio.masterVolume * 100)}%</span>
        </div>
        <input
          type="range"
          min={0}
          max={1}
          step={0.02}
          value={audio.masterVolume}
          onChange={(e) => send("audio:master_volume", { value: Number(e.target.value) })}
          className="w-full accent-[#E11D48] h-8"
        />
        {audio.sessions.map((s) => (
          <div key={s.pid} className="flex flex-col gap-1 pt-2 border-t border-white/5">
            <div className="flex justify-between items-center text-xs text-slate-300">
              <button
                type="button"
                onClick={() => send("audio:session_mute", { pid: s.pid, muted: !s.muted })}
                className="min-h-[36px] flex items-center gap-1.5"
              >
                {s.muted ? <SpeakerSlash size={14} className="text-rose-400" /> : <SpeakerHigh size={14} />}
                <span>{s.name}</span>
              </button>
              <span className="tabular-mono">{Math.round(s.volume * 100)}%</span>
            </div>
            <input
              type="range"
              min={0}
              max={1}
              step={0.02}
              value={s.volume}
              onChange={(e) => send("audio:session_volume", { pid: s.pid, value: Number(e.target.value) })}
              className="w-full accent-slate-300 h-7"
            />
          </div>
        ))}
        {audio.outputs.length > 0 && (
          <div className="flex flex-wrap gap-2 pt-2 border-t border-white/5">
            {audio.outputs.map((out) => (
              <button
                key={out.id}
                type="button"
                onClick={() => send("audio:output_switch", { id: out.id })}
                className={`min-h-[44px] px-3 rounded-xl text-xs ${
                  out.active ? "bg-[#E11D48] text-white" : "bg-[#181818] text-slate-300"
                }`}
              >
                {out.name}
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="rounded-3xl bg-[#0C0C0D] border border-white/10 p-4 flex flex-col gap-3">
        <div className="flex items-center justify-between">
          <span className="text-sm font-semibold flex items-center gap-2">
            <Timer size={18} /> {t.sleepTimer}
          </span>
          {sleepTimer.active && (
            <span className="text-xs text-rose-400 tabular-mono">{formatTime(sleepTimer.remainingSeconds)}</span>
          )}
        </div>
        <div className="grid grid-cols-3 gap-2">
          {(
            [
              ["monitor_off", t.monitorOff],
              ["lock", t.lock],
              ["sleep", t.sleep],
            ] as const
          ).map(([act, label]) => (
            <button
              key={act}
              type="button"
              onClick={() => setTimerAction(act)}
              className={`min-h-[40px] rounded-xl text-xs ${
                timerAction === act ? "bg-[#E11D48] text-white font-medium" : "bg-[#181818] text-slate-300"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="grid grid-cols-4 gap-2">
          {[15, 30, 45, 60].map((mins) => (
            <button
              key={mins}
              type="button"
              onClick={() => send("sleep_timer:start", { seconds: mins * 60, action: timerAction })}
              className="min-h-[44px] rounded-xl bg-[#181818] text-xs font-medium"
            >
              {mins} {t.minsSuffix}
            </button>
          ))}
        </div>
        {sleepTimer.active && (
          <button
            type="button"
            onClick={() => send("sleep_timer:cancel")}
            className="min-h-[44px] rounded-xl bg-rose-950/60 text-rose-300 text-xs"
          >
            {t.cancelTimer}
          </button>
        )}
      </div>

      <div className="grid grid-cols-3 gap-2">
        <button
          type="button"
          onClick={() => send("system:power", { action: "monitor_off" })}
          className="min-h-[48px] rounded-2xl bg-[#0C0C0D] border border-white/10 text-xs flex flex-col items-center justify-center gap-1"
        >
          <Desktop size={18} /> {t.screenOffBtn}
        </button>
        <button
          type="button"
          onClick={() => send("system:power", { action: "lock" })}
          className="min-h-[48px] rounded-2xl bg-[#0C0C0D] border border-white/10 text-xs flex flex-col items-center justify-center gap-1"
        >
          <Lock size={18} /> {t.lockBtn}
        </button>
        <button
          type="button"
          onClick={() => send("system:power", { action: "sleep" })}
          className="min-h-[48px] rounded-2xl bg-[#0C0C0D] border border-white/10 text-xs flex flex-col items-center justify-center gap-1"
        >
          <MoonStars size={18} /> {t.sleepBtn}
        </button>
      </div>

      <button
        type="button"
        onClick={() => send("system:teleport_monitor")}
        className="min-h-[44px] rounded-xl bg-[#181818] text-xs font-medium"
      >
        {t.teleportMonitor}
      </button>

      {windows.length > 0 && (
        <div className="rounded-3xl bg-[#0C0C0D] border border-white/10 p-4 flex flex-col gap-2">
          <span className="text-xs uppercase tracking-wider text-slate-400">{t.openWindows}</span>
          {windows.slice(0, 8).map((w) => (
            <button
              key={w.hwnd}
              type="button"
              onClick={() => send("system:window_focus", { hwnd: w.hwnd })}
              className="min-h-[44px] px-3 rounded-xl bg-[#181818] text-left text-xs text-slate-200 truncate"
            >
              {w.title}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
