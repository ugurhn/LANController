import { type CSSProperties, useEffect, useState } from "react";
import { ArrowsOutSimple, Desktop, Lock, MoonStars, SpeakerHigh, SpeakerSlash, Timer } from "@phosphor-icons/react";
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

  const masterPct = Math.max(0, Math.min(100, audio.masterVolume * 100));

  return (
    <div className="flex flex-col gap-4">
      <section className="lc-card p-4 flex flex-col gap-3">
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            aria-pressed={audio.masterMuted}
            onClick={() => send("audio:master_mute", { muted: !audio.masterMuted })}
            className="min-h-[44px] px-2 -ml-2 rounded-xl flex items-center gap-2 text-sm font-semibold text-slate-50 active:bg-[#161618]"
          >
            {audio.masterMuted ? (
              <SpeakerSlash size={19} className="text-rose-400" aria-hidden="true" />
            ) : (
              <SpeakerHigh size={19} className="text-[#E11D48]" aria-hidden="true" />
            )}
            <span>{t.masterVolume}</span>
          </button>
          <span className="text-sm font-semibold text-slate-100 tabular-mono">
            {Math.round(masterPct)}%
          </span>
        </div>
        <input
          type="range"
          aria-label={t.masterVolume}
          min={0}
          max={1}
          step={0.02}
          value={audio.masterVolume}
          onChange={(e) => send("audio:master_volume", { value: Number(e.target.value) })}
          style={{ "--range-pct": `${masterPct}%` } as CSSProperties}
          className="lc-range"
        />

        {audio.sessions.map((s) => {
          const pct = Math.max(0, Math.min(100, s.volume * 100));
          return (
            <div key={s.pid} className="flex flex-col gap-1 pt-2.5 border-t border-white/8">
              <div className="flex justify-between items-center text-xs text-slate-200">
                <button
                  type="button"
                  aria-pressed={s.muted}
                  onClick={() => send("audio:session_mute", { pid: s.pid, muted: !s.muted })}
                  className="min-h-[40px] px-1 -ml-1 rounded-lg flex items-center gap-2 active:bg-[#161618]"
                >
                  {s.muted ? (
                    <SpeakerSlash size={15} className="text-rose-400" aria-hidden="true" />
                  ) : (
                    <SpeakerHigh size={15} className="text-slate-300" aria-hidden="true" />
                  )}
                  <span className="font-medium truncate max-w-[210px]">{s.name}</span>
                </button>
                <span className="tabular-mono text-slate-300">{Math.round(pct)}%</span>
              </div>
              <input
                type="range"
                aria-label={s.name}
                min={0}
                max={1}
                step={0.02}
                value={s.volume}
                onChange={(e) => send("audio:session_volume", { pid: s.pid, value: Number(e.target.value) })}
                style={
                  {
                    "--range-pct": `${pct}%`,
                    "--range-fill": "#cbd5e1",
                  } as CSSProperties
                }
                className="lc-range"
              />
            </div>
          );
        })}

        {audio.outputs.length > 0 && (
          <div className="flex flex-col gap-2 pt-3 border-t border-white/8">
            <span className="text-[11px] uppercase tracking-wider font-medium text-slate-400">
              {t.audioOutputsTitle}
            </span>
            <div className="flex flex-wrap gap-2">
              {audio.outputs.map((out) => (
                <button
                  key={out.id}
                  type="button"
                  aria-pressed={out.active}
                  onClick={() => send("audio:output_switch", { id: out.id })}
                  className={`min-h-[44px] px-3.5 rounded-xl text-xs font-medium border ${
                    out.active
                      ? "bg-[#E11D48] border-[#E11D48] text-white"
                      : "bg-[#161618] border-white/10 text-slate-200 active:bg-[#222226]"
                  }`}
                >
                  {out.name}
                </button>
              ))}
            </div>
          </div>
        )}
      </section>

      <section className="lc-card p-4 flex flex-col gap-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-slate-50 flex items-center gap-2">
            <Timer size={18} className="text-[#E11D48]" aria-hidden="true" />
            <span>{t.sleepTimer}</span>
          </h2>
          {sleepTimer.active && (
            <span className="px-2.5 py-1 rounded-full bg-[#E11D48]/15 border border-[#E11D48]/45 text-xs font-semibold text-rose-300 tabular-mono">
              {formatTime(sleepTimer.remainingSeconds)}
            </span>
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
              aria-pressed={timerAction === act}
              onClick={() => setTimerAction(act)}
              className={`min-h-[44px] rounded-xl text-xs font-medium border ${
                timerAction === act
                  ? "bg-[#E11D48] border-[#E11D48] text-white"
                  : "bg-[#161618] border-white/10 text-slate-200 active:bg-[#222226]"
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
              className="min-h-[44px] rounded-xl lc-surface text-xs font-semibold text-slate-100 tabular-mono active:bg-[#222226]"
            >
              {mins} {t.minsSuffix}
            </button>
          ))}
        </div>
        {sleepTimer.active && (
          <button
            type="button"
            onClick={() => send("sleep_timer:cancel")}
            className="min-h-[44px] rounded-xl bg-rose-950/45 border border-rose-500/45 text-rose-200 text-xs font-semibold active:bg-rose-950/65"
          >
            {t.cancelTimer}
          </button>
        )}
      </section>

      <section className="lc-card p-4 flex flex-col gap-3">
        <span className="text-[11px] uppercase tracking-wider font-medium text-slate-400">
          {t.powerTitle}
        </span>
        <div className="grid grid-cols-3 gap-2">
          <button
            type="button"
            onClick={() => send("system:power", { action: "monitor_off" })}
            className="min-h-[56px] rounded-2xl lc-surface text-xs font-medium text-slate-200 flex flex-col items-center justify-center gap-1.5 active:bg-[#222226]"
          >
            <Desktop size={18} aria-hidden="true" />
            <span>{t.screenOffBtn}</span>
          </button>
          <button
            type="button"
            onClick={() => send("system:power", { action: "lock" })}
            className="min-h-[56px] rounded-2xl lc-surface text-xs font-medium text-slate-200 flex flex-col items-center justify-center gap-1.5 active:bg-[#222226]"
          >
            <Lock size={18} aria-hidden="true" />
            <span>{t.lockBtn}</span>
          </button>
          <button
            type="button"
            onClick={() => send("system:power", { action: "sleep" })}
            className="min-h-[56px] rounded-2xl bg-rose-950/30 border border-rose-500/35 text-xs font-medium text-rose-200 flex flex-col items-center justify-center gap-1.5 active:bg-rose-950/50"
          >
            <MoonStars size={18} aria-hidden="true" />
            <span>{t.sleepBtn}</span>
          </button>
        </div>

        <button
          type="button"
          onClick={() => send("system:teleport_monitor")}
          className="min-h-[44px] rounded-xl lc-surface text-xs font-medium text-slate-200 flex items-center justify-center gap-2 active:bg-[#222226]"
        >
          <ArrowsOutSimple size={16} aria-hidden="true" />
          <span>{t.teleportMonitor}</span>
        </button>
      </section>

      {windows.length > 0 && (
        <section className="lc-card p-4 flex flex-col gap-2">
          <span className="text-[11px] uppercase tracking-wider font-medium text-slate-400">
            {t.openWindows}
          </span>
          {windows.slice(0, 8).map((w) => (
            <button
              key={w.hwnd}
              type="button"
              onClick={() => send("system:window_focus", { hwnd: w.hwnd })}
              className={`min-h-[44px] px-3.5 rounded-xl border text-left text-xs truncate flex items-center gap-2.5 ${
                w.active
                  ? "bg-[#161618] border-[#E11D48]/55 text-slate-50 font-medium"
                  : "bg-black/45 border-white/8 text-slate-200 active:bg-[#161618]"
              }`}
            >
              <span
                aria-hidden="true"
                className={`w-1.5 h-1.5 rounded-full shrink-0 ${w.active ? "bg-[#E11D48]" : "bg-slate-600"}`}
              />
              <span className="truncate">{w.title}</span>
            </button>
          ))}
        </section>
      )}
    </div>
  );
}
