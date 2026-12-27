import { useCallback, useEffect, useRef, useState } from "react";
import { LiveKeyboardInput } from "./LiveKeyboardInput";
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ArrowsClockwise,
  ArrowsIn,
  ArrowsOut,
  ClipboardText,
  Crosshair,
  HandGrabbing,
  Keyboard,
  MagnifyingGlassPlus,
  PaperPlaneRight,
  Trash,
} from "@phosphor-icons/react";
import { getDict, type Locale } from "../i18n";
import type { WindowInfo } from "../types/protocol";

function pointerCentroidY(map: Map<number, { x: number; y: number }>): number {
  let sum = 0;
  for (const pt of map.values()) sum += pt.y;
  return map.size > 0 ? sum / map.size : 0;
}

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
  const [tapDragging, setTapDragging] = useState(false);
  const [text, setText] = useState("");
  const [targetHwnd, setTargetHwnd] = useState<number | null>(null);
  const [loupeUrl, setLoupeUrl] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [showFsKeyboard, setShowFsKeyboard] = useState(false);

  const dragLockRef = useRef(false);
  const tapDragActiveRef = useRef(false);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const hadMultiTouch = useRef(false);
  const movedDist = useRef(0);
  const pointerDownAt = useRef(0);
  const lastTapAt = useRef(0);
  const lastScrollCentroidY = useRef<number | null>(null);
  const scrollRemainder = useRef(0);
  const pendingMove = useRef({ dx: 0, dy: 0 });
  const rafId = useRef<number | null>(null);

  const isDragging = dragLock || tapDragging;

  const releaseAllHeldButtons = useCallback(() => {
    if (tapDragActiveRef.current) {
      tapDragActiveRef.current = false;
      setTapDragging(false);
      send("input:mouse_up", { button: "left" });
    }
    if (dragLockRef.current) {
      dragLockRef.current = false;
      setDragLock(false);
      send("input:mouse_up", { button: "left" });
    }
  }, [send]);

  const toggleDragLock = useCallback(() => {
    if (tapDragActiveRef.current) {
      tapDragActiveRef.current = false;
      setTapDragging(false);
    }
    const next = !dragLockRef.current;
    dragLockRef.current = next;
    setDragLock(next);
    send(next ? "input:mouse_down" : "input:mouse_up", { button: "left" });
  }, [send]);

  useEffect(() => {
    send("system:windows_list");
  }, [send]);

  useEffect(() => {
    if (clipboardText) {
      setText(clipboardText);
    }
  }, [clipboardText]);

  // Always cancel pending RAF and release held left button on unmount / tab switch / backgrounding
  useEffect(() => {
    const onHidden = () => {
      if (document.visibilityState === "hidden") releaseAllHeldButtons();
    };
    const onPageHide = () => releaseAllHeldButtons();
    document.addEventListener("visibilitychange", onHidden);
    window.addEventListener("pagehide", onPageHide);
    return () => {
      document.removeEventListener("visibilitychange", onHidden);
      window.removeEventListener("pagehide", onPageHide);
      if (rafId.current !== null) {
        cancelAnimationFrame(rafId.current);
        rafId.current = null;
      }
      releaseAllHeldButtons();
    };
  }, [releaseAllHeldButtons]);

  const flushMove = () => {
    rafId.current = null;
    const sendX = Math.trunc(pendingMove.current.dx);
    const sendY = Math.trunc(pendingMove.current.dy);
    if (sendX !== 0 || sendY !== 0) {
      pendingMove.current.dx -= sendX;
      pendingMove.current.dy -= sendY;
      send("input:mouse_move", { dx: sendX, dy: sendY });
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

  const handleLeftClickBtn = () => {
    if (dragLockRef.current || tapDragActiveRef.current) {
      releaseAllHeldButtons();
      return;
    }
    send("input:mouse_click", { button: "left" });
  };

  const trackpadSurface = (
    <div
      onPointerDown={(e) => {
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          // ignore iOS WebKit capture quirks
        }
        pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

        if (pointers.current.size > 1) {
          hadMultiTouch.current = true;
          lastScrollCentroidY.current = pointerCentroidY(pointers.current);
          scrollRemainder.current = 0;
          if (tapDragActiveRef.current) {
            tapDragActiveRef.current = false;
            setTapDragging(false);
            send("input:mouse_up", { button: "left" });
          }
          return;
        }

        movedDist.current = 0;
        pointerDownAt.current = Date.now();
        lastScrollCentroidY.current = null;
        scrollRemainder.current = 0;

        // Double-tap and hold to drag (classic laptop trackpad gesture)
        if (!dragLockRef.current && pointerDownAt.current - lastTapAt.current < 280) {
          lastTapAt.current = 0;
          tapDragActiveRef.current = true;
          setTapDragging(true);
          send("input:mouse_down", { button: "left" });
        }
      }}
      onPointerMove={(e) => {
        const prev = pointers.current.get(e.pointerId);
        if (!prev) return;
        const rawDx = e.clientX - prev.x;
        const rawDy = e.clientY - prev.y;
        pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
        movedDist.current += Math.hypot(rawDx, rawDy);

        if (pointers.current.size >= 2) {
          const centroidY = pointerCentroidY(pointers.current);
          if (lastScrollCentroidY.current !== null) {
            const deltaY = centroidY - lastScrollCentroidY.current;
            scrollRemainder.current += deltaY * 6;
            const sendScroll = Math.trunc(scrollRemainder.current);
            if (Math.abs(sendScroll) >= 30) {
              scrollRemainder.current -= sendScroll;
              send("input:scroll", { dy: sendScroll });
            }
          }
          lastScrollCentroidY.current = centroidY;
          return;
        }

        if (hadMultiTouch.current) return;

        const mult = sniper ? Math.max(0.25, sensitivity * 0.25) : sensitivity;
        pendingMove.current.dx += rawDx * mult;
        pendingMove.current.dy += rawDy * mult;
        if (!rafId.current) rafId.current = requestAnimationFrame(flushMove);
      }}
      onPointerUp={(e) => {
        const countBefore = pointers.current.size;
        pointers.current.delete(e.pointerId);

        if (pointers.current.size > 0) {
          lastScrollCentroidY.current = pointerCentroidY(pointers.current);
          return;
        }

        if (rafId.current !== null) {
          cancelAnimationFrame(rafId.current);
          flushMove();
        }

        const wasTapDrag = tapDragActiveRef.current;
        if (wasTapDrag) {
          tapDragActiveRef.current = false;
          setTapDragging(false);
          lastTapAt.current = 0;
          send("input:mouse_up", { button: "left" });
          hadMultiTouch.current = false;
          lastScrollCentroidY.current = null;
          return;
        }

        const elapsed = Date.now() - pointerDownAt.current;
        const wasSingleTap =
          countBefore === 1 &&
          !hadMultiTouch.current &&
          !dragLockRef.current &&
          movedDist.current < 6 &&
          elapsed < 340;

        hadMultiTouch.current = false;
        lastScrollCentroidY.current = null;
        scrollRemainder.current = 0;

        if (wasSingleTap) {
          lastTapAt.current = Date.now();
          send("input:mouse_click", { button: "left" });
        } else {
          lastTapAt.current = 0;
        }
      }}
      onPointerCancel={(e) => {
        pointers.current.delete(e.pointerId);
        if (pointers.current.size === 0) {
          if (rafId.current !== null) {
            cancelAnimationFrame(rafId.current);
            rafId.current = null;
          }
          if (tapDragActiveRef.current) {
            tapDragActiveRef.current = false;
            setTapDragging(false);
            send("input:mouse_up", { button: "left" });
          }
          hadMultiTouch.current = false;
          lastScrollCentroidY.current = null;
          scrollRemainder.current = 0;
          lastTapAt.current = 0;
        }
      }}
      className={`relative rounded-3xl lc-trackpad-surface border touch-none flex flex-col items-center justify-center gap-1.5 px-4 text-center select-none ${
        expanded ? "flex-1 min-h-0" : "h-48"
      } ${
        isDragging || sniper
          ? "border-[#E11D48]/65 shadow-[inset_0_0_32px_rgba(225,29,72,0.14)]"
          : "border-white/10"
      }`}
    >
      {!expanded && (
        <button
          type="button"
          aria-label={t.expandTrackpad}
          onPointerDown={(e) => e.stopPropagation()}
          onPointerUp={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            setExpanded(true);
          }}
          className="absolute top-2.5 right-2.5 min-w-[40px] min-h-[40px] rounded-xl bg-black/55 border border-white/12 text-slate-200 flex items-center justify-center active:bg-[#222226]"
        >
          <ArrowsOut size={17} aria-hidden="true" />
        </button>
      )}
      <span className={`text-xs font-semibold tracking-wider ${isDragging || sniper ? "text-rose-300" : "text-slate-300"}`}>
        TRACKPAD ({sniper ? t.trackpadPrecision : t.trackpadNormal})
      </span>
      <span className="text-[11px] text-slate-400">{t.trackpadHint}</span>
      {isDragging && (
        <span className="mt-1 px-2.5 py-0.5 rounded-full bg-[#E11D48]/20 border border-[#E11D48]/50 text-[10px] font-semibold text-rose-200 uppercase tracking-wider">
          {t.drag}
        </span>
      )}
    </div>
  );

  const loupeModal = loupeUrl && (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t.loupe}
      className="fixed inset-0 z-[60] bg-black/85 backdrop-blur-sm flex flex-col items-center justify-center gap-4 p-6"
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
  );

  if (expanded) {
    return (
      <div className="fixed inset-0 z-50 bg-black flex flex-col safe-top safe-bottom p-3 gap-2.5 select-none">
        <div className="flex items-center justify-between gap-2 shrink-0">
          <button
            type="button"
            aria-label={t.exitExpandTrackpad}
            onClick={() => {
              setShowFsKeyboard(false);
              setExpanded(false);
            }}
            className="min-h-[42px] px-3.5 rounded-xl lc-surface text-xs font-medium text-slate-100 flex items-center gap-1.5 active:bg-[#222226]"
          >
            <ArrowsIn size={17} aria-hidden="true" />
            <span>{t.exitExpandTrackpad}</span>
          </button>
          <div className="flex items-center gap-2">
            <button
              type="button"
              aria-label={t.sniper}
              aria-pressed={sniper}
              onClick={() => setSniper((v) => !v)}
              className={`min-w-[42px] min-h-[42px] rounded-xl flex items-center justify-center border ${
                sniper
                  ? "bg-[#E11D48] border-[#E11D48] text-white"
                  : "bg-[#161618] border-white/10 text-slate-200 active:bg-[#222226]"
              }`}
            >
              <Crosshair size={17} aria-hidden="true" />
            </button>
            <button
              type="button"
              aria-label={t.loupe}
              onClick={openLoupe}
              className="min-w-[42px] min-h-[42px] rounded-xl lc-surface text-slate-200 flex items-center justify-center active:bg-[#222226]"
            >
              <MagnifyingGlassPlus size={17} aria-hidden="true" />
            </button>
          </div>
        </div>

        {trackpadSurface}

        <div className="flex flex-col gap-2 shrink-0">
          {showFsKeyboard && <LiveKeyboardInput send={send} locale={locale} showQuickKeys />}
          <div className="grid grid-cols-[1fr_0.9fr_1fr_auto] gap-2">
            <button
              type="button"
              onClick={handleLeftClickBtn}
              className="min-h-[48px] rounded-xl lc-card text-xs font-semibold text-slate-100 active:bg-[#161618]"
            >
              {t.leftClick}
            </button>
            <button
              type="button"
              aria-pressed={isDragging}
              onClick={toggleDragLock}
              className={`min-h-[48px] rounded-xl flex items-center justify-center gap-1.5 text-xs font-semibold border ${
                isDragging
                  ? "bg-[#E11D48] border-[#E11D48] text-white"
                  : "bg-[#0C0C0E] border-white/10 text-slate-100 active:bg-[#161618]"
              }`}
            >
              <HandGrabbing size={16} aria-hidden="true" /> {t.drag}
            </button>
            <button
              type="button"
              onClick={() => send("input:mouse_click", { button: "right" })}
              className="min-h-[48px] rounded-xl lc-card text-xs font-semibold text-slate-100 active:bg-[#161618]"
            >
              {t.rightClick}
            </button>
            <button
              type="button"
              aria-label={t.liveKeyboardLabel}
              aria-pressed={showFsKeyboard}
              onClick={() => setShowFsKeyboard((v) => !v)}
              className={`min-w-[48px] min-h-[48px] rounded-xl flex items-center justify-center border ${
                showFsKeyboard
                  ? "bg-[#E11D48] border-[#E11D48] text-white"
                  : "bg-[#161618] border-white/10 text-slate-100 active:bg-[#222226]"
              }`}
            >
              <Keyboard size={20} aria-hidden="true" />
            </button>
          </div>
        </div>

        {loupeModal}
      </div>
    );
  }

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

      {trackpadSurface}

      <div className="grid grid-cols-3 gap-2">
        <button
          type="button"
          onClick={handleLeftClickBtn}
          className="min-h-[44px] rounded-xl lc-card text-xs font-medium text-slate-200 active:bg-[#161618]"
        >
          {t.leftClick}
        </button>
        <button
          type="button"
          aria-pressed={isDragging}
          onClick={toggleDragLock}
          className={`min-h-[44px] rounded-xl flex items-center justify-center gap-1.5 text-xs font-medium border ${
            isDragging
              ? "bg-[#E11D48] border-[#E11D48] text-white"
              : "bg-[#0C0C0E] border-white/10 text-slate-200 active:bg-[#161618]"
          }`}
        >
          <HandGrabbing size={16} aria-hidden="true" /> {t.drag}
        </button>
        <button
          type="button"
          onClick={() => send("input:mouse_click", { button: "right" })}
          className="min-h-[44px] rounded-xl lc-card text-xs font-medium text-slate-200 active:bg-[#161618]"
        >
          {t.rightClick}
        </button>
      </div>

      <div className="grid grid-cols-2 gap-2">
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

        <div className="grid grid-cols-4 gap-2">
          <button type="button" aria-label="Arrow Left" onClick={() => send("input:hotkey", { keys: ["left"] })} className="min-h-[44px] rounded-xl lc-surface text-slate-200 flex items-center justify-center active:bg-[#222226]"><ArrowLeft size={16} aria-hidden="true" /></button>
          <button type="button" aria-label="Arrow Down" onClick={() => send("input:hotkey", { keys: ["down"] })} className="min-h-[44px] rounded-xl lc-surface text-slate-200 flex items-center justify-center active:bg-[#222226]"><ArrowDown size={16} aria-hidden="true" /></button>
          <button type="button" aria-label="Arrow Up" onClick={() => send("input:hotkey", { keys: ["up"] })} className="min-h-[44px] rounded-xl lc-surface text-slate-200 flex items-center justify-center active:bg-[#222226]"><ArrowUp size={16} aria-hidden="true" /></button>
          <button type="button" aria-label="Arrow Right" onClick={() => send("input:hotkey", { keys: ["right"] })} className="min-h-[44px] rounded-xl lc-surface text-slate-200 flex items-center justify-center active:bg-[#222226]"><ArrowRight size={16} aria-hidden="true" /></button>
        </div>

        <div className="grid grid-cols-4 gap-2">
          <button type="button" onClick={() => send("input:hotkey", { keys: ["enter"] })} className="min-h-[44px] rounded-xl lc-surface text-xs font-medium text-slate-200 active:bg-[#222226]">Enter</button>
          <button type="button" onClick={() => send("input:hotkey", { keys: ["backspace"] })} className="min-h-[44px] rounded-xl lc-surface text-xs font-medium text-slate-200 active:bg-[#222226]">{t.del}</button>
          <button type="button" onClick={() => send("input:hotkey", { keys: ["tab"] })} className="min-h-[44px] rounded-xl lc-surface text-xs font-medium text-slate-200 active:bg-[#222226]">Tab</button>
          <button type="button" onClick={() => send("input:hotkey", { keys: ["escape"] })} className="min-h-[44px] rounded-xl lc-surface text-xs font-medium text-slate-200 active:bg-[#222226]">Esc</button>
        </div>
      </section>

      {loupeModal}
    </div>
  );
}
