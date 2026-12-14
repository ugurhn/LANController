import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowsIn,
  ArrowsOut,
  ArrowsOutSimple,
  CursorClick,
  DeviceRotate,
  Eye,
  EyeSlash,
  HandTap,
  Keyboard,
  MagnifyingGlassPlus,
  SpeakerHigh,
  SpeakerSlash,
} from "@phosphor-icons/react";
import { getDict, type Locale } from "../i18n";
import { LiveKeyboardInput } from "./LiveKeyboardInput";

interface MonitorMeta {
  index: number;
  left: number;
  top: number;
  width: number;
  height: number;
}

interface CursorMeta {
  x: number;
  y: number;
  inside: boolean;
}

const PRESETS = [
  { key: "low", maxWidth: 854, quality: 55 },
  { key: "med", maxWidth: 1280, quality: 72 },
  { key: "high", maxWidth: 1920, quality: 82 },
] as const;

export function ScreenView({
  token,
  sensitivity = 2.0,
  send,
  locale,
}: {
  token: string;
  sensitivity?: number;
  send: (type: string, payload?: Record<string, unknown>) => void;
  locale?: Locale;
}) {
  const t = getDict(locale);
  const [frameUrl, setFrameUrl] = useState<string | null>(null);
  const [monitors, setMonitors] = useState<MonitorMeta[]>([]);
  const [cursor, setCursor] = useState<CursorMeta>({ x: 0.5, y: 0.5, inside: false });
  const [monitorIdx, setMonitorIdx] = useState(0);
  const [presetIdx, setPresetIdx] = useState(2);
  const [zoom2x, setZoom2x] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [rotated90, setRotated90] = useState(false);
  const [fillCrop, setFillCrop] = useState(false);
  const [hudHidden, setHudHidden] = useState(false);
  const [showFsKeyboard, setShowFsKeyboard] = useState(false);
  const [audioOn, setAudioOn] = useState(false);
  const [inputMode, setInputMode] = useState<"touch" | "pad">("touch");
  const [ripple, setRipple] = useState<{ x: number; y: number; id: number } | null>(null);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const currentMonRef = useRef<MonitorMeta>({ index: 0, left: 0, top: 0, width: 1920, height: 1080 });
  const prevUrlRef = useRef<string | null>(null);
  const wasNativeFsRef = useRef(false);
  const [stageSize, setStageSize] = useState<{ w: number; h: number }>({ w: 0, h: 0 });
  const [imgAspect, setImgAspect] = useState<number>(16 / 9);

  // WebAudio playback refs
  const audioCtxRef = useRef<AudioContext | null>(null);
  const audioWsRef = useRef<WebSocket | null>(null);
  const audioMetaRef = useRef<{ sampleRate: number; channels: number }>({ sampleRate: 48000, channels: 2 });
  const nextPlayTimeRef = useRef<number>(0);

  // Touch / Mouse gesture refs
  const activeTouches = useRef<Map<number, { x: number; y: number }>>(new Map());
  const gestureStart = useRef<{ x: number; y: number; moved: boolean; time: number; longFired: boolean }>({
    x: 0,
    y: 0,
    moved: false,
    time: 0,
    longFired: false,
  });
  const longPressTimerRef = useRef<number | null>(null);
  const lastTapRef = useRef<number>(0);
  const scrollRemainder = useRef(0);
  const padRemainder = useRef({ x: 0, y: 0 });
  const lastAbsMoveAt = useRef(0);

  useEffect(() => {
    if (!token) return;
    const preset = PRESETS[presetIdx];
    const proto = window.location.protocol === "https:" ? "wss" : "ws";
    const url = `${proto}://${window.location.host}/ws/screen?token=${encodeURIComponent(
      token,
    )}&monitor=${monitorIdx}&max_width=${preset.maxWidth}&quality=${preset.quality}`;
    const ws = new WebSocket(url);
    ws.binaryType = "blob";

    ws.onmessage = (ev) => {
      if (typeof ev.data === "string") {
        const msg = JSON.parse(ev.data);
        if (msg.type === "screen:meta") {
          setMonitors(msg.monitors || []);
          if (msg.monitor) currentMonRef.current = msg.monitor;
          if (msg.cursor) setCursor(msg.cursor);
        }
        return;
      }
      const nextUrl = URL.createObjectURL(ev.data as Blob);
      if (prevUrlRef.current) URL.revokeObjectURL(prevUrlRef.current);
      prevUrlRef.current = nextUrl;
      setFrameUrl(nextUrl);
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: "next" }));
      }
    };

    return () => {
      ws.close();
      if (prevUrlRef.current) {
        URL.revokeObjectURL(prevUrlRef.current);
        prevUrlRef.current = null;
      }
    };
  }, [token, monitorIdx, presetIdx]);

  const stopAudioStream = useCallback(() => {
    if (audioWsRef.current) {
      try {
        audioWsRef.current.close();
      } catch {
        // ignore
      }
      audioWsRef.current = null;
    }
    if (audioCtxRef.current) {
      try {
        void audioCtxRef.current.close();
      } catch {
        // ignore
      }
      audioCtxRef.current = null;
    }
    nextPlayTimeRef.current = 0;
  }, []);

  useEffect(() => {
    if (!audioOn || !token) {
      stopAudioStream();
      return;
    }
    const proto = window.location.protocol === "https:" ? "wss" : "ws";
    const url = `${proto}://${window.location.host}/ws/audio?token=${encodeURIComponent(token)}`;
    const ws = new WebSocket(url);
    ws.binaryType = "arraybuffer";
    audioWsRef.current = ws;

    ws.onmessage = (ev) => {
      if (typeof ev.data === "string") {
        try {
          const msg = JSON.parse(ev.data);
          if (msg.type === "audio:meta") {
            audioMetaRef.current = {
              sampleRate: Number(msg.sampleRate) || 48000,
              channels: Number(msg.channels) || 2,
            };
          }
        } catch {
          // ignore
        }
        return;
      }
      const ctx = audioCtxRef.current;
      if (!ctx || ctx.state === "closed") return;
      if (ctx.state === "suspended") void ctx.resume();

      const pcm = new Int16Array(ev.data as ArrayBuffer);
      const { sampleRate, channels } = audioMetaRef.current;
      const frames = Math.floor(pcm.length / channels);
      if (frames <= 0) return;

      const audioBuf = ctx.createBuffer(channels, frames, sampleRate);
      for (let ch = 0; ch < channels; ch++) {
        const out = audioBuf.getChannelData(ch);
        for (let i = 0; i < frames; i++) {
          out[i] = pcm[i * channels + ch] / 32768;
        }
      }

      const src = ctx.createBufferSource();
      src.buffer = audioBuf;
      src.connect(ctx.destination);

      const now = ctx.currentTime;
      if (nextPlayTimeRef.current < now || nextPlayTimeRef.current > now + 0.25) {
        nextPlayTimeRef.current = now + 0.05;
      }
      src.start(nextPlayTimeRef.current);
      nextPlayTimeRef.current += audioBuf.duration;
    };

    return () => {
      stopAudioStream();
    };
  }, [audioOn, token, stopAudioStream]);

  const toggleAudio = () => {
    if (!audioOn) {
      const AudioCtor =
        window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (AudioCtor) {
        let ctx: AudioContext;
        try {
          ctx = new AudioCtor({ sampleRate: 48000 });
        } catch {
          ctx = new AudioCtor();
        }
        void ctx.resume();
        audioCtxRef.current = ctx;
      }
      setAudioOn(true);
    } else {
      setAudioOn(false);
    }
  };

  const toggleFullscreen = () => {
    const next = !fullscreen;
    setFullscreen(next);
    if (!next) {
      setHudHidden(false);
      setRotated90(false);
      setFillCrop(false);
      setShowFsKeyboard(false);
    }
    const el = containerRef.current;
    try {
      if (next && el?.requestFullscreen && !document.fullscreenElement) {
        void el.requestFullscreen().then(() => {
          wasNativeFsRef.current = true;
        }).catch(() => undefined);
      } else if (!next && document.fullscreenElement) {
        wasNativeFsRef.current = false;
        void document.exitFullscreen().catch(() => undefined);
      }
    } catch {
      // iPhone Safari relies on fixed inset-0
    }
  };

  useEffect(() => {
    const onFsChange = () => {
      if (!document.fullscreenElement && wasNativeFsRef.current) {
        wasNativeFsRef.current = false;
        setFullscreen(false);
        setHudHidden(false);
        setRotated90(false);
        setFillCrop(false);
        setShowFsKeyboard(false);
      }
    };
    document.addEventListener("fullscreenchange", onFsChange);
    return () => document.removeEventListener("fullscreenchange", onFsChange);
  }, []);

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const { width, height } = entry.contentRect;
        setStageSize({ w: Math.floor(width), h: Math.floor(height) });
      }
    });
    ro.observe(stage);
    return () => ro.disconnect();
  }, [fullscreen, hudHidden, rotated90, fillCrop, showFsKeyboard]);

  const mapNormAndAbs = (clientX: number, clientY: number) => {
    const img = imgRef.current;
    const mon = currentMonRef.current;
    if (!img) return { nx: 0.5, ny: 0.5, x: mon.left, y: mon.top };
    const r = img.getBoundingClientRect();
    const vx = Math.max(0, Math.min(1, (clientX - r.left) / Math.max(1, r.width)));
    const vy = Math.max(0, Math.min(1, (clientY - r.top) / Math.max(1, r.height)));
    const nx = rotated90 ? vy : vx;
    const ny = rotated90 ? 1 - vx : vy;
    return {
      nx,
      ny,
      x: mon.left + Math.round(nx * (mon.width - 1)),
      y: mon.top + Math.round(ny * (mon.height - 1)),
    };
  };

  const triggerRipple = (nx: number, ny: number) => {
    const id = Date.now();
    setRipple({ x: nx, y: ny, id });
    window.setTimeout(() => {
      setRipple((cur) => (cur?.id === id ? null : cur));
    }, 320);
  };

  const clearLongPress = () => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  };

  const onSurfacePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (zoom2x) return;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore iOS Safari capture edge cases
    }
    activeTouches.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (activeTouches.current.size === 1) {
      gestureStart.current = { x: e.clientX, y: e.clientY, moved: false, time: Date.now(), longFired: false };
      if (inputMode === "touch") {
        clearLongPress();
        longPressTimerRef.current = window.setTimeout(() => {
          gestureStart.current.longFired = true;
          const pt = mapNormAndAbs(e.clientX, e.clientY);
          send("input:mouse_click_at", { x: pt.x, y: pt.y, button: "right" });
          triggerRipple(pt.nx, pt.ny);
        }, 430);
      }
    } else {
      clearLongPress();
    }
  };

  const onSurfacePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (zoom2x) return;
    const prev = activeTouches.current.get(e.pointerId);
    if (!prev) return;
    const dx = e.clientX - prev.x;
    const dy = e.clientY - prev.y;
    activeTouches.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (activeTouches.current.size === 1) {
      if (Math.hypot(e.clientX - gestureStart.current.x, e.clientY - gestureStart.current.y) > 6) {
        gestureStart.current.moved = true;
        clearLongPress();
      }
      if (inputMode === "pad") {
        const pcDx = rotated90 ? dy : dx;
        const pcDy = rotated90 ? -dx : dy;
        padRemainder.current.x += pcDx * sensitivity;
        padRemainder.current.y += pcDy * sensitivity;
        const sendX = Math.trunc(padRemainder.current.x);
        const sendY = Math.trunc(padRemainder.current.y);
        if (sendX !== 0 || sendY !== 0) {
          padRemainder.current.x -= sendX;
          padRemainder.current.y -= sendY;
          send("input:mouse_move", { dx: sendX, dy: sendY });
        }
      } else if (gestureStart.current.moved) {
        const pt = mapNormAndAbs(e.clientX, e.clientY);
        setCursor({ x: pt.nx, y: pt.ny, inside: true });
        const now = Date.now();
        if (now - lastAbsMoveAt.current >= 28) {
          lastAbsMoveAt.current = now;
          send("input:mouse_abs_move", { x: pt.x, y: pt.y });
        }
      }
    } else if (activeTouches.current.size >= 2) {
      gestureStart.current.moved = true;
      const scrollDelta = rotated90 ? -dx : dy;
      scrollRemainder.current += scrollDelta * 6;
      const sendScroll = Math.trunc(scrollRemainder.current);
      if (Math.abs(sendScroll) >= 30) {
        scrollRemainder.current -= sendScroll;
        send("input:scroll", { dy: sendScroll });
      }
    }
  };

  const onSurfacePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    clearLongPress();
    if (zoom2x) return;
    const countBefore = activeTouches.current.size;
    activeTouches.current.delete(e.pointerId);
    if (countBefore >= 2 && !gestureStart.current.moved && inputMode === "pad") {
      send("input:mouse_click", { button: "right" });
      return;
    }
    if (activeTouches.current.size > 0 || gestureStart.current.longFired) return;

    if (!gestureStart.current.moved && Date.now() - gestureStart.current.time < 320) {
      const now = Date.now();
      const isDouble = now - lastTapRef.current < 260;
      lastTapRef.current = now;
      if (inputMode === "pad") {
        send("input:mouse_click", { button: "left", double: isDouble });
      } else {
        const pt = mapNormAndAbs(e.clientX, e.clientY);
        send("input:mouse_click_at", { x: pt.x, y: pt.y, button: "left", double: isDouble });
        triggerRipple(pt.nx, pt.ny);
      }
    }
  };

  const computeStageBoxStyle = () => {
    if (zoom2x || stageSize.w <= 0 || stageSize.h <= 0) return undefined;
    const ratio = imgAspect || 16 / 9;
    const targetW = rotated90 ? stageSize.h : stageSize.w;
    const targetH = rotated90 ? stageSize.w : stageSize.h;

    let boxW: number;
    let boxH: number;
    if (fillCrop) {
      const byW_h = Math.round(targetW / ratio);
      if (byW_h >= targetH) {
        boxW = targetW;
        boxH = byW_h;
      } else {
        boxW = Math.round(targetH * ratio);
        boxH = targetH;
      }
    } else {
      const byW_h = Math.round(targetW / ratio);
      if (byW_h <= targetH) {
        boxW = targetW;
        boxH = byW_h;
      } else {
        boxW = Math.round(targetH * ratio);
        boxH = targetH;
      }
    }
    return {
      width: boxW,
      height: boxH,
      flexShrink: 0,
      transform: rotated90 ? "rotate(90deg)" : undefined,
    } as const;
  };

  const presetLabels = [t.qualityLow, t.qualityMed, t.qualityHigh];

  const toolbar = (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="flex items-center gap-1.5">
        {!fullscreen && <span className="text-sm font-semibold text-slate-100 mr-1">{t.liveScreenTitle}</span>}
        <button
          type="button"
          onClick={toggleAudio}
          className={`min-h-[34px] px-2.5 rounded-lg text-xs flex items-center gap-1.5 font-medium ${
            audioOn ? "bg-[#E11D48] text-white" : "bg-[#181818] text-slate-300 border border-white/10"
          }`}
        >
          {audioOn ? <SpeakerHigh size={15} weight="fill" /> : <SpeakerSlash size={15} />}
          {audioOn ? t.screenAudioOn : t.screenAudioOff}
        </button>
        <button
          type="button"
          onClick={() => setInputMode((m) => (m === "touch" ? "pad" : "touch"))}
          className={`min-h-[34px] px-2.5 rounded-lg text-xs flex items-center gap-1.5 font-medium ${
            inputMode === "pad" ? "bg-[#E11D48] text-white" : "bg-[#181818] text-slate-300 border border-white/10"
          }`}
        >
          {inputMode === "pad" ? <CursorClick size={15} /> : <HandTap size={15} />}
          {inputMode === "pad" ? t.screenModePad : t.screenModeTouch}
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        {PRESETS.map((p, idx) => (
          <button
            key={p.key}
            type="button"
            onClick={() => setPresetIdx(idx)}
            className={`min-h-[34px] px-2 rounded-lg text-xs ${
              presetIdx === idx ? "bg-[#E11D48] text-white font-medium" : "bg-[#181818] text-slate-300"
            }`}
          >
            {presetLabels[idx]}
          </button>
        ))}
        <button
          type="button"
          onClick={() => setZoom2x((z) => !z)}
          className={`min-h-[34px] px-2 rounded-lg text-xs flex items-center gap-1 ${
            zoom2x ? "bg-[#E11D48] text-white" : "bg-[#181818] text-slate-300"
          }`}
        >
          <MagnifyingGlassPlus size={14} /> 2x
        </button>
        {fullscreen && (
          <>
            <button
              type="button"
              onClick={() => setRotated90((r) => !r)}
              className={`min-h-[34px] px-2 rounded-lg text-xs flex items-center gap-1 ${
                rotated90 ? "bg-[#E11D48] text-white" : "bg-[#181818] text-slate-200 border border-white/10"
              }`}
            >
              <DeviceRotate size={15} /> {t.screenRotate90}
            </button>
            <button
              type="button"
              onClick={() => setFillCrop((f) => !f)}
              className={`min-h-[34px] px-2 rounded-lg text-xs flex items-center gap-1 ${
                fillCrop ? "bg-[#E11D48] text-white" : "bg-[#181818] text-slate-200 border border-white/10"
              }`}
            >
              <ArrowsOutSimple size={14} /> {fillCrop ? t.screenFitScreen : t.screenFillCrop}
            </button>
            <button
              type="button"
              aria-label={t.liveKeyboardLabel}
              onClick={() => setShowFsKeyboard((v) => !v)}
              className={`min-h-[34px] px-2 rounded-lg text-xs flex items-center gap-1 ${
                showFsKeyboard ? "bg-[#E11D48] text-white" : "bg-[#181818] text-slate-200 border border-white/10"
              }`}
            >
              <Keyboard size={15} />
            </button>
          </>
        )}
        <button
          type="button"
          onClick={toggleFullscreen}
          className="min-h-[34px] px-2.5 rounded-lg text-xs bg-[#181818] text-slate-200 border border-white/10 flex items-center gap-1"
        >
          {fullscreen ? <ArrowsIn size={15} /> : <ArrowsOut size={15} />}
          {fullscreen ? t.screenExitFullscreen : t.screenFullscreen}
        </button>
        {fullscreen && (
          <button
            type="button"
            aria-label={t.screenHideHud}
            onClick={() => setHudHidden(true)}
            className="min-h-[34px] px-2 rounded-lg text-xs bg-[#181818] text-slate-300"
          >
            <EyeSlash size={15} />
          </button>
        )}
      </div>
    </div>
  );

  const mouseActions = (
    <div className="grid grid-cols-5 gap-1.5">
      <button
        type="button"
        onClick={() => send("input:mouse_click", { button: "left" })}
        className="min-h-[40px] rounded-xl bg-[#0C0C0D] border border-white/10 text-xs"
      >
        {t.leftClick}
      </button>
      <button
        type="button"
        onClick={() => send("input:mouse_click", { button: "right" })}
        className="min-h-[40px] rounded-xl bg-[#0C0C0D] border border-white/10 text-xs"
      >
        {t.rightClick}
      </button>
      <button
        type="button"
        onClick={() => send("input:mouse_click", { button: "left", double: true })}
        className="min-h-[40px] rounded-xl bg-[#0C0C0D] border border-white/10 text-xs"
      >
        {t.screenDoubleClick}
      </button>
      <button
        type="button"
        onClick={() => send("input:scroll", { dy: 240 })}
        className="min-h-[40px] rounded-xl bg-[#181818] text-xs"
      >
        Scroll ↑
      </button>
      <button
        type="button"
        onClick={() => send("input:scroll", { dy: -240 })}
        className="min-h-[40px] rounded-xl bg-[#181818] text-xs"
      >
        Scroll ↓
      </button>
    </div>
  );

  return (
    <div
      ref={containerRef}
      className={
        fullscreen
          ? "fixed inset-0 z-50 bg-black flex flex-col justify-between p-1.5 safe-top safe-bottom gap-1.5"
          : "flex flex-col gap-3"
      }
    >
      {fullscreen && hudHidden ? (
        <div className="fixed top-3 right-3 z-50 flex items-center gap-1.5">
          <button
            type="button"
            onClick={toggleAudio}
            className={`min-h-[34px] px-2.5 rounded-full text-xs flex items-center gap-1 backdrop-blur-md ${
              audioOn ? "bg-[#E11D48]/90 text-white" : "bg-black/70 text-slate-200 border border-white/15"
            }`}
          >
            {audioOn ? <SpeakerHigh size={14} weight="fill" /> : <SpeakerSlash size={14} />}
          </button>
          <button
            type="button"
            onClick={() => setHudHidden(false)}
            className="min-h-[34px] px-3 rounded-full text-xs bg-black/70 text-slate-200 border border-white/15 backdrop-blur-md flex items-center gap-1"
          >
            <Eye size={14} /> {t.screenShowHud}
          </button>
        </div>
      ) : (
        toolbar
      )}

      {!hudHidden && monitors.length > 1 && (
        <div className="flex gap-2 overflow-x-auto shrink-0">
          {monitors.map((m) => (
            <button
              key={m.index}
              type="button"
              onClick={() => setMonitorIdx(m.index)}
              className={`min-h-[34px] px-3 rounded-lg text-xs shrink-0 ${
                monitorIdx === m.index ? "bg-[#E11D48] text-white" : "bg-[#181818] text-slate-300"
              }`}
            >
              {t.monitorLabel} {m.index + 1} ({m.width}×{m.height})
            </button>
          ))}
        </div>
      )}

      <div
        ref={stageRef}
        className={`rounded-2xl bg-black border border-white/10 flex items-center justify-center relative ${
          zoom2x ? "overflow-auto" : "overflow-hidden"
        } ${fullscreen ? "flex-1 min-h-0 rounded-none border-0" : "h-[44vh] min-h-[220px]"}`}
      >
        {frameUrl ? (
          <div
            onPointerDown={onSurfacePointerDown}
            onPointerMove={onSurfacePointerMove}
            onPointerUp={onSurfacePointerUp}
            onPointerCancel={onSurfacePointerUp}
            style={computeStageBoxStyle()}
            className={`relative inline-flex items-center justify-center ${
              zoom2x ? "touch-auto" : "touch-none"
            } select-none`}
          >
            <img
              ref={imgRef}
              src={frameUrl}
              alt={t.liveScreenTitle}
              draggable={false}
              onLoad={(e) => {
                const nw = e.currentTarget.naturalWidth;
                const nh = e.currentTarget.naturalHeight;
                if (nw > 0 && nh > 0) setImgAspect(nw / nh);
              }}
              onClick={(e) => {
                if (!zoom2x) return;
                const pt = mapNormAndAbs(e.clientX, e.clientY);
                send("input:mouse_click_at", { x: pt.x, y: pt.y, button: "left" });
                triggerRipple(pt.nx, pt.ny);
              }}
              style={zoom2x ? { width: "185vw", maxWidth: "none" } : undefined}
              className={
                zoom2x ? "h-auto cursor-crosshair select-none" : "w-full h-full object-fill select-none"
              }
            />
            {cursor.inside && (
              <svg
                aria-hidden="true"
                viewBox="0 0 24 24"
                style={{ left: `${cursor.x * 100}%`, top: `${cursor.y * 100}%` }}
                className="w-5 h-5 absolute pointer-events-none -translate-x-0.5 -translate-y-0.5 drop-shadow-[0_1px_2px_rgba(0,0,0,0.9)]"
              >
                <path
                  d="M4 2 L4 19 L8.5 14.5 L12 21 L14.5 19.7 L11 13.5 L17 13.5 Z"
                  fill="#ffffff"
                  stroke="#000000"
                  strokeWidth="1.5"
                />
              </svg>
            )}
            {ripple && (
              <span
                style={{ left: `${ripple.x * 100}%`, top: `${ripple.y * 100}%` }}
                className="w-6 h-6 -ml-3 -mt-3 rounded-full border-2 border-[#E11D48] bg-[#E11D48]/30 absolute pointer-events-none animate-ping"
              />
            )}
          </div>
        ) : (
          <div className="h-52 flex items-center justify-center text-xs text-slate-500">
            {t.screenConnecting}
          </div>
        )}
      </div>

      {!hudHidden && (
        <div className="flex flex-col gap-2 shrink-0">
          {mouseActions}
          {(!fullscreen || showFsKeyboard) && (
            <LiveKeyboardInput send={send} locale={locale} showQuickKeys={!fullscreen} />
          )}
        </div>
      )}
    </div>
  );
}
