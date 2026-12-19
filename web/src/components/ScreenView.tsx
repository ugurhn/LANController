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
  Pause,
  Play,
  Prohibit,
  SlidersHorizontal,
  SpeakerHigh,
  SpeakerSlash,
} from "@phosphor-icons/react";
import { getDict, type Locale } from "../i18n";
import { useAudioBridge, type AudioBridgeController } from "../hooks/useAudioBridge";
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
type StreamCodec = "auto" | "h264" | "mjpeg";
type ActiveTransport = "mjpeg" | "webcodecs" | "mse";

const PRESETS = [
  { key: "low", maxWidth: 854, quality: 55, fps: 30, bitrateKbps: 2500 },
  { key: "med", maxWidth: 1280, quality: 72, fps: 60, bitrateKbps: 6000 },
  { key: "high", maxWidth: 1920, quality: 82, fps: 60, bitrateKbps: 10000 },
] as const;

const SCREEN_PREFS_KEY = "lc_screen_prefs";

interface StreamPrefs {
  maxWidth: number;
  quality: number;
  fps: number;
  codec: StreamCodec;
  bitrateKbps: number;
}

function loadStreamPrefs(): StreamPrefs {
  try {
    const raw = localStorage.getItem(SCREEN_PREFS_KEY);
    if (raw) {
      const p = JSON.parse(raw) as Partial<StreamPrefs>;
      if (typeof p.quality === "number" && typeof p.fps === "number" && typeof p.maxWidth === "number") {
        const codec: StreamCodec = p.codec === "h264" || p.codec === "mjpeg" ? p.codec : "auto";
        const bitrateKbps =
          typeof p.bitrateKbps === "number"
            ? Math.max(1500, Math.min(20000, p.bitrateKbps))
            : 6000;
        return {
          maxWidth: p.maxWidth <= 0 ? 0 : Math.max(320, Math.min(3840, p.maxWidth)),
          quality: Math.max(25, Math.min(95, p.quality)),
          fps: Math.max(5, Math.min(120, p.fps)),
          codec,
          bitrateKbps,
        };
      }
    }
  } catch {
    // ignore storage errors
  }
  return { maxWidth: 1280, quality: 72, fps: 60, codec: "auto", bitrateKbps: 6000 };
}

function pickVideoTransport(codec: StreamCodec, failedH264: boolean): ActiveTransport {
  if (codec === "mjpeg" || failedH264 || typeof window === "undefined") {
    return "mjpeg";
  }
  const win = window as unknown as {
    VideoDecoder?: unknown;
    ManagedMediaSource?: unknown;
    MediaSource?: unknown;
  };
  if (window.isSecureContext && typeof win.VideoDecoder === "function") {
    return "webcodecs";
  }
  if (typeof win.ManagedMediaSource === "function" || typeof win.MediaSource === "function") {
    return "mse";
  }
  return "mjpeg";
}

export function ScreenView({
  token,
  deviceId = "",
  deviceSecret = "",
  sensitivity = 2.0,
  audioBridge,
  send,
  locale,
}: {
  token: string;
  deviceId?: string;
  deviceSecret?: string;
  sensitivity?: number;
  audioBridge?: AudioBridgeController;
  send: (type: string, payload?: Record<string, unknown>) => void;
  locale?: Locale;
}) {
  const t = getDict(locale);
  const internalBridge = useAudioBridge({ token: audioBridge ? "" : token, deviceId, deviceSecret });
  const activeBridge = audioBridge ?? internalBridge;
  const { audioOn, toggleAudio: toggleBridgeAudio } = activeBridge;

  const [hasFrame, setHasFrame] = useState(false);
  const hasFrameRef = useRef(false);
  const [manualPaused, setManualPaused] = useState(false);
  const [docHidden, setDocHidden] = useState(() =>
    typeof document !== "undefined" ? document.visibilityState === "hidden" : false,
  );
  const isPaused = manualPaused || docHidden;
  const pausedRef = useRef(isPaused);
  pausedRef.current = isPaused;
  const prevPausedRef = useRef(isPaused);

  const [monitors, setMonitors] = useState<MonitorMeta[]>([]);
  const [cursor, setCursor] = useState<CursorMeta>({ x: 0.5, y: 0.5, inside: false });
  const [monitorIdx, setMonitorIdx] = useState(0);
  const [streamPrefs, setStreamPrefs] = useState<StreamPrefs>(() => loadStreamPrefs());
  const streamPrefsRef = useRef<StreamPrefs>(streamPrefs);
  const [h264Failed, setH264Failed] = useState(false);
  const [activeEncoder, setActiveEncoder] = useState("MJPEG");
  const activeTransport: ActiveTransport = pickVideoTransport(streamPrefs.codec, h264Failed);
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
  const [mouseMode, setMouseMode] = useState<MouseMode>("touch");
  const [ripple, setRipple] = useState<{ x: number; y: number; id: number } | null>(null);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const screenWsRef = useRef<WebSocket | null>(null);
  const drawSeqRef = useRef(0);
  const imgAspectRef = useRef(16 / 9);
  const currentMonRef = useRef<MonitorMeta>({ index: 0, left: 0, top: 0, width: 1920, height: 1080 });
  const wasNativeFsRef = useRef(false);
  const hudTimerRef = useRef<number | null>(null);
  const [stageSize, setStageSize] = useState<{ w: number; h: number }>({ w: 0, h: 0 });
  const [imgAspect, setImgAspect] = useState<number>(16 / 9);

  const updateStreamPrefs = (patch: Partial<StreamPrefs>) => {
    if (patch.codec && patch.codec !== "mjpeg") {
      setH264Failed(false);
    }
    setStreamPrefs((prev) => {
      const next = { ...prev, ...patch };
      streamPrefsRef.current = next;
      try {
        localStorage.setItem(SCREEN_PREFS_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      const ws = screenWsRef.current;
      if (ws && ws.readyState === WebSocket.OPEN && !pausedRef.current) {
        ws.send(
          JSON.stringify({
            type: "config",
            maxWidth: next.maxWidth,
            quality: next.quality,
            fps: next.fps,
            bitrateKbps: next.bitrateKbps,
          }),
        );
      }
      return next;
    });
  };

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

  // Track page visibility to automatically pause screen capture when tab/screen is hidden
  useEffect(() => {
    const onVis = () => setDocHidden(document.visibilityState === "hidden");
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, []);

  // Push pause / resume controls immediately on pause state transition
  useEffect(() => {
    if (prevPausedRef.current === isPaused) return;
    prevPausedRef.current = isPaused;
    const ws = screenWsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    const cur = streamPrefsRef.current;
    if (isPaused) {
      setLiveFps(0);
      ws.send(JSON.stringify({ type: "pause" }));
    } else {
      ws.send(
        JSON.stringify({
          type: "resume",
          maxWidth: cur.maxWidth,
          quality: cur.quality,
          fps: cur.fps,
          bitrateKbps: cur.bitrateKbps,
        }),
      );
    }
  }, [isPaused]);

  const drawFrameToCanvas = useCallback(
    (w: number, h: number, draw: (ctx: CanvasRenderingContext2D) => void) => {
      const canvas = canvasRef.current;
      if (canvas && w > 0 && h > 0) {
        if (canvas.width !== w || canvas.height !== h) {
          canvas.width = w;
          canvas.height = h;
        }
        const ctx = canvas.getContext("2d");
        if (ctx) draw(ctx);
      }
      const nextAspect = w / Math.max(1, h);
      if (Math.abs(nextAspect - imgAspectRef.current) > 0.005) {
        imgAspectRef.current = nextAspect;
        setImgAspect(nextAspect);
      }
      if (!hasFrameRef.current) {
        hasFrameRef.current = true;
        setHasFrame(true);
      }
    },
    [],
  );

  // Screen WebSocket: WebCodecs H.264 (HTTPS) -> MSE/ManagedMediaSource fMP4 (LAN HTTP) -> MJPEG fallback
  useEffect(() => {
    if (!token) return;
    const init = streamPrefsRef.current;
    const proto = window.location.protocol === "https:" ? "wss" : "ws";
    const mode = pickVideoTransport(streamPrefs.codec, h264Failed);
    let disposed = false;

    const triggerFallback = () => {
      if (!disposed && mode !== "mjpeg") {
        setH264Failed(true);
      }
    };

    if (mode === "mjpeg") {
      setActiveEncoder("MJPEG");
      const qs = new URLSearchParams({
        token,
        monitor: String(monitorIdx),
        max_width: String(init.maxWidth),
        quality: String(init.quality),
        fps: String(Math.min(60, init.fps)),
      });
      if (deviceId) qs.set("device_id", deviceId);
      if (deviceSecret) qs.set("device_secret", deviceSecret);
      const url = `${proto}://${window.location.host}/ws/screen?${qs.toString()}`;
      const ws = new WebSocket(url);
      ws.binaryType = "blob";
      screenWsRef.current = ws;

      ws.onopen = () => {
        if (pausedRef.current) {
          ws.send(JSON.stringify({ type: "pause" }));
        }
      };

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

        if (ws.readyState === WebSocket.OPEN && !pausedRef.current) {
          const cur = streamPrefsRef.current;
          ws.send(
            JSON.stringify({
              type: "next",
              maxWidth: cur.maxWidth,
              quality: cur.quality,
              fps: Math.min(60, cur.fps),
            }),
          );
        }

        frameCountRef.current += 1;
        const seq = ++drawSeqRef.current;
        const blob = ev.data as Blob;

        if (typeof createImageBitmap === "function") {
          void createImageBitmap(blob)
            .then((bitmap) => {
              if (seq !== drawSeqRef.current) {
                bitmap.close();
                return;
              }
              drawFrameToCanvas(bitmap.width, bitmap.height, (ctx) => ctx.drawImage(bitmap, 0, 0));
              bitmap.close();
            })
            .catch(() => undefined);
        } else if (typeof URL.createObjectURL === "function") {
          const objUrl = URL.createObjectURL(blob);
          const img = new Image();
          img.onload = () => {
            if (seq === drawSeqRef.current) {
              drawFrameToCanvas(img.naturalWidth, img.naturalHeight, (ctx) => ctx.drawImage(img, 0, 0));
            }
            URL.revokeObjectURL(objUrl);
          };
          img.onerror = () => URL.revokeObjectURL(objUrl);
          img.src = objUrl;
        }
      };

      return () => {
        disposed = true;
        drawSeqRef.current += 1;
        if (screenWsRef.current === ws) screenWsRef.current = null;
        ws.close();
      };
    }

    const qs = new URLSearchParams({
      token,
      monitor: String(monitorIdx),
      max_width: String(init.maxWidth),
      fps: String(init.fps),
      bitrate_kbps: String(init.bitrateKbps),
      format: mode === "webcodecs" ? "annexb" : "fmp4",
    });
    if (deviceId) qs.set("device_id", deviceId);
    if (deviceSecret) qs.set("device_secret", deviceSecret);
    const ws = new WebSocket(`${proto}://${window.location.host}/ws/video?${qs.toString()}`);
    ws.binaryType = "arraybuffer";
    screenWsRef.current = ws;

    let gotInit = false;
    let decoder: {
      configure: (cfg: Record<string, unknown>) => void;
      decode: (chunk: unknown) => void;
      close: () => void;
      state?: string;
    } | null = null;
    let mediaSource: MediaSource | null = null;
    let sourceBuffer: SourceBuffer | null = null;
    let msObjectUrl: string | null = null;
    let pendingBuffers: Uint8Array[] = [];
    let lastTrimAt = 0;
    let lastHardSeekAt = 0;

    const flushMse = () => {
      if (!sourceBuffer || sourceBuffer.updating || pendingBuffers.length === 0) return;
      const chunk = pendingBuffers.shift()!;
      try {
        sourceBuffer.appendBuffer(chunk as BufferSource);
      } catch {
        pendingBuffers = [];
        triggerFallback();
      }
    };

    const syncMseLatency = () => {
      const video = videoRef.current;
      if (!video || !sourceBuffer || sourceBuffer.buffered.length === 0) return;
      const bufEnd = sourceBuffer.buffered.end(sourceBuffer.buffered.length - 1);
      const bufStart = sourceBuffer.buffered.start(0);
      const latency = bufEnd - video.currentTime;
      const now = performance.now();

      // Only hard-seek on genuine multi-second stalls (and request an IDR keyframe);
      // otherwise use smooth playbackRate adjustment so Safari/VideoToolbox never stalls waiting for a GOP.
      if (latency > 2.0 && now - lastHardSeekAt > 1500) {
        lastHardSeekAt = now;
        try {
          video.currentTime = Math.max(bufStart, bufEnd - 0.12);
          video.playbackRate = 1.0;
        } catch {
          // ignore seek error during init
        }
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: "keyframe" }));
        }
      } else if (latency > 0.65) {
        if (video.playbackRate !== 1.15) video.playbackRate = 1.15;
      } else if (latency > 0.32) {
        if (video.playbackRate !== 1.06) video.playbackRate = 1.06;
      } else {
        if (video.playbackRate !== 1.0) video.playbackRate = 1.0;
      }

      if (video.paused && !pausedRef.current) {
        void video.play().catch(() => undefined);
      }
      // Keep at least 3.5s behind currentTime so the active GOP's IDR keyframe is never evicted
      if (!sourceBuffer.updating && now - lastTrimAt > 5000 && video.currentTime - bufStart > 5.0) {
        lastTrimAt = now;
        try {
          sourceBuffer.remove(bufStart, video.currentTime - 3.5);
        } catch {
          // ignore trim errors
        }
      }
    };

    ws.onopen = () => {
      if (pausedRef.current) {
        ws.send(JSON.stringify({ type: "pause" }));
      }
    };

    ws.onerror = () => {
      if (!gotInit) triggerFallback();
    };

    ws.onclose = () => {
      if (!gotInit && !disposed) triggerFallback();
    };

    ws.onmessage = (ev) => {
      if (typeof ev.data === "string") {
        const msg = JSON.parse(ev.data) as Record<string, unknown>;
        if (msg.type === "screen:meta") {
          setMonitors((msg.monitors as MonitorMeta[]) || []);
          if (msg.monitor) currentMonRef.current = msg.monitor as MonitorMeta;
          if (msg.cursor) setCursor(msg.cursor as CursorMeta);
          return;
        }
        if (msg.type === "video:error") {
          triggerFallback();
          return;
        }
        if (msg.type === "video:init") {
          gotInit = true;
          const encName = String(msg.encoder || "H.264");
          const codecStr = String(msg.codec || "avc1.42e01f");
          const mime = String(msg.mime || `video/mp4; codecs="${codecStr}"`);
          const vw = Number(msg.width || 1280);
          const vh = Number(msg.height || 720);
          setActiveEncoder(mode === "webcodecs" ? `${encName} · WC` : `${encName} · MSE`);
          const nextAspect = vw / Math.max(1, vh);
          imgAspectRef.current = nextAspect;
          setImgAspect(nextAspect);

          if (mode === "webcodecs") {
            const winAny = window as unknown as {
              VideoDecoder?: new (opts: {
                output: (frame: { displayWidth: number; displayHeight: number; close: () => void }) => void;
                error: () => void;
              }) => NonNullable<typeof decoder>;
            };
            if (!winAny.VideoDecoder) {
              triggerFallback();
              return;
            }
            if (decoder) {
              try {
                decoder.close();
              } catch {
                // ignore
              }
            }
            decoder = new winAny.VideoDecoder({
              output: (frame) => {
                frameCountRef.current += 1;
                drawFrameToCanvas(frame.displayWidth, frame.displayHeight, (ctx) => {
                  ctx.drawImage(frame as unknown as CanvasImageSource, 0, 0);
                });
                frame.close();
              },
              error: () => triggerFallback(),
            });
            decoder.configure({
              codec: codecStr,
              optimizeForLatency: true,
              hardwareAcceleration: "prefer-hardware",
            });
          } else {
            const winAny = window as unknown as {
              ManagedMediaSource?: typeof MediaSource;
              MediaSource?: typeof MediaSource;
            };
            const MseCtor = winAny.ManagedMediaSource ?? winAny.MediaSource;
            if (!MseCtor || (typeof MseCtor.isTypeSupported === "function" && !MseCtor.isTypeSupported(mime))) {
              triggerFallback();
              return;
            }
            const video = videoRef.current;
            if (!video) return;
            if (msObjectUrl) URL.revokeObjectURL(msObjectUrl);
            pendingBuffers = [];
            sourceBuffer = null;
            const ms = new MseCtor();
            mediaSource = ms;
            if (winAny.ManagedMediaSource && MseCtor === winAny.ManagedMediaSource) {
              video.disableRemotePlayback = true;
            }
            ms.addEventListener("sourceopen", () => {
              if (disposed || mediaSource !== ms) return;
              try {
                const sb = ms.addSourceBuffer(mime);
                sb.mode = "segments";
                sb.addEventListener("updateend", () => {
                  syncMseLatency();
                  flushMse();
                });
                sourceBuffer = sb;
                flushMse();
              } catch {
                triggerFallback();
              }
            });
            msObjectUrl = URL.createObjectURL(ms);
            video.src = msObjectUrl;
            void video.play().catch(() => undefined);
          }
          if (!hasFrameRef.current) {
            hasFrameRef.current = true;
            setHasFrame(true);
          }
        }
        return;
      }

      const buf = new Uint8Array(ev.data as ArrayBuffer);
      if (buf.byteLength === 0) return;

      if (mode === "webcodecs") {
        if (!decoder || decoder.state === "closed") return;
        const isKey = buf[0] === 1;
        const data = buf.subarray(1);
        const ChunkCtor = (window as unknown as {
          EncodedVideoChunk?: new (opts: {
            type: "key" | "delta";
            timestamp: number;
            data: Uint8Array;
          }) => unknown;
        }).EncodedVideoChunk;
        if (!ChunkCtor) {
          triggerFallback();
          return;
        }
        try {
          decoder.decode(
            new ChunkCtor({
              type: isKey ? "key" : "delta",
              timestamp: Math.round(performance.now() * 1000),
              data,
            }),
          );
        } catch {
          triggerFallback();
        }
      } else {
        frameCountRef.current += 1;
        if (pendingBuffers.length > 90) {
          // Drop stale queued fragments only on severe stalls and request a fresh IDR keyframe
          pendingBuffers = [];
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: "keyframe" }));
          }
        }
        pendingBuffers.push(buf);
        flushMse();
      }
    };

    return () => {
      disposed = true;
      drawSeqRef.current += 1;
      if (screenWsRef.current === ws) screenWsRef.current = null;
      ws.close();
      if (decoder) {
        try {
          decoder.close();
        } catch {
          // ignore
        }
      }
      if (msObjectUrl) {
        URL.revokeObjectURL(msObjectUrl);
      }
      const video = videoRef.current;
      if (video && mode === "mse") {
        video.removeAttribute("src");
        video.load();
      }
    };
  }, [token, deviceId, deviceSecret, monitorIdx, streamPrefs.codec, h264Failed, drawFrameToCanvas]);

  const toggleAudio = () => {
    resetHudAutoHide();
    toggleBridgeAudio();
  };

  const toggleManualPause = () => {
    resetHudAutoHide();
    setManualPaused((p) => !p);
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
    const surface = canvasRef.current;
    const mon = currentMonRef.current;
    if (!surface) return { nx: 0.5, ny: 0.5, x: mon.left, y: mon.top };
    const r = surface.getBoundingClientRect();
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
              updateStreamPrefs({
                maxWidth: p.maxWidth,
                quality: p.quality,
                fps: p.fps,
                bitrateKbps: p.bitrateKbps,
              });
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

      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-slate-300">Codec ({activeEncoder})</span>
        <div className="flex items-center gap-1.5">
          {(["auto", "h264", "mjpeg"] as const).map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => updateStreamPrefs({ codec: c })}
              className={`min-h-[34px] px-2.5 rounded-lg text-xs uppercase whitespace-nowrap ${
                streamPrefs.codec === c ? "bg-[#E11D48] text-white font-medium" : "bg-[#181818] text-slate-300"
              }`}
            >
              {c}
            </button>
          ))}
        </div>
      </div>

      {activeTransport !== "mjpeg" ? (
        <label className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between text-xs">
            <span className="text-slate-300">H.264 Bitrate</span>
            <span className="text-[#E11D48] font-semibold tabular-mono">
              {(streamPrefs.bitrateKbps / 1000).toFixed(1)} Mbps
            </span>
          </div>
          <input
            type="range"
            min={1500}
            max={20000}
            step={500}
            aria-label="H.264 Bitrate"
            value={streamPrefs.bitrateKbps}
            onChange={(e) => updateStreamPrefs({ bitrateKbps: Number(e.target.value) })}
            className="w-full accent-[#E11D48]"
          />
        </label>
      ) : (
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
      )}

      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-slate-300">{t.targetFpsLabel}</span>
        <div className="flex items-center gap-1.5">
          {(activeTransport === "mjpeg" ? [15, 30, 60] : [30, 60, 120]).map((fpsVal) => (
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
        <div
          onPointerDown={onSurfacePointerDown}
          onPointerMove={onSurfacePointerMove}
          onPointerUp={onSurfacePointerUp}
          onPointerCancel={onSurfacePointerUp}
          style={computeStageBoxStyle()}
          className={`relative inline-flex items-center justify-center ${
            zoom2x ? "touch-auto" : "touch-none"
          } select-none ${hasFrame ? "" : "opacity-0"}`}
        >
          <video
            ref={videoRef}
            muted
            playsInline
            autoPlay
            aria-label={t.liveScreenTitle}
            onClick={(e) => {
              if (!zoom2x || locked || mouseMode === "off") return;
              const pt = mapNormAndAbs(e.clientX, e.clientY);
              send("input:mouse_click_at", { x: pt.x, y: pt.y, button: "left" });
              triggerRipple(pt.nx, pt.ny);
            }}
            style={zoom2x ? { width: "185vw", maxWidth: "none" } : undefined}
            className={`${activeTransport === "mse" ? "block" : "hidden"} ${
              zoom2x ? "h-auto cursor-crosshair select-none" : "w-full h-full select-none"
            }`}
          />
          <canvas
            ref={canvasRef}
            aria-label={t.liveScreenTitle}
            onClick={(e) => {
              if (!zoom2x || locked || mouseMode === "off") return;
              const pt = mapNormAndAbs(e.clientX, e.clientY);
              send("input:mouse_click_at", { x: pt.x, y: pt.y, button: "left" });
              triggerRipple(pt.nx, pt.ny);
            }}
            style={zoom2x ? { width: "185vw", maxWidth: "none" } : undefined}
            className={`${activeTransport === "mse" ? "hidden" : "block"} ${
              zoom2x ? "h-auto cursor-crosshair select-none" : "w-full h-full select-none"
            }`}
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
        {isPaused ? (
          <div className="absolute inset-0 bg-black/75 backdrop-blur-sm flex flex-col items-center justify-center gap-2 text-center px-6">
            <span className="text-xs font-medium text-slate-200">{t.screenPausedOverlay}</span>
          </div>
        ) : !hasFrame ? (
          <div className="absolute inset-0 flex items-center justify-center text-xs text-slate-500">
            {t.screenConnecting}
          </div>
        ) : null}
      </div>

      {/* Normal Mode Controls (cleanly grouped outside Fullscreen) */}
      {!fullscreen && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2 order-first">
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              <span className="text-sm font-semibold text-slate-100 whitespace-nowrap">{t.liveScreenTitle}</span>
              {liveFps > 0 && !isPaused && (
                <span className="px-2 py-0.5 rounded-md bg-[#181818] text-[11px] font-medium text-emerald-400 tabular-mono whitespace-nowrap">
                  {liveFps} FPS
                </span>
              )}
              <button
                type="button"
                aria-label={manualPaused ? t.screenResumeBtn : t.screenPauseBtn}
                onClick={toggleManualPause}
                className={`min-h-[40px] px-2.5 rounded-xl text-xs flex items-center gap-1 font-medium whitespace-nowrap ${
                  manualPaused ? "bg-amber-600 text-white" : "bg-[#181818] text-slate-300 border border-white/10"
                }`}
              >
                {manualPaused ? <Play size={14} weight="fill" /> : <Pause size={14} />}
                <span>{manualPaused ? t.screenResumeBtn : t.screenPauseBtn}</span>
              </button>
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

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    aria-label={manualPaused ? t.screenResumeBtn : t.screenPauseBtn}
                    onClick={toggleManualPause}
                    className={`min-h-[40px] px-2.5 rounded-xl text-xs flex items-center gap-1 font-medium whitespace-nowrap ${
                      manualPaused ? "bg-amber-600 text-white" : "bg-[#181818] text-slate-200"
                    }`}
                  >
                    {manualPaused ? <Play size={14} weight="fill" /> : <Pause size={14} />}
                  </button>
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
