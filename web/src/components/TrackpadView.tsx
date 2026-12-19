import { useEffect, useRef, useState } from "react";
import { LiveKeyboardInput } from "./LiveKeyboardInput";
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ArrowsClockwise,
  ClipboardText,
  Crosshair,
  MagnifyingGlassPlus,
  PaperPlaneRight,
  Trash,
} from "@phosphor-icons/react";
import { getDict, type Locale } from "../i18n";
import type { WindowInfo } from "../types/protocol";

export function TrackpadView({
  token,
  deviceId = "",
  deviceSecret = "",
  windows,
  clipboardText,
  sensitivity = 2.0,
  send,
  locale,
}: {
  token: string;
  deviceId?: string;
  deviceSecret?: string;
  windows: WindowInfo[];
  clipboardText?: string;
  sensitivity?: number;
  send: (type: string, payload?: Record<string, unknown>) => void;
  locale?: Locale;
}) {
  const t = getDict(locale);
  const [sniper, setSniper] = useState(false);
  const [dragLock, setDragLock] = useState(false);
  const [text, setText] = useState("");
  const [targetHwnd, setTargetHwnd] = useState<number | null>(null);
  const [loupeUrl, setLoupeUrl] = useState<string | null>(null);

  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const hadMultiTouch = useRef(false);
  const movedDist = useRef(0);
  const pendingMove = useRef({ dx: 0, dy: 0 });
  const rafId = useRef<number | null>(null);

  useEffect(() => {
    send("system:windows_list");
  }, [send]);

  useEffect(() => {
    if (clipboardText) {
      setText(clipboardText);
    }
  }, [clipboardText]);

  const flushMove = () => {
    rafId.current = null;
    if (pendingMove.current.dx !== 0 || pendingMove.current.dy !== 0) {
      send("input:mouse_move", {
        dx: Math.round(pendingMove.current.dx),
        dy: Math.round(pendingMove.current.dy),
      });
      pendingMove.current = { dx: 0, dy: 0 };
    }
  };

  const openLoupe = () => {
    const qs = new URLSearchParams({ token, t: String(Date.now()) });
    if (deviceId) qs.set("device_id", deviceId);
    if (deviceSecret) qs.set("device_secret", deviceSecret);
    setLoupeUrl(`/api/loupe?${qs.toString()}`);
  };

  const dispatchPrompt = (submit: boolean) => {
    if (!text) return;
    send("input:paste_prompt", { text, hwnd: targetHwnd, submit });
    setText("");
  };

  return (
    <div className="flex flex-col gap-3.5">
      <div className="flex items-center gap-2 overflow-x-auto lc-scroll-hidden pb-0.5">
        <button
          type="button"
          aria-label={t.refreshWindows}
          onClick={() => send("system:windows_list")}
          className="min-w-[44px] min-h-[44px] rounded-xl lc-surface text-slate-200 flex items-center justify-center shrink-0 active:bg-[#222226]"
        >
          <ArrowsClockwise size={17} aria-hidden="true" />
        </button>
        {windows.slice(0, 8).map((w) => {
          const isSelected = targetHwnd === w.hwnd || (!targetHwnd && w.active);
          return (
            <button
              key={w.hwnd}
              type="button"
              aria-pressed={isSelected}
              onClick={() => {
                setTargetHwnd(w.hwnd);
                send("system:window_focus", { hwnd: w.hwnd });
              }}
              className={`min-h-[44px] px-3.5 rounded-xl text-xs max-w-[168px] truncate shrink-0 border flex items-center gap-2 ${
                isSelected
                  ? "bg-[#E11D48] border-[#E11D48] text-white font-semibold"
                  : "bg-[#0C0C0E] border-white/10 text-slate-200 active:bg-[#161618]"
              }`}
            >
              {isSelected && <span className="w-1.5 h-1.5 rounded-full bg-white shrink-0" aria-hidden="true" />}
              <span className="truncate">{w.process || w.title}</span>
            </button>
          );
        })}
      </div>

      <div
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
          if (pointers.current.size > 1) hadMultiTouch.current = true;
          if (pointers.current.size === 1) movedDist.current = 0;
        }}
        onPointerMove={(e) => {
          const prev = pointers.current.get(e.pointerId);
          if (!prev) return;
          const rawDx = e.clientX - prev.x;
          const rawDy = e.clientY - prev.y;
          pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
          movedDist.current += Math.hypot(rawDx, rawDy);

          if (pointers.current.size >= 2) {
            if (Math.abs(rawDy) >= 1.5) {
              send("input:scroll", { dy: Math.round(rawDy * -8) });
            }
            return;
          }

          const mult = sniper ? Math.max(0.25, sensitivity * 0.25) : sensitivity;
          pendingMove.current.dx += rawDx * mult;
          pendingMove.current.dy += rawDy * mult;
          if (!rafId.current) rafId.current = requestAnimationFrame(flushMove);
        }}
        onPointerUp={(e) => {
          const wasSingleTap = pointers.current.size === 1 && !hadMultiTouch.current && movedDist.current < 6;
          pointers.current.delete(e.pointerId);
          if (pointers.current.size === 0) hadMultiTouch.current = false;
          if (wasSingleTap) send("input:mouse_click", { button: "left" });
        }}
        onPointerCancel={(e) => {
          pointers.current.delete(e.pointerId);
          if (pointers.current.size === 0) hadMultiTouch.current = false;
        }}
        className={`h-48 rounded-3xl lc-trackpad-surface border touch-none flex flex-col items-center justify-center gap-1.5 px-4 text-center ${
          sniper ? "border-[#E11D48]/65 shadow-[inset_0_0_32px_rgba(225,29,72,0.12)]" : "border-white/10"
        }`}
      >
        <span className={`text-xs font-semibold tracking-wider ${sniper ? "text-rose-300" : "text-slate-300"}`}>
          TRACKPAD ({sniper ? t.trackpadPrecision : t.trackpadNormal})
        </span>
        <span className="text-[11px] text-slate-400">{t.trackpadHint}</span>
        {dragLock && (
          <span className="mt-1 px-2.5 py-0.5 rounded-full bg-[#E11D48]/20 border border-[#E11D48]/50 text-[10px] font-semibold text-rose-200 uppercase tracking-wider">
            {t.drag}
          </span>
        )}
      </div>

      <div className="grid grid-cols-4 gap-2">
        <button
          type="button"
          onClick={() => send("input:mouse_click", { button: "left" })}
          className="min-h-[44px] rounded-xl lc-card text-xs font-medium text-slate-200 active:bg-[#161618]"
        >
          {t.leftClick}
        </button>
        <button
          type="button"
          onClick={() => send("input:mouse_click", { button: "right" })}
          className="min-h-[44px] rounded-xl lc-card text-xs font-medium text-slate-200 active:bg-[#161618]"
        >
          {t.rightClick}
        </button>
        <button
          type="button"
          aria-pressed={sniper}
          onClick={() => setSniper((v) => !v)}
          className={`min-h-[44px] rounded-xl flex items-center justify-center gap-1.5 text-xs font-medium border ${
            sniper
              ? "bg-[#E11D48] border-[#E11D48] text-white"
              : "bg-[#0C0C0E] border-white/10 text-slate-200 active:bg-[#161618]"
          }`}
        >
          <Crosshair size={16} aria-hidden="true" /> {t.sniper}
        </button>
        <button
          type="button"
          onClick={openLoupe}
          className="min-h-[44px] rounded-xl lc-card flex items-center justify-center gap-1.5 text-xs font-medium text-slate-200 active:bg-[#161618]"
        >
          <MagnifyingGlassPlus size={16} aria-hidden="true" /> {t.loupe}
        </button>
      </div>

      <LiveKeyboardInput send={send} locale={locale} showQuickKeys={false} />

      <section className="lc-card p-3.5 flex flex-col gap-2.5">
        <div className="flex items-center justify-between">
          <span className="text-[11px] uppercase tracking-wider font-medium text-slate-400">
            {t.promptTitle}
          </span>
          {text.length > 0 && (
            <span className="text-[11px] text-slate-400 tabular-mono">{text.length}</span>
          )}
        </div>
        <textarea
          rows={3}
          aria-label={t.promptTitle}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={t.promptPlaceholder}
          className="w-full p-3 rounded-xl bg-[#161618] border border-white/10 focus:border-[#E11D48] text-sm text-slate-50 placeholder:text-slate-500 resize-none"
        />
        <div className="grid grid-cols-3 gap-2">
          <button
            type="button"
            onClick={() => send("clipboard:pull")}
            className="min-h-[44px] rounded-xl lc-surface text-xs font-medium text-slate-200 flex items-center justify-center gap-1.5 active:bg-[#222226]"
          >
            <ClipboardText size={15} aria-hidden="true" /> {t.pullClipboard}
          </button>
          <button
            type="button"
            disabled={!text}
            onClick={() => dispatchPrompt(false)}
            className="min-h-[44px] rounded-xl lc-surface text-xs font-medium text-slate-200 disabled:opacity-45 active:bg-[#222226]"
          >
            {t.paste}
          </button>
          <button
            type="button"
            aria-label={t.sendPromptAria}
            disabled={!text}
            onClick={() => dispatchPrompt(true)}
            className="min-h-[44px] rounded-xl bg-[#E11D48] hover:bg-[#be123c] active:bg-[#9f1239] disabled:opacity-45 text-white text-xs font-semibold flex items-center justify-center gap-1.5"
          >
            <PaperPlaneRight size={16} weight="fill" aria-hidden="true" /> {t.sendPrompt}
          </button>
        </div>
      </section>

      <section className="lc-card p-3.5 flex flex-col gap-2.5">
        <span className="text-[11px] uppercase tracking-wider font-medium text-slate-400">
          {t.shortcutsTitle}
        </span>

        <div className="grid grid-cols-3 gap-2">
          <button type="button" onClick={() => send("input:hotkey", { keys: ["ctrl", "a"] })} className="min-h-[44px] rounded-xl lc-surface text-xs font-medium text-slate-200 active:bg-[#222226]">Ctrl+A</button>
          <button type="button" onClick={() => send("input:hotkey", { keys: ["ctrl", "c"] })} className="min-h-[44px] rounded-xl lc-surface text-xs font-medium text-slate-200 active:bg-[#222226]">{t.copy}</button>
          <button type="button" onClick={() => send("input:hotkey", { keys: ["ctrl", "v"] })} className="min-h-[44px] rounded-xl lc-surface text-xs font-medium text-slate-200 active:bg-[#222226]">{t.paste}</button>
          <button type="button" onClick={() => send("input:hotkey", { keys: ["ctrl", "z"] })} className="min-h-[44px] rounded-xl lc-surface text-xs font-medium text-slate-200 active:bg-[#222226]">{t.undo}</button>
          <button type="button" onClick={() => send("input:hotkey", { keys: ["win", "d"] })} className="min-h-[44px] rounded-xl lc-surface text-xs font-medium text-slate-200 active:bg-[#222226]">{t.desktop}</button>
          <button type="button" aria-label={t.closeAdTab} onClick={() => send("tabs:close_popup")} className="min-h-[44px] rounded-xl bg-rose-950/30 border border-rose-500/35 text-xs text-rose-200 flex items-center justify-center active:bg-rose-950/50">
            <Trash size={16} aria-hidden="true" />
          </button>
        </div>

        <div className="grid grid-cols-5 gap-2">
          <button type="button" aria-label="Arrow Left" onClick={() => send("input:hotkey", { keys: ["left"] })} className="min-h-[44px] rounded-xl lc-surface text-slate-200 flex items-center justify-center active:bg-[#222226]"><ArrowLeft size={16} aria-hidden="true" /></button>
          <button type="button" aria-label="Arrow Down" onClick={() => send("input:hotkey", { keys: ["down"] })} className="min-h-[44px] rounded-xl lc-surface text-slate-200 flex items-center justify-center active:bg-[#222226]"><ArrowDown size={16} aria-hidden="true" /></button>
          <button type="button" aria-label="Arrow Up" onClick={() => send("input:hotkey", { keys: ["up"] })} className="min-h-[44px] rounded-xl lc-surface text-slate-200 flex items-center justify-center active:bg-[#222226]"><ArrowUp size={16} aria-hidden="true" /></button>
          <button type="button" aria-label="Arrow Right" onClick={() => send("input:hotkey", { keys: ["right"] })} className="min-h-[44px] rounded-xl lc-surface text-slate-200 flex items-center justify-center active:bg-[#222226]"><ArrowRight size={16} aria-hidden="true" /></button>
          <button
            type="button"
            aria-pressed={dragLock}
            onClick={() => {
              const next = !dragLock;
              setDragLock(next);
              send(next ? "input:mouse_down" : "input:mouse_up", { button: "left" });
            }}
            className={`min-h-[44px] rounded-xl text-[11px] font-medium border ${
              dragLock
                ? "bg-[#E11D48] border-[#E11D48] text-white"
                : "bg-[#161618] border-white/10 text-slate-200 active:bg-[#222226]"
            }`}
          >
            {t.drag}
          </button>
        </div>

        <div className="grid grid-cols-4 gap-2">
          <button type="button" onClick={() => send("input:hotkey", { keys: ["enter"] })} className="min-h-[44px] rounded-xl lc-surface text-xs font-medium text-slate-200 active:bg-[#222226]">Enter</button>
          <button type="button" onClick={() => send("input:hotkey", { keys: ["backspace"] })} className="min-h-[44px] rounded-xl lc-surface text-xs font-medium text-slate-200 active:bg-[#222226]">{t.del}</button>
          <button type="button" onClick={() => send("input:hotkey", { keys: ["tab"] })} className="min-h-[44px] rounded-xl lc-surface text-xs font-medium text-slate-200 active:bg-[#222226]">Tab</button>
          <button type="button" onClick={() => send("input:hotkey", { keys: ["escape"] })} className="min-h-[44px] rounded-xl lc-surface text-xs font-medium text-slate-200 active:bg-[#222226]">Esc</button>
        </div>
      </section>

      {loupeUrl && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={t.loupe}
          className="fixed inset-0 z-50 bg-black/85 backdrop-blur-sm flex flex-col items-center justify-center gap-4 p-6"
          onClick={() => setLoupeUrl(null)}
        >
          <img
            src={loupeUrl}
            alt="Cursor Loupe"
            onClick={(e) => e.stopPropagation()}
            className="w-64 h-64 rounded-2xl border border-[#E11D48]/60 shadow-2xl"
          />
          <div className="flex gap-3">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                openLoupe();
              }}
              className="min-h-[44px] px-5 rounded-xl lc-surface text-xs font-semibold text-slate-100 active:bg-[#222226]"
            >
              {t.refresh}
            </button>
            <button
              type="button"
              onClick={() => setLoupeUrl(null)}
              className="min-h-[44px] px-5 rounded-xl bg-[#E11D48] hover:bg-[#be123c] text-white text-xs font-semibold"
            >
              {t.close}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
