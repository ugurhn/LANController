import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowsIn,
  ArrowsOut,
  ArrowsOutSimple,
  CursorClick,
  DeviceRotate,
  HandTap,
  Keyboard,
  Lock,
  LockOpen,
  MagnifyingGlassPlus,
  Prohibit,
  SlidersHorizontal,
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

type MouseMode = "touch" | "pad" | "off";

const PRESETS = [
  { key: "low", maxWidth: 854, quality: 55, fps: 30 },
  { key: "med", maxWidth: 1280, quality: 72, fps: 45 },
  { key: "high", maxWidth: 1920, quality: 82, fps: 60 },
] as const;

const SCREEN_PREFS_KEY = "lc_screen_prefs";

interface StreamPrefs {
  maxWidth: number;
  quality: number;
  fps: number;
}

function loadStreamPrefs(): StreamPrefs {
  try {
    const raw = localStorage.getItem(SCREEN_PREFS_KEY);
    if (raw) {
      const p = JSON.parse(raw) as Partial<StreamPrefs>;
      if (typeof p.quality === "number" && typeof p.fps === "number" && typeof p.maxWidth === "number") {
        return {
          maxWidth: p.maxWidth <= 0 ? 0 : Math.max(320, Math.min(3840, p.maxWidth)),
          quality: Math.max(25, Math.min(95, p.quality)),
          fps: Math.max(5, Math.min(60, p.fps)),
        };
      }
    }
  } catch {
    // ignore storage errors
  }
  return { maxWidth: 1920, quality: 82, fps: 60 };
}

function createSilentWavUrl(): string | null {
  try {
    const sampleRate = 8000;
    const samples = 4000; // 0.5s silence in 8-bit unsigned PCM (0x80)
    const buf = new ArrayBuffer(44 + samples);
    const v = new DataView(buf);
    const writeStr = (off: number, s: string) => {
      for (let i = 0; i < s.length; i++) v.setUint8(off + i, s.charCodeAt(i));
    };
    writeStr(0, "RIFF");
    v.setUint32(4, 36 + samples, true);
    writeStr(8, "WAVE");
    writeStr(12, "fmt ");
    v.setUint32(16, 16, true);
    v.setUint16(20, 1, true);
    v.setUint16(22, 1, true);
    v.setUint32(24, sampleRate, true);
    v.setUint32(28, sampleRate, true);
    v.setUint16(32, 1, true);
    v.setUint16(34, 8, true);
    writeStr(36, "data");
    v.setUint32(40, samples, true);
    new Uint8Array(buf, 44).fill(0x80);
    return URL.createObjectURL(new Blob([buf], { type: "audio/wav" }));
  } catch {
    return null;
  }
}

export function ScreenView({
  token,
  deviceId = "",
  deviceSecret = "",
  sensitivity = 2.0,
  send,
  locale,
}: {
  token: string;
  deviceId?: string;
  deviceSecret?: string;
  sensitivity?: number;
  send: (type: string, payload?: Record<string, unknown>) => void;
  locale?: Locale;
}) {
  const t = getDict(locale);
  const [frameUrl, setFrameUrl] = useState<string | null>(null);
  const [monitors, setMonitors] = useState<MonitorMeta[]>([]);
  const [cursor, setCursor] = useState<CursorMeta>({ x: 0.5, y: 0.5, inside: false });
  const [monitorIdx, setMonitorIdx] = useState(0);
  const [streamPrefs, setStreamPrefs] = useState<StreamPrefs>(() => loadStreamPrefs());
  const streamPrefsRef = useRef<StreamPrefs>(streamPrefs);
  const [showQualityPanel, setShowQualityPanel] = useState(false);
  const [liveFps, setLiveFps] = useState(0);
  const frameCountRef = useRef(0);
  const [zoom2x, setZoom2x] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [rotated90, setRotated90] = useState(false);
  const [fillCrop, setFillCrop] = useState(false);
  const [hudVisible, setHudVisible] = useState(true);
  const [locked, setLocked] = useState(false);
  const [showFsKeyboard, setShowFsKeyboard] = useState(false);
  const [audioOn, setAudioOn] = useState(false);
  const [mouseMode, setMouseMode] = useState<MouseMode>("touch");
  const [ripple, setRipple] = useState<{ x: number; y: number; id: number } | null>(null);

  const updateStreamPrefs = (patch: Partial<StreamPrefs>) => {
    setStreamPrefs((prev) => {
      const next = { ...prev, ...patch };
      streamPrefsRef.current = next;
      try {
        localStorage.setItem(SCREEN_PREFS_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  };

  const containerRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const currentMonRef = useRef<MonitorMeta>({ index: 0, left: 0, top: 0, width: 1920, height: 1080 });
  const prevUrlRef = useRef<string | null>(null);
  const wasNativeFsRef = useRef(false);
  const hudTimerRef = useRef<number | null>(null);
  const [stageSize, setStageSize] = useState<{ w: number; h: number }>({ w: 0, h: 0 });
  const [imgAspect, setImgAspect] = useState<number>(16 / 9);

  // Audio playback refs
  const audioCtxRef = useRef<AudioContext | null>(null);
  const silentAudioElRef = useRef<HTMLAudioElement | null>(null);
  const silentWavUrlRef = useRef<string | null>(null);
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

  const resetHudAutoHide = useCallback(() => {
    if (hudTimerRef.current !== null) {
      window.clearTimeout(hudTimerRef.current);
      hudTimerRef.current = null;
    }
    if (fullscreen && !locked && !showFsKeyboard && !showQualityPanel) {
      hudTimerRef.current = window.setTimeout(() => {
        setHudVisible(false);
      }, 3600);
    }
  }, [fullscreen, locked, showFsKeyboard, showQualityPanel]);

  useEffect(() => {
    if (fullscreen && hudVisible && !locked && !showFsKeyboard && !showQualityPanel) {
      resetHudAutoHide();
    }
    return () => {
      if (hudTimerRef.current !== null) {
        window.clearTimeout(hudTimerRef.current);
      }
    };
  }, [fullscreen, hudVisible, locked, showFsKeyboard, showQualityPanel, resetHudAutoHide]);

  // Rolling 1s FPS meter
  useEffect(() => {
    const id = window.setInterval(() => {
      setLiveFps(frameCountRef.current);
      frameCountRef.current = 0;
    }, 1000);
    return () => window.clearInterval(id);
  }, []);

  // Screen WebSocket
  useEffect(() => {
    if (!token) return;
    const init = streamPrefsRef.current;
    const proto = window.location.protocol === "https:" ? "wss" : "ws";
    const qs = new URLSearchParams({
      token,
      monitor: String(monitorIdx),
      max_width: String(init.maxWidth),
      quality: String(init.quality),
      fps: String(init.fps),
    });
    if (deviceId) qs.set("device_id", deviceId);
    if (deviceSecret) qs.set("device_secret", deviceSecret);
    const url = `${proto}://${window.location.host}/ws/screen?${qs.toString()}`;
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
      frameCountRef.current += 1;
      const nextUrl = URL.createObjectURL(ev.data as Blob);
      if (prevUrlRef.current) URL.revokeObjectURL(prevUrlRef.current);
      prevUrlRef.current = nextUrl;
      setFrameUrl(nextUrl);
      if (ws.readyState === WebSocket.OPEN) {
        const cur = streamPrefsRef.current;
        ws.send(JSON.stringify({ type: "next", maxWidth: cur.maxWidth, quality: cur.quality, fps: cur.fps }));
      }
    };

    return () => {
      ws.close();
      if (prevUrlRef.current) {
        URL.revokeObjectURL(prevUrlRef.current);
        prevUrlRef.current = null;
      }
    };
  }, [token, deviceId, deviceSecret, monitorIdx]);

  const stopAudioStream = useCallback(() => {
    if (audioWsRef.current) {
      try {
        audioWsRef.current.close();
      } catch {
        // ignore
      }
      audioWsRef.current = null;
    }
    if (silentAudioElRef.current) {
      try {
        silentAudioElRef.current.pause();
        silentAudioElRef.current.removeAttribute("src");
      } catch {
        // ignore
      }
      silentAudioElRef.current = null;
    }
    if (silentWavUrlRef.current) {
      try {
        URL.revokeObjectURL(silentWavUrlRef.current);
      } catch {
        // ignore
      }
      silentWavUrlRef.current = null;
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
    const qs = new URLSearchParams({ token });
    if (deviceId) qs.set("device_id", deviceId);
    if (deviceSecret) qs.set("device_secret", deviceSecret);
    const url = `${proto}://${window.location.host}/ws/audio?${qs.toString()}`;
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

      const bufBytes = ev.data as ArrayBuffer;
      const evenLen = bufBytes.byteLength - (bufBytes.byteLength % 2);
      if (evenLen <= 0) return;
      const pcm = new Int16Array(bufBytes, 0, evenLen / 2);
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
  }, [audioOn, token, deviceId, deviceSecret, stopAudioStream]);

  const toggleAudio = () => {
    resetHudAutoHide();
    if (!audioOn) {
      try {
        const nav = navigator as Navigator & { audioSession?: { type: string } };
        if (nav.audioSession) {
          nav.audioSession.type = "playback";
        }
      } catch {
        // ignore unsupported browser
      }
      try {
        const wavUrl = createSilentWavUrl();
        if (wavUrl) {
          silentWavUrlRef.current = wavUrl;
          const el = document.createElement("audio");
          el.src = wavUrl;
          el.loop = true;
          el.setAttribute("playsinline", "true");
          el.volume = 0.01;
          void el.play().catch(() => undefined);
          silentAudioElRef.current = el;
        }
      } catch {
        // ignore in JSDOM
      }

      const AudioCtor =
        window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (AudioCtor) {
        const ctx = new AudioCtor();
        // Synchronously play 1 silent frame inside tap gesture to unlock iOS Safari WebAudio
        try {
          const silentBuf = ctx.createBuffer(1, 1, ctx.sampleRate || 48000);
          const src = ctx.createBufferSource();
          src.buffer = silentBuf;
          src.connect(ctx.destination);
          src.start(0);
        } catch {
          // ignore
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
    setHudVisible(true);
    setLocked(false);
    if (!next) {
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
        setHudVisible(true);
        setLocked(false);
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
  }, [fullscreen, rotated90, fillCrop]);

  const cycleMouseMode = () => {
    resetHudAutoHide();
    setMouseMode((m) => (m === "touch" ? "pad" : m === "pad" ? "off" : "touch"));
  };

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
    if (locked || zoom2x) return;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore iOS capture quirks
    }
    activeTouches.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (activeTouches.current.size === 1) {
      gestureStart.current = { x: e.clientX, y: e.clientY, moved: false, time: Date.now(), longFired: false };
      if (mouseMode === "touch") {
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
    if (locked || zoom2x) return;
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
      if (mouseMode === "off") return;

      if (mouseMode === "pad") {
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
    } else if (activeTouches.current.size >= 2 && mouseMode !== "off") {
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
    if (locked || zoom2x) return;
    const countBefore = activeTouches.current.size;
    activeTouches.current.delete(e.pointerId);

    if (mouseMode === "off") {
      if (activeTouches.current.size === 0 && !gestureStart.current.moved && fullscreen) {
        setHudVisible((v) => !v);
      }
      return;
    }

    if (countBefore >= 2 && !gestureStart.current.moved && mouseMode === "pad") {
      send("input:mouse_click", { button: "right" });
      return;
    }
    if (activeTouches.current.size > 0 || gestureStart.current.longFired) return;

    if (!gestureStart.current.moved && Date.now() - gestureStart.current.time < 320) {
      const now = Date.now();
      const isDouble = now - lastTapRef.current < 260;
      lastTapRef.current = now;
      if (mouseMode === "pad") {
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
  const mouseLabel = mouseMode === "touch" ? t.mouseTouchBtn : mouseMode === "pad" ? t.mousePadBtn : t.mouseOffBtn;
  const MouseIcon = mouseMode === "pad" ? CursorClick : mouseMode === "touch" ? HandTap : Prohibit;

  const qualityPills = (
    <div className="flex items-center gap-1.5">
      {PRESETS.map((p, idx) => {
        const active = streamPrefs.maxWidth === p.maxWidth && streamPrefs.quality === p.quality;
        return (
          <button
            key={p.key}
            type="button"
            onClick={() => {
              resetHudAutoHide();
              updateStreamPrefs({ maxWidth: p.maxWidth, quality: p.quality, fps: p.fps });
            }}
            className={`min-h-[38px] px-2.5 rounded-xl text-xs whitespace-nowrap ${
              active ? "bg-[#E11D48] text-white font-medium" : "bg-[#181818] text-slate-300"
            }`}
          >
            {presetLabels[idx]}
          </button>
        );
      })}
      <button
        type="button"
        aria-label={t.qualitySettings}
        onClick={() => setShowQualityPanel((s) => !s)}
        className={`min-w-[38px] min-h-[38px] rounded-xl flex items-center justify-center ${
          showQualityPanel ? "bg-[#E11D48] text-white" : "bg-[#181818] text-slate-300"
        }`}
      >
        <SlidersHorizontal size={16} />
      </button>
    </div>
  );

  const customQualityPanel = showQualityPanel && (
    <div className="rounded-2xl bg-[#0C0C0D]/95 border border-white/10 p-3 flex flex-col gap-3">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-slate-300">{t.resolutionLabel}</span>
        <div className="flex items-center gap-1.5">
          {[
            { label: "480p", w: 854 },
            { label: "720p", w: 1280 },
            { label: "1080p", w: 1920 },
            { label: t.nativeRes, w: 0 },
          ].map((opt) => (
            <button
              key={opt.w}
              type="button"
              onClick={() => updateStreamPrefs({ maxWidth: opt.w })}
              className={`min-h-[34px] px-2.5 rounded-lg text-xs whitespace-nowrap ${
                streamPrefs.maxWidth === opt.w ? "bg-[#E11D48] text-white font-medium" : "bg-[#181818] text-slate-300"
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      <label className="flex flex-col gap-1.5">
        <div className="flex items-center justify-between text-xs">
          <span className="text-slate-300">{t.jpegQualityLabel}</span>
          <span className="text-[#E11D48] font-semibold tabular-mono">{streamPrefs.quality}%</span>
        </div>
        <input
          type="range"
          min={25}
          max={95}
          step={5}
          aria-label={t.jpegQualityLabel}
          value={streamPrefs.quality}
          onChange={(e) => updateStreamPrefs({ quality: Number(e.target.value) })}
          className="w-full accent-[#E11D48]"
        />
      </label>

      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-slate-300">{t.targetFpsLabel}</span>
        <div className="flex items-center gap-1.5">
          {[15, 30, 60].map((fpsVal) => (
            <button
              key={fpsVal}
              type="button"
              onClick={() => updateStreamPrefs({ fps: fpsVal })}
              className={`min-h-[34px] px-2.5 rounded-lg text-xs whitespace-nowrap ${
                streamPrefs.fps === fpsVal ? "bg-[#E11D48] text-white font-medium" : "bg-[#181818] text-slate-300"
              }`}
            >
              {fpsVal} FPS
            </button>
          ))}
        </div>
      </div>
    </div>
  );

  const mouseButtonsRow = mouseMode !== "off" && (
    <div className="grid grid-cols-5 gap-2">
      <button
        type="button"
        onClick={() => send("input:mouse_click", { button: "left" })}
        className="min-h-[44px] rounded-xl bg-[#0C0C0D]/90 border border-white/10 text-xs"
      >
        {t.leftClick}
      </button>
      <button
        type="button"
        onClick={() => send("input:mouse_click", { button: "right" })}
        className="min-h-[44px] rounded-xl bg-[#0C0C0D]/90 border border-white/10 text-xs"
      >
        {t.rightClick}
      </button>
      <button
        type="button"
        onClick={() => send("input:mouse_click", { button: "left", double: true })}
        className="min-h-[44px] rounded-xl bg-[#0C0C0D]/90 border border-white/10 text-xs"
      >
        {t.screenDoubleClick}
      </button>
      <button
        type="button"
        onClick={() => send("input:scroll", { dy: 240 })}
        className="min-h-[44px] rounded-xl bg-[#181818]/90 text-xs"
      >
        Scroll ↑
      </button>
      <button
        type="button"
        onClick={() => send("input:scroll", { dy: -240 })}
        className="min-h-[44px] rounded-xl bg-[#181818]/90 text-xs"
      >
        Scroll ↓
      </button>
    </div>
  );

  return (
    <div
      ref={containerRef}
      className={fullscreen ? "fixed inset-0 z-50 bg-black select-none" : "flex flex-col gap-3"}
    >
      {/* Video Stage */}
      <div
        ref={stageRef}
        onClick={() => {
          if (fullscreen && !locked && mouseMode !== "off" && !hudVisible) {
            setHudVisible(true);
          }
        }}
        className={
          fullscreen
            ? `absolute inset-0 bg-black flex items-center justify-center ${zoom2x ? "overflow-auto" : "overflow-hidden"}`
            : `rounded-2xl bg-black border border-white/10 flex items-center justify-center relative h-[44vh] min-h-[220px] ${
                zoom2x ? "overflow-auto" : "overflow-hidden"
              }`
        }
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
                if (!zoom2x || locked || mouseMode === "off") return;
                const pt = mapNormAndAbs(e.clientX, e.clientY);
                send("input:mouse_click_at", { x: pt.x, y: pt.y, button: "left" });
                triggerRipple(pt.nx, pt.ny);
              }}
              style={zoom2x ? { width: "185vw", maxWidth: "none" } : undefined}
              className={zoom2x ? "h-auto cursor-crosshair select-none" : "w-full h-full object-fill select-none"}
            />
            {mouseMode !== "off" && cursor.inside && (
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

      {/* Normal Mode Controls (cleanly grouped outside Fullscreen) */}
      {!fullscreen && (
        <>
          <div className="flex items-center justify-between gap-2 order-first">
            <div className="flex items-center gap-2 min-w-0">
              <span className="text-sm font-semibold text-slate-100 whitespace-nowrap">{t.liveScreenTitle}</span>
              {liveFps > 0 && (
                <span className="px-2 py-0.5 rounded-md bg-[#181818] text-[11px] font-medium text-emerald-400 tabular-mono whitespace-nowrap">
                  {liveFps} FPS
                </span>
              )}
              <button
                type="button"
                onClick={toggleAudio}
                className={`min-h-[40px] px-3 rounded-xl text-xs flex items-center gap-1.5 font-medium whitespace-nowrap ${
                  audioOn ? "bg-[#E11D48] text-white" : "bg-[#181818] text-slate-300 border border-white/10"
                }`}
              >
                {audioOn ? <SpeakerHigh size={15} weight="fill" /> : <SpeakerSlash size={15} />}
                {audioOn ? t.screenAudioOn : t.screenAudioOff}
              </button>
            </div>
            <button
              type="button"
              onClick={toggleFullscreen}
              className="min-h-[40px] px-3 rounded-xl text-xs bg-[#E11D48] text-white font-medium flex items-center gap-1.5 whitespace-nowrap"
            >
              <ArrowsOut size={15} /> {t.screenFullscreen}
            </button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={cycleMouseMode}
                className={`min-h-[38px] px-3 rounded-xl text-xs flex items-center gap-1.5 font-medium whitespace-nowrap ${
                  mouseMode === "off"
                    ? "bg-[#181818] text-slate-400 border border-white/10"
                    : "bg-[#181818] text-slate-100 border border-[#E11D48]/50"
                }`}
              >
                <MouseIcon size={15} /> {mouseLabel}
              </button>
              <button
                type="button"
                onClick={() => setZoom2x((z) => !z)}
                className={`min-h-[38px] px-2.5 rounded-xl text-xs flex items-center gap-1 ${
                  zoom2x ? "bg-[#E11D48] text-white" : "bg-[#181818] text-slate-300"
                }`}
              >
                <MagnifyingGlassPlus size={14} /> 2x
              </button>
            </div>
            {qualityPills}
          </div>

          {monitors.length > 1 && (
            <div className="flex gap-2 overflow-x-auto">
              {monitors.map((m) => (
                <button
                  key={m.index}
                  type="button"
                  onClick={() => setMonitorIdx(m.index)}
                  className={`min-h-[36px] px-3 rounded-xl text-xs shrink-0 ${
                    monitorIdx === m.index ? "bg-[#E11D48] text-white" : "bg-[#181818] text-slate-300"
                  }`}
                >
                  {t.monitorLabel} {m.index + 1} ({m.width}×{m.height})
                </button>
              ))}
            </div>
          )}

          {customQualityPanel}
          {mouseButtonsRow}
          <LiveKeyboardInput send={send} locale={locale} showQuickKeys />
        </>
      )}

      {/* Fullscreen Netflix-Style Overlay HUD */}
      {fullscreen && (
        <>
          {/* Left-edge Lock Pill (always accessible even when locked) */}
          {(hudVisible || locked) && (
            <button
              type="button"
              aria-label={locked ? t.unlockScreen : t.lockScreen}
              onClick={() => {
                setLocked((v) => {
                  const next = !v;
                  if (!next) {
                    setHudVisible(true);
                  }
                  return next;
                });
              }}
              className={`fixed left-3 top-1/2 -translate-y-1/2 z-50 min-w-[44px] min-h-[44px] rounded-full flex items-center justify-center backdrop-blur-md border transition-opacity ${
                locked
                  ? "bg-black/60 border-[#E11D48]/60 text-[#E11D48] opacity-55 hover:opacity-100"
                  : "bg-black/75 border-white/15 text-slate-200"
              }`}
            >
              {locked ? <Lock size={20} weight="fill" /> : <LockOpen size={20} />}
            </button>
          )}

          {/* Small subtle corner button to summon HUD if Mouse mode steals taps */}
          {!locked && !hudVisible && mouseMode !== "off" && (
            <button
              type="button"
              aria-label={t.screenShowHud}
              onClick={() => setHudVisible(true)}
              className="fixed top-3 right-3 z-50 min-h-[40px] px-3 rounded-full bg-black/55 border border-white/15 text-xs text-slate-200 backdrop-blur-md"
            >
              {t.screenShowHud}
            </button>
          )}

          {!locked && hudVisible && (
            <>
              <div className="fixed top-3 inset-x-3 z-50 flex flex-wrap items-center justify-between gap-2 bg-black/75 backdrop-blur-md border border-white/10 rounded-2xl p-2 safe-top">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={toggleFullscreen}
                    className="min-h-[40px] px-3 rounded-xl text-xs bg-[#181818] text-slate-100 flex items-center gap-1.5 whitespace-nowrap"
                  >
                    <ArrowsIn size={15} /> {t.screenExitFullscreen}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      resetHudAutoHide();
                      setRotated90((r) => !r);
                    }}
                    className={`min-h-[40px] px-3 rounded-xl text-xs flex items-center gap-1.5 whitespace-nowrap ${
                      rotated90 ? "bg-[#E11D48] text-white" : "bg-[#181818] text-slate-200"
                    }`}
                  >
                    <DeviceRotate size={15} /> {t.screenRotate90}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      resetHudAutoHide();
                      setFillCrop((f) => !f);
                    }}
                    className={`min-h-[40px] px-3 rounded-xl text-xs flex items-center gap-1.5 whitespace-nowrap ${
                      fillCrop ? "bg-[#E11D48] text-white" : "bg-[#181818] text-slate-200"
                    }`}
                  >
                    <ArrowsOutSimple size={15} /> {fillCrop ? t.screenFitScreen : t.screenFillCrop}
                  </button>
                </div>

                <button
                  type="button"
                  onClick={toggleAudio}
                  className={`min-h-[40px] px-3 rounded-xl text-xs flex items-center gap-1.5 font-medium whitespace-nowrap ${
                    audioOn ? "bg-[#E11D48] text-white" : "bg-[#181818] text-slate-200"
                  }`}
                >
                  {audioOn ? <SpeakerHigh size={15} weight="fill" /> : <SpeakerSlash size={15} />}
                  {audioOn ? t.screenAudioOn : t.screenAudioOff}
                </button>
              </div>

              <div className="fixed bottom-3 inset-x-3 z-50 flex flex-col gap-2 bg-black/75 backdrop-blur-md border border-white/10 rounded-2xl p-2 safe-bottom">
                {customQualityPanel}
                {showFsKeyboard && <LiveKeyboardInput send={send} locale={locale} showQuickKeys={false} />}
                {mouseButtonsRow}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={cycleMouseMode}
                      className={`min-h-[40px] px-3 rounded-xl text-xs flex items-center gap-1.5 font-medium whitespace-nowrap ${
                        mouseMode === "off"
                          ? "bg-[#181818] text-slate-400"
                          : "bg-[#181818] text-slate-100 border border-[#E11D48]/50"
                      }`}
                    >
                      <MouseIcon size={15} /> {mouseLabel}
                    </button>
                    <button
                      type="button"
                      aria-label={t.liveKeyboardLabel}
                      onClick={() => setShowFsKeyboard((k) => !k)}
                      className={`min-w-[40px] min-h-[40px] px-2.5 rounded-xl text-xs flex items-center justify-center ${
                        showFsKeyboard ? "bg-[#E11D48] text-white" : "bg-[#181818] text-slate-200"
                      }`}
                    >
                      <Keyboard size={16} />
                    </button>
                    {liveFps > 0 && (
                      <span className="text-[11px] text-emerald-400 font-medium tabular-mono px-1">
                        {liveFps} FPS
                      </span>
                    )}
                  </div>
                  {qualityPills}
                </div>
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}
