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
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-2 overflow-x-auto pb-1">
        <button
          type="button"
          aria-label={t.refreshWindows}
          onClick={() => send("system:windows_list")}
          className="min-w-[40px] min-h-[40px] rounded-xl bg-[#181818] text-slate-300 flex items-center justify-center shrink-0"
        >
          <ArrowsClockwise size={16} />
        </button>
        {windows.slice(0, 8).map((w) => {
          const isSelected = targetHwnd === w.hwnd || (!targetHwnd && w.active);
          return (
            <button
              key={w.hwnd}
              type="button"
              onClick={() => {
                setTargetHwnd(w.hwnd);
                send("system:window_focus", { hwnd: w.hwnd });
              }}
              className={`min-h-[40px] px-3 rounded-xl text-xs max-w-[160px] truncate shrink-0 border ${
                isSelected
                  ? "bg-[#E11D48] border-[#E11D48] text-white font-medium"
                  : "bg-[#0C0C0D] border-white/10 text-slate-300"
              }`}
            >
              {w.process || w.title}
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
        className="h-44 rounded-3xl bg-[#0C0C0D] border border-white/10 touch-none flex flex-col items-center justify-center gap-1 text-xs text-slate-500"
      >
        <span className="font-medium text-slate-400">
          TRACKPAD ({sniper ? t.trackpadPrecision : t.trackpadNormal})
        </span>
        <span className="text-[11px] text-slate-600">{t.trackpadHint}</span>
      </div>

      <div className="grid grid-cols-4 gap-2">
        <button
          type="button"
          onClick={() => send("input:mouse_click", { button: "left" })}
          className="min-h-[44px] rounded-xl bg-[#0C0C0D] border border-white/10 text-xs font-medium"
        >
          {t.leftClick}
        </button>
        <button
          type="button"
          onClick={() => send("input:mouse_click", { button: "right" })}
          className="min-h-[44px] rounded-xl bg-[#0C0C0D] border border-white/10 text-xs font-medium"
        >
          {t.rightClick}
        </button>
        <button
          type="button"
          onClick={() => setSniper((v) => !v)}
          className={`min-h-[44px] rounded-xl flex items-center justify-center gap-1 text-xs font-medium ${
            sniper ? "bg-[#E11D48] text-white" : "bg-[#0C0C0D] border border-white/10"
          }`}
        >
          <Crosshair size={16} /> {t.sniper}
        </button>
        <button
          type="button"
          onClick={openLoupe}
          className="min-h-[44px] rounded-xl bg-[#0C0C0D] border border-white/10 flex items-center justify-center gap-1 text-xs font-medium"
        >
          <MagnifyingGlassPlus size={16} /> {t.loupe}
        </button>
      </div>

      <LiveKeyboardInput send={send} locale={locale} showQuickKeys={false} />

      <div className="rounded-2xl bg-[#0C0C0D] border border-white/10 p-3 flex flex-col gap-2">
        <textarea
          rows={3}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={t.promptPlaceholder}
          className="w-full p-2.5 rounded-xl bg-[#181818] border border-white/5 text-sm text-slate-50 resize-none"
        />
        <div className="grid grid-cols-3 gap-2">
          <button
            type="button"
            onClick={() => send("clipboard:pull")}
            className="min-h-[44px] rounded-xl bg-[#181818] text-xs flex items-center justify-center gap-1"
          >
            <ClipboardText size={15} /> {t.pullClipboard}
          </button>
          <button
            type="button"
            onClick={() => dispatchPrompt(false)}
            className="min-h-[44px] rounded-xl bg-[#181818] text-xs font-medium"
          >
            {t.paste}
          </button>
          <button
            type="button"
            aria-label={t.sendPromptAria}
            onClick={() => dispatchPrompt(true)}
            className="min-h-[44px] rounded-xl bg-[#E11D48] text-white text-xs font-semibold flex items-center justify-center gap-1"
          >
            <PaperPlaneRight size={16} weight="fill" /> {t.sendPrompt}
          </button>
        </div>
      </div>

      <div className="grid grid-cols-6 gap-1.5">
        <button type="button" onClick={() => send("input:hotkey", { keys: ["ctrl", "a"] })} className="min-h-[40px] rounded-lg bg-[#0C0C0D] border border-white/10 text-[11px]">Ctrl+A</button>
        <button type="button" onClick={() => send("input:hotkey", { keys: ["ctrl", "c"] })} className="min-h-[40px] rounded-lg bg-[#0C0C0D] border border-white/10 text-[11px]">{t.copy}</button>
        <button type="button" onClick={() => send("input:hotkey", { keys: ["ctrl", "v"] })} className="min-h-[40px] rounded-lg bg-[#0C0C0D] border border-white/10 text-[11px]">{t.paste}</button>
        <button type="button" onClick={() => send("input:hotkey", { keys: ["ctrl", "z"] })} className="min-h-[40px] rounded-lg bg-[#0C0C0D] border border-white/10 text-[11px]">{t.undo}</button>
        <button type="button" onClick={() => send("input:hotkey", { keys: ["win", "d"] })} className="min-h-[40px] rounded-lg bg-[#0C0C0D] border border-white/10 text-[11px]">{t.desktop}</button>
        <button type="button" aria-label={t.closeAdTab} onClick={() => send("tabs:close_popup")} className="min-h-[40px] rounded-lg bg-[#181818] text-[11px] flex items-center justify-center">
          <Trash size={14} />
        </button>
      </div>

      <div className="grid grid-cols-5 gap-1.5">
        <button type="button" onClick={() => send("input:hotkey", { keys: ["left"] })} className="min-h-[44px] rounded-xl bg-[#0C0C0D] border border-white/10 flex items-center justify-center"><ArrowLeft size={16} /></button>
        <button type="button" onClick={() => send("input:hotkey", { keys: ["down"] })} className="min-h-[44px] rounded-xl bg-[#0C0C0D] border border-white/10 flex items-center justify-center"><ArrowDown size={16} /></button>
        <button type="button" onClick={() => send("input:hotkey", { keys: ["up"] })} className="min-h-[44px] rounded-xl bg-[#0C0C0D] border border-white/10 flex items-center justify-center"><ArrowUp size={16} /></button>
        <button type="button" onClick={() => send("input:hotkey", { keys: ["right"] })} className="min-h-[44px] rounded-xl bg-[#0C0C0D] border border-white/10 flex items-center justify-center"><ArrowRight size={16} /></button>
        <button
          type="button"
          onClick={() => {
            const next = !dragLock;
            setDragLock(next);
            send(next ? "input:mouse_down" : "input:mouse_up", { button: "left" });
          }}
          className={`min-h-[44px] rounded-xl text-[11px] ${dragLock ? "bg-[#E11D48] text-white" : "bg-[#181818]"}`}
        >
          {t.drag}
        </button>
      </div>

      <div className="grid grid-cols-4 gap-2">
        <button type="button" onClick={() => send("input:hotkey", { keys: ["enter"] })} className="min-h-[44px] rounded-xl bg-[#0C0C0D] border border-white/10 text-xs">Enter</button>
        <button type="button" onClick={() => send("input:hotkey", { keys: ["backspace"] })} className="min-h-[44px] rounded-xl bg-[#0C0C0D] border border-white/10 text-xs">{t.del}</button>
        <button type="button" onClick={() => send("input:hotkey", { keys: ["tab"] })} className="min-h-[44px] rounded-xl bg-[#0C0C0D] border border-white/10 text-xs">Tab</button>
        <button type="button" onClick={() => send("input:hotkey", { keys: ["escape"] })} className="min-h-[44px] rounded-xl bg-[#0C0C0D] border border-white/10 text-xs">Esc</button>
      </div>

      {loupeUrl && (
        <div
          className="fixed inset-0 z-50 bg-black/85 flex flex-col items-center justify-center gap-4 p-6"
          onClick={() => setLoupeUrl(null)}
        >
          <img src={loupeUrl} alt="Cursor Loupe" className="w-64 h-64 rounded-2xl border border-rose-500/60" />
          <div className="flex gap-3">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                openLoupe();
              }}
              className="min-h-[44px] px-4 rounded-xl bg-[#181818] text-xs font-medium"
            >
              {t.refresh}
            </button>
            <button
              type="button"
              onClick={() => setLoupeUrl(null)}
              className="min-h-[44px] px-4 rounded-xl bg-[#E11D48] text-white text-xs font-medium"
            >
              {t.close}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
