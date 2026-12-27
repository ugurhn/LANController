import { type CSSProperties, useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowClockwise,
  ArrowCounterClockwise,
  ArrowsOut,
  ArrowsOutSimple,
  CaretLeft,
  CursorClick,
  DeviceRotate,
  GearSix,
  HandGrabbing,
  HandTap,
  Keyboard,
  Lock,
  LockOpen,
  MagnifyingGlassPlus,
  Pause,
  PictureInPicture,
  Play,
  Prohibit,
  SpeakerHigh,
  SpeakerSlash,
  X,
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
const MOUSE_MODE_KEY = "lc_screen_mouse_mode";

function loadMouseMode(): MouseMode {
  try {
    const raw = localStorage.getItem(MOUSE_MODE_KEY);
    if (raw === "off" || raw === "touch" || raw === "pad") {
      return raw;
    }
  } catch {
    // ignore storage errors
  }
  return "pad";
}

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
  mediaPaused = true,
  masterVolume = 1,
  masterMuted = false,
  audioBridge,
  send,
  locale,
}: {
  token: string;
  deviceId?: string;
  deviceSecret?: string;
  sensitivity?: number;
  mediaPaused?: boolean;
  masterVolume?: number;
  masterMuted?: boolean;
  audioBridge?: AudioBridgeController;
  send: (type: string, payload?: Record<string, unknown>) => void;
  locale?: Locale;
}) {
  const t = getDict(locale);
  const internalBridge = useAudioBridge({ token: audioBridge ? "" : token, deviceId, deviceSecret });
  const activeBridge = audioBridge ?? internalBridge;
  const { audioOn, toggleAudio: toggleBridgeAudio } = activeBridge;

  useEffect(() => {
    send("audio:refresh");
  }, [send]);

  const volPct = Math.max(0, Math.min(100, masterVolume * 100));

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
  const [mouseMode, setMouseMode] = useState<MouseMode>(() => loadMouseMode());
  const prevMouseModeRef = useRef<MouseMode>(mouseMode);
  const [optimisticPaused, setOptimisticPaused] = useState<boolean | null>(null);
  useEffect(() => {
    setOptimisticPaused(null);
  }, [mediaPaused]);
  const effectiveMediaPaused = optimisticPaused ?? mediaPaused;
  const [pipSupported, setPipSupported] = useState(false);
  const [ripple, setRipple] = useState<{ x: number; y: number; id: number } | null>(null);
  const [seekFeedback, setSeekFeedback] = useState<{ side: "left" | "right"; total: number; id: number } | null>(null);
  const seekAccumRef = useRef<{ side: "left" | "right"; total: number; timer: number | null }>({
    side: "right",
    total: 0,
    timer: null,
  });
  const singleTapTimerRef = useRef<number | null>(null);
  const cinemaTapRef = useRef<{ time: number; side: "left" | "center" | "right" }>({ time: 0, side: "center" });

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
  const lastScrollCentroidRef = useRef<{ x: number; y: number } | null>(null);
  const hadMultiTouchRef = useRef(false);
  const padRemainder = useRef({ x: 0, y: 0 });
  const lastAbsMoveAt = useRef(0);
  const [dragLock, setDragLock] = useState(false);
  const dragLockRef = useRef(false);
  const tapDragActiveRef = useRef(false);

  const releaseScreenDrag = useCallback(() => {
    if (tapDragActiveRef.current) {
      tapDragActiveRef.current = false;
      send("input:mouse_up", { button: "left" });
    }
    if (dragLockRef.current) {
      dragLockRef.current = false;
      setDragLock(false);
      send("input:mouse_up", { button: "left" });
    }
  }, [send]);

  const toggleScreenDragLock = useCallback(() => {
    if (tapDragActiveRef.current) {
      tapDragActiveRef.current = false;
    }
    const next = !dragLockRef.current;
    dragLockRef.current = next;
    setDragLock(next);
    send(next ? "input:mouse_down" : "input:mouse_up", { button: "left" });
  }, [send]);

  useEffect(() => {
    if (mouseMode === "off" || locked) {
      releaseScreenDrag();
    }
  }, [mouseMode, locked, releaseScreenDrag]);

  useEffect(() => {
    const onHidden = () => {
      if (document.visibilityState === "hidden") releaseScreenDrag();
    };
    const onPageHide = () => releaseScreenDrag();
    document.addEventListener("visibilitychange", onHidden);
    window.addEventListener("pagehide", onPageHide);
    return () => {
      document.removeEventListener("visibilitychange", onHidden);
      window.removeEventListener("pagehide", onPageHide);
      releaseScreenDrag();
    };
  }, [releaseScreenDrag]);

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

  // Rolling 1s FPS meter (uses true decoded frames via requestVideoFrameCallback on MSE when available)
  useEffect(() => {
    const id = window.setInterval(() => {
      setLiveFps(frameCountRef.current);
      frameCountRef.current = 0;
    }, 1000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    const video = videoRef.current as (HTMLVideoElement & {
      requestVideoFrameCallback?: (cb: () => void) => number;
      cancelVideoFrameCallback?: (handle: number) => void;
    }) | null;
    if (!video || activeTransport !== "mse" || typeof video.requestVideoFrameCallback !== "function") {
      return;
    }
    let handle = 0;
    let cancelled = false;
    const onFrame = () => {
      if (cancelled) return;
      frameCountRef.current += 1;
      handle = video.requestVideoFrameCallback!(onFrame);
    };
    handle = video.requestVideoFrameCallback(onFrame);
    return () => {
      cancelled = true;
      if (handle && typeof video.cancelVideoFrameCallback === "function") {
        video.cancelVideoFrameCallback(handle);
      }
    };
  }, [activeTransport]);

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
        const video = videoRef.current as (HTMLVideoElement & { requestVideoFrameCallback?: unknown }) | null;
        if (!video || typeof video.requestVideoFrameCallback !== "function") {
          frameCountRef.current += 1;
        }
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

  useEffect(() => {
    const video = videoRef.current as (HTMLVideoElement & {
      webkitSupportsPresentationMode?: (mode: string) => boolean;
      disablePictureInPicture?: boolean;
    }) | null;
    if (!video || activeTransport !== "mse") {
      setPipSupported(false);
      return;
    }
    const webkitOk = typeof video.webkitSupportsPresentationMode === "function"
      && video.webkitSupportsPresentationMode("picture-in-picture");
    const stdOk = typeof document !== "undefined"
      && Boolean((document as Document & { pictureInPictureEnabled?: boolean }).pictureInPictureEnabled)
      && typeof video.requestPictureInPicture === "function";
    setPipSupported(Boolean(webkitOk || stdOk));
  }, [activeTransport, hasFrame]);

  const togglePip = () => {
    resetHudAutoHide();
    const video = videoRef.current as (HTMLVideoElement & {
      webkitSupportsPresentationMode?: (mode: string) => boolean;
      webkitPresentationMode?: string;
      webkitSetPresentationMode?: (mode: string) => void;
    }) | null;
    if (!video) return;
    try {
      if (typeof video.webkitSetPresentationMode === "function" && video.webkitSupportsPresentationMode?.("picture-in-picture")) {
        const nextMode = video.webkitPresentationMode === "picture-in-picture" ? "inline" : "picture-in-picture";
        video.webkitSetPresentationMode(nextMode);
        return;
      }
      if (document.pictureInPictureElement === video) {
        void document.exitPictureInPicture().catch(() => undefined);
      } else if (typeof video.requestPictureInPicture === "function") {
        void video.requestPictureInPicture().catch(() => undefined);
      }
    } catch {
      // ignore browser PiP rejection
    }
  };

  const applyMouseMode = (next: MouseMode, persist = true) => {
    setMouseMode(next);
    if (persist) {
      try {
        localStorage.setItem(MOUSE_MODE_KEY, next);
      } catch {
        // ignore storage errors
      }
    }
  };

  const toggleFullscreen = () => {
    const next = !fullscreen;
    setFullscreen(next);
    setHudVisible(true);
    setLocked(false);
    setShowQualityPanel(false);
    if (next) {
      // Remember user's mouse mode, temporarily switch to Cinema viewing (double-tap ±10s)
      prevMouseModeRef.current = mouseMode;
      applyMouseMode("off", false);
    } else {
      applyMouseMode(prevMouseModeRef.current, false);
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
    const next: MouseMode = mouseMode === "pad" ? "touch" : mouseMode === "touch" ? "off" : "pad";
    applyMouseMode(next, true);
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

  const computeCentroid = () => {
    let sx = 0;
    let sy = 0;
    for (const pt of activeTouches.current.values()) {
      sx += pt.x;
      sy += pt.y;
    }
    const n = Math.max(1, activeTouches.current.size);
    return { x: sx / n, y: sy / n };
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
      const now = Date.now();
      gestureStart.current = { x: e.clientX, y: e.clientY, moved: false, time: now, longFired: false };
      hadMultiTouchRef.current = false;
      lastScrollCentroidRef.current = null;
      scrollRemainder.current = 0;

      if (mouseMode === "pad" && !dragLockRef.current && now - lastTapRef.current < 280) {
        lastTapRef.current = 0;
        tapDragActiveRef.current = true;
        send("input:mouse_down", { button: "left" });
        return;
      }
      if (mouseMode === "touch" && !dragLockRef.current) {
        clearLongPress();
        longPressTimerRef.current = window.setTimeout(() => {
          gestureStart.current.longFired = true;
          const pt = mapNormAndAbs(e.clientX, e.clientY);
          send("input:mouse_click_at", { x: pt.x, y: pt.y, button: "right" });
          triggerRipple(pt.nx, pt.ny);
        }, 430);
      }
    } else {
      hadMultiTouchRef.current = true;
      lastScrollCentroidRef.current = computeCentroid();
      scrollRemainder.current = 0;
      if (tapDragActiveRef.current) {
        tapDragActiveRef.current = false;
        send("input:mouse_up", { button: "left" });
      }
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

    if (activeTouches.current.size >= 2 && mouseMode !== "off") {
      gestureStart.current.moved = true;
      const cur = computeCentroid();
      if (lastScrollCentroidRef.current) {
        const cDx = cur.x - lastScrollCentroidRef.current.x;
        const cDy = cur.y - lastScrollCentroidRef.current.y;
        const scrollDelta = rotated90 ? -cDx : cDy;
        scrollRemainder.current += scrollDelta * 6;
        const sendScroll = Math.trunc(scrollRemainder.current);
        if (Math.abs(sendScroll) >= 30) {
          scrollRemainder.current -= sendScroll;
          send("input:scroll", { dy: sendScroll });
        }
      }
      lastScrollCentroidRef.current = cur;
      return;
    }

    if (activeTouches.current.size === 1) {
      if (hadMultiTouchRef.current) return;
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
    }
  };

  const triggerCinemaSeek = useCallback(
    (delta: number) => {
      resetHudAutoHide();
      const side: "left" | "right" = delta < 0 ? "left" : "right";
      send("media:command", { action: "seekDelta", value: delta });
      const acc = seekAccumRef.current;
      if (acc.timer !== null) window.clearTimeout(acc.timer);
      const nextTotal = acc.side === side ? acc.total + Math.abs(delta) : Math.abs(delta);
      acc.side = side;
      acc.total = nextTotal;
      const id = Date.now();
      setSeekFeedback({ side, total: nextTotal, id });
      acc.timer = window.setTimeout(() => {
        acc.total = 0;
        acc.timer = null;
        setSeekFeedback((cur) => (cur?.id === id ? null : cur));
      }, 680);
    },
    [resetHudAutoHide, send],
  );

  const onSurfacePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    clearLongPress();
    if (locked || zoom2x) return;
    const countBefore = activeTouches.current.size;
    activeTouches.current.delete(e.pointerId);

    if (mouseMode === "off") {
      if (activeTouches.current.size === 0 && !gestureStart.current.moved) {
        if (!fullscreen) return;
        const rect = (stageRef.current ?? e.currentTarget).getBoundingClientRect();
        const vx = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
        const vy = Math.max(0, Math.min(1, (e.clientY - rect.top) / Math.max(1, rect.height)));
        const horiz = rotated90 ? vy : vx;
        const side: "left" | "center" | "right" =
          horiz < 0.36 ? "left" : horiz > 0.64 ? "right" : "center";
        const now = Date.now();
        const prevTap = cinemaTapRef.current;
        if (side !== "center" && prevTap.side === side && now - prevTap.time < 280) {
          if (singleTapTimerRef.current !== null) {
            window.clearTimeout(singleTapTimerRef.current);
            singleTapTimerRef.current = null;
          }
          cinemaTapRef.current = { time: now, side };
          triggerCinemaSeek(side === "left" ? -10 : 10);
          return;
        }
        cinemaTapRef.current = { time: now, side };
        if (singleTapTimerRef.current !== null) {
          window.clearTimeout(singleTapTimerRef.current);
        }
        singleTapTimerRef.current = window.setTimeout(() => {
          singleTapTimerRef.current = null;
          setHudVisible((v) => !v);
        }, side === "center" ? 0 : 250);
      }
      return;
    }

    if (countBefore >= 2 && !gestureStart.current.moved && mouseMode === "pad") {
      send("input:mouse_click", { button: "right" });
      return;
    }
    if (activeTouches.current.size > 0) {
      lastScrollCentroidRef.current = computeCentroid();
      return;
    }

    lastScrollCentroidRef.current = null;
    scrollRemainder.current = 0;

    if (tapDragActiveRef.current) {
      tapDragActiveRef.current = false;
      lastTapRef.current = 0;
      send("input:mouse_up", { button: "left" });
      hadMultiTouchRef.current = false;
      return;
    }

    const wasMulti = hadMultiTouchRef.current;
    hadMultiTouchRef.current = false;
    if (wasMulti || gestureStart.current.longFired || dragLockRef.current) return;

    if (!gestureStart.current.moved && Date.now() - gestureStart.current.time < 320) {
      const now = Date.now();
      const isDouble = now - lastTapRef.current < 260;
      lastTapRef.current = now;
      if (mouseMode === "pad") {
        send("input:mouse_click", { button: "left" });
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

  const resBadge =
    streamPrefs.maxWidth === 0 ? t.nativeRes : streamPrefs.maxWidth >= 1920 ? "1080p" : streamPrefs.maxWidth >= 1280 ? "720p" : "480p";

  const unifiedSettingsSheet = showQualityPanel && (
    <div
      className={
        fullscreen
          ? "fixed inset-x-0 bottom-0 z-[60] bg-[#0C0C0D]/95 backdrop-blur-xl border-t border-white/10 rounded-t-3xl p-4 pb-6 safe-bottom flex flex-col gap-4 max-h-[78vh] overflow-y-auto"
          : "rounded-2xl bg-[#0C0C0D] border border-white/10 p-4 flex flex-col gap-4"
      }
    >
      <div className="flex items-center justify-between">
        <span className="text-sm font-semibold text-slate-100">{t.qualitySettings}</span>
        <button
          type="button"
          aria-label={t.close}
          onClick={() => setShowQualityPanel(false)}
          className="min-w-[36px] min-h-[36px] rounded-full bg-white/10 text-slate-200 flex items-center justify-center cursor-pointer"
        >
          <X size={16} />
        </button>
      </div>

      {/* Presets & Stream */}
      <div className="flex flex-col gap-2.5">
        <span className="text-[11px] font-medium uppercase tracking-wider text-slate-400">
          {t.cinemaStreamSection}
        </span>
        <div className="grid grid-cols-3 gap-2">
          {PRESETS.map((p, idx) => {
            const active = streamPrefs.maxWidth === p.maxWidth && streamPrefs.fps === p.fps;
            return (
              <button
                key={p.key}
                type="button"
                onClick={() =>
                  updateStreamPrefs({
                    maxWidth: p.maxWidth,
                    quality: p.quality,
                    fps: p.fps,
                    bitrateKbps: p.bitrateKbps,
                  })
                }
                className={`min-h-[42px] rounded-xl text-xs font-medium cursor-pointer ${
                  active ? "bg-[#E11D48] text-white" : "bg-[#181818] text-slate-200"
                }`}
              >
                {presetLabels[idx]}
              </button>
            );
          })}
        </div>

        <div className="flex items-center justify-between gap-2">
          <span className="text-xs text-slate-300">{t.resolutionLabel}</span>
          <div className="flex items-center gap-1">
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
                className={`min-h-[34px] px-2.5 rounded-lg text-xs cursor-pointer ${
                  streamPrefs.maxWidth === opt.w ? "bg-[#E11D48] text-white font-medium" : "bg-[#181818] text-slate-300"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center justify-between gap-2">
          <span className="text-xs text-slate-300 truncate">{t.cinemaCodecLabel} · {activeEncoder}</span>
          <div className="flex items-center gap-1 shrink-0">
            {(["auto", "h264", "mjpeg"] as const).map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => updateStreamPrefs({ codec: c })}
                className={`min-h-[34px] px-2.5 rounded-lg text-xs uppercase cursor-pointer ${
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
              <span className="text-slate-300">{t.cinemaBitrateLabel}</span>
              <span className="text-slate-100 font-semibold tabular-mono">
                {(streamPrefs.bitrateKbps / 1000).toFixed(1)} Mbps
              </span>
            </div>
            <input
              type="range"
              min={1500}
              max={20000}
              step={500}
              aria-label={t.cinemaBitrateLabel}
              value={streamPrefs.bitrateKbps}
              onChange={(e) => updateStreamPrefs({ bitrateKbps: Number(e.target.value) })}
              className="w-full accent-[#E11D48] cursor-pointer"
            />
          </label>
        ) : (
          <label className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between text-xs">
              <span className="text-slate-300">{t.jpegQualityLabel}</span>
              <span className="text-slate-100 font-semibold tabular-mono">{streamPrefs.quality}%</span>
            </div>
            <input
              type="range"
              min={25}
              max={95}
              step={5}
              aria-label={t.jpegQualityLabel}
              value={streamPrefs.quality}
              onChange={(e) => updateStreamPrefs({ quality: Number(e.target.value) })}
              className="w-full accent-[#E11D48] cursor-pointer"
            />
          </label>
        )}

        <div className="flex items-center justify-between gap-2">
          <span className="text-xs text-slate-300">{t.targetFpsLabel}</span>
          <div className="flex items-center gap-1">
            {(activeTransport === "mjpeg" ? [15, 30, 60] : [30, 60, 120]).map((fpsVal) => (
              <button
                key={fpsVal}
                type="button"
                onClick={() => updateStreamPrefs({ fps: fpsVal })}
                className={`min-h-[34px] px-2.5 rounded-lg text-xs tabular-mono cursor-pointer ${
                  streamPrefs.fps === fpsVal ? "bg-[#E11D48] text-white font-medium" : "bg-[#181818] text-slate-300"
                }`}
              >
                {fpsVal} FPS
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Display */}
      <div className="flex flex-col gap-2 pt-2 border-t border-white/10">
        <span className="text-[11px] font-medium uppercase tracking-wider text-slate-400">
          {t.cinemaDisplaySection}
        </span>
        <div className="grid grid-cols-3 gap-2">
          <button
            type="button"
            onClick={toggleManualPause}
            className={`min-h-[40px] rounded-xl text-xs font-medium flex items-center justify-center gap-1.5 cursor-pointer ${
              manualPaused ? "bg-amber-600 text-white" : "bg-[#181818] text-slate-200"
            }`}
          >
            {manualPaused ? <Play size={14} weight="fill" /> : <Pause size={14} />}
            {manualPaused ? t.screenResumeBtn : t.screenPauseBtn}
          </button>
          <button
            type="button"
            onClick={() => setZoom2x((z) => !z)}
            className={`min-h-[40px] rounded-xl text-xs font-medium flex items-center justify-center gap-1.5 cursor-pointer ${
              zoom2x ? "bg-[#E11D48] text-white" : "bg-[#181818] text-slate-200"
            }`}
          >
            <MagnifyingGlassPlus size={14} /> 2x
          </button>
          <button
            type="button"
            onClick={() => setFillCrop((f) => !f)}
            className={`min-h-[40px] rounded-xl text-xs font-medium flex items-center justify-center gap-1.5 cursor-pointer ${
              fillCrop ? "bg-[#E11D48] text-white" : "bg-[#181818] text-slate-200"
            }`}
          >
            <ArrowsOutSimple size={14} /> {fillCrop ? t.screenFitScreen : t.screenFillCrop}
          </button>
        </div>

        {monitors.length > 1 && (
          <div className="flex gap-2 overflow-x-auto pt-1">
            {monitors.map((m) => (
              <button
                key={m.index}
                type="button"
                onClick={() => setMonitorIdx(m.index)}
                className={`min-h-[36px] px-3 rounded-xl text-xs shrink-0 cursor-pointer ${
                  monitorIdx === m.index ? "bg-[#E11D48] text-white" : "bg-[#181818] text-slate-300"
                }`}
              >
                {t.monitorLabel} {m.index + 1} ({m.width}×{m.height})
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Input */}
      <div className="flex flex-col gap-2 pt-2 border-t border-white/10">
        <span className="text-[11px] font-medium uppercase tracking-wider text-slate-400">
          {t.cinemaInputSection}
        </span>
        <div className="grid grid-cols-3 gap-2">
          {([
            ["off", t.mouseOffBtn],
            ["touch", t.mouseTouchBtn],
            ["pad", t.mousePadBtn],
          ] as const).map(([m, label]) => (
            <button
              key={m}
              type="button"
              onClick={() => applyMouseMode(m, true)}
              className={`min-h-[40px] rounded-xl text-xs font-medium cursor-pointer ${
                mouseMode === m ? "bg-[#E11D48] text-white" : "bg-[#181818] text-slate-200"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
    </div>
  );

  const volumeBar = (
    <div className="flex items-center gap-2.5 px-3 py-1 rounded-2xl bg-black/55 border border-white/10 backdrop-blur-sm">
      <button
        type="button"
        aria-label={t.masterVolume}
        aria-pressed={masterMuted}
        onClick={() => {
          resetHudAutoHide();
          send("audio:master_mute", { muted: !masterMuted });
        }}
        className={`min-w-[38px] min-h-[38px] rounded-xl flex items-center justify-center shrink-0 cursor-pointer ${
          masterMuted ? "bg-rose-950/50 text-rose-300" : "bg-white/10 text-slate-100"
        }`}
      >
        {masterMuted ? (
          <SpeakerSlash size={17} aria-hidden="true" />
        ) : (
          <SpeakerHigh size={17} aria-hidden="true" />
        )}
      </button>
      <input
        type="range"
        aria-label={t.masterVolume}
        min={0}
        max={1}
        step={0.02}
        value={masterVolume}
        onChange={(e) => {
          resetHudAutoHide();
          send("audio:master_volume", { value: Number(e.target.value) });
        }}
        style={{ "--range-pct": `${volPct}%` } as CSSProperties}
        className="lc-range flex-1"
      />
      <span className="text-xs font-semibold text-slate-200 tabular-mono w-9 text-right shrink-0">
        {Math.round(volPct)}%
      </span>
    </div>
  );

  const mouseButtonsRow = mouseMode !== "off" && (
    <div className="grid grid-cols-3 gap-2">
      <button
        type="button"
        onClick={() => {
          if (dragLockRef.current || tapDragActiveRef.current) {
            releaseScreenDrag();
            return;
          }
          send("input:mouse_click", { button: "left" });
        }}
        className="min-h-[44px] rounded-xl bg-[#0C0C0D]/90 border border-white/10 text-xs font-medium text-slate-100"
      >
        {t.leftClick}
      </button>
      <button
        type="button"
        aria-pressed={dragLock}
        onClick={toggleScreenDragLock}
        className={`min-h-[44px] rounded-xl border text-xs font-medium flex items-center justify-center gap-1.5 ${
          dragLock
            ? "bg-[#E11D48] border-[#E11D48] text-white"
            : "bg-[#0C0C0D]/90 border-white/10 text-slate-100"
        }`}
      >
        <HandGrabbing size={15} aria-hidden="true" /> {t.drag}
      </button>
      <button
        type="button"
        onClick={() => send("input:mouse_click", { button: "right" })}
        className="min-h-[44px] rounded-xl bg-[#0C0C0D]/90 border border-white/10 text-xs font-medium text-slate-100"
      >
        {t.rightClick}
      </button>
      <button
        type="button"
        onClick={() => {
          if (dragLockRef.current || tapDragActiveRef.current) releaseScreenDrag();
          send("input:mouse_click", { button: "left", double: true });
        }}
        className="min-h-[44px] rounded-xl bg-[#0C0C0D]/90 border border-white/10 text-xs font-medium text-slate-100"
      >
        {t.screenDoubleClick}
      </button>
      <button
        type="button"
        onClick={() => send("input:scroll", { dy: 240 })}
        className="min-h-[44px] rounded-xl bg-[#181818]/90 border border-white/10 text-xs font-medium text-slate-100"
      >
        Scroll ↑
      </button>
      <button
        type="button"
        onClick={() => send("input:scroll", { dy: -240 })}
        className="min-h-[44px] rounded-xl bg-[#181818]/90 border border-white/10 text-xs font-medium text-slate-100"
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
          <div className="absolute inset-0 bg-black/75 backdrop-blur-sm flex flex-col items-center justify-center gap-3 text-center px-6">
            <span className="text-xs font-medium text-slate-200">{t.screenPausedOverlay}</span>
            <button
              type="button"
              onClick={toggleManualPause}
              className="min-h-[44px] px-5 rounded-full bg-[#E11D48] text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
            >
              <Play size={14} weight="fill" /> {t.screenResumeBtn}
            </button>
          </div>
        ) : !hasFrame ? (
          <div className="absolute inset-0 flex items-center justify-center text-xs text-slate-500">
            {t.screenConnecting}
          </div>
        ) : null}

        {/* Corner status + expand trigger on normal preview */}
        {!fullscreen && !isPaused && hasFrame && (
          <div className="pointer-events-none absolute inset-x-3 bottom-3 flex items-center justify-between">
            <span className="px-2.5 py-1 rounded-full bg-black/65 backdrop-blur-md text-[11px] font-medium text-slate-200 tabular-mono">
              {resBadge} · {liveFps > 0 ? `${liveFps} FPS` : activeEncoder}
            </span>
          </div>
        )}

        {/* Netflix-style double-tap ±10s feedback indicator */}
        {seekFeedback && (
          <div
            key={seekFeedback.id}
            aria-hidden="true"
            className={`cinema-seek-badge pointer-events-none fixed top-1/2 -translate-y-1/2 z-[55] w-24 h-24 rounded-full bg-black/65 backdrop-blur-md border border-white/15 flex flex-col items-center justify-center gap-1 text-white ${
              seekFeedback.side === "left" ? "left-[14%]" : "right-[14%]"
            }`}
          >
            {seekFeedback.side === "left" ? (
              <ArrowCounterClockwise size={26} weight="bold" />
            ) : (
              <ArrowClockwise size={26} weight="bold" />
            )}
            <span className="text-xs font-semibold tabular-mono">
              {seekFeedback.side === "left" ? `-${seekFeedback.total}s` : `+${seekFeedback.total}s`}
            </span>
          </div>
        )}
      </div>

      {/* Normal Mode: Clean hero + single primary bar + unified settings sheet */}
      {!fullscreen && (
        <>
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <button
                type="button"
                onClick={toggleFullscreen}
                className="min-h-[44px] px-4 rounded-xl bg-[#E11D48] text-white text-xs font-semibold flex items-center gap-2 whitespace-nowrap cursor-pointer"
              >
                <ArrowsOut size={16} weight="bold" /> {t.cinemaModeBtn}
              </button>
              <button
                type="button"
                aria-label={audioOn ? t.screenAudioOn : t.screenAudioOff}
                onClick={toggleAudio}
                className={`min-h-[44px] px-3.5 rounded-xl text-xs font-medium flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
                  audioOn ? "bg-white/15 text-white border border-[#E11D48]/60" : "bg-[#141416] text-slate-300 border border-white/10"
                }`}
              >
                {audioOn ? <SpeakerHigh size={16} weight="fill" /> : <SpeakerSlash size={16} />}
                {audioOn ? t.screenAudioOn : t.screenAudioOff}
              </button>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={cycleMouseMode}
                aria-label={mouseLabel}
                className={`min-h-[44px] px-3 rounded-xl text-xs font-medium flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
                  mouseMode === "off"
                    ? "bg-[#141416] text-slate-400 border border-white/10"
                    : "bg-[#141416] text-slate-100 border border-white/20"
                }`}
              >
                <MouseIcon size={16} />
                <span className="hidden sm:inline">{mouseLabel}</span>
              </button>
              <button
                type="button"
                aria-label={t.qualitySettings}
                onClick={() => setShowQualityPanel((s) => !s)}
                className={`min-w-[44px] min-h-[44px] rounded-xl flex items-center justify-center cursor-pointer ${
                  showQualityPanel ? "bg-[#E11D48] text-white" : "bg-[#141416] text-slate-200 border border-white/10"
                }`}
              >
                <GearSix size={18} weight={showQualityPanel ? "fill" : "regular"} />
              </button>
            </div>
          </div>

          {unifiedSettingsSheet}
          {volumeBar}
          {mouseButtonsRow}
          <LiveKeyboardInput send={send} locale={locale} showQuickKeys />
        </>
      )}

      {/* Fullscreen Netflix-Style Cinema Mode HUD */}
      {fullscreen && (
        <>
          {/* Quiet Left-edge Lock Pill */}
          {(hudVisible || locked) && (
            <button
              type="button"
              aria-label={locked ? t.unlockScreen : t.lockScreen}
              onClick={() => {
                setLocked((v) => {
                  const next = !v;
                  if (!next) setHudVisible(true);
                  else setShowQualityPanel(false);
                  return next;
                });
              }}
              className={`fixed left-3 top-1/2 -translate-y-1/2 z-50 min-w-[44px] min-h-[44px] rounded-full flex items-center justify-center backdrop-blur-md border cursor-pointer ${
                locked
                  ? "bg-black/60 border-[#E11D48]/60 text-[#E11D48] opacity-65"
                  : "bg-black/45 border-white/15 text-slate-100"
              }`}
            >
              {locked ? <Lock size={19} weight="fill" /> : <LockOpen size={19} />}
            </button>
          )}

          {/* Minimal corner HUD summoner when Mouse mode steals screen taps */}
          {!locked && !hudVisible && mouseMode !== "off" && (
            <button
              type="button"
              aria-label={t.screenShowHud}
              onClick={() => setHudVisible(true)}
              className="fixed top-3 right-3 z-50 min-w-[44px] min-h-[44px] rounded-full bg-black/50 border border-white/15 text-slate-100 backdrop-blur-md flex items-center justify-center cursor-pointer"
            >
              <GearSix size={18} />
            </button>
          )}

          {!locked && hudVisible && (
            <>
              {/* Top Gradient Scrim Bar (Back + Live Tag | Audio + Unified Settings) */}
              <div className="cinema-scrim-top fixed top-0 inset-x-0 z-40 px-4 pt-3 pb-10 safe-top flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <button
                    type="button"
                    aria-label={t.screenExitFullscreen}
                    onClick={toggleFullscreen}
                    className="min-w-[44px] min-h-[44px] rounded-full bg-black/40 text-white flex items-center justify-center cursor-pointer"
                  >
                    <CaretLeft size={22} weight="bold" />
                  </button>
                  <div className="flex flex-col min-w-0">
                    <span className="text-sm font-semibold text-white truncate">{t.liveScreenTitle}</span>
                    <span className="text-[11px] text-slate-300 tabular-mono">
                      {resBadge} · {liveFps > 0 ? `${liveFps} FPS` : activeEncoder}
                    </span>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {pipSupported && (
                    <button
                      type="button"
                      aria-label={t.cinemaPipBtn}
                      onClick={togglePip}
                      className="min-w-[44px] min-h-[44px] rounded-full bg-black/45 text-slate-100 flex items-center justify-center cursor-pointer"
                    >
                      <PictureInPicture size={20} />
                    </button>
                  )}
                  <button
                    type="button"
                    aria-label={audioOn ? t.screenAudioOn : t.screenAudioOff}
                    onClick={toggleAudio}
                    className={`min-w-[44px] min-h-[44px] rounded-full flex items-center justify-center cursor-pointer ${
                      audioOn ? "bg-[#E11D48] text-white" : "bg-black/45 text-slate-100"
                    }`}
                  >
                    {audioOn ? <SpeakerHigh size={20} weight="fill" /> : <SpeakerSlash size={20} />}
                  </button>
                  <button
                    type="button"
                    aria-label={t.qualitySettings}
                    onClick={() => setShowQualityPanel((s) => !s)}
                    className={`min-w-[44px] min-h-[44px] rounded-full flex items-center justify-center cursor-pointer ${
                      showQualityPanel ? "bg-[#E11D48] text-white" : "bg-black/45 text-slate-100"
                    }`}
                  >
                    <GearSix size={20} weight={showQualityPanel ? "fill" : "regular"} />
                  </button>
                </div>
              </div>

              {/* Center Netflix Transport (-10s · Play/Pause · +10s) */}
              {!showQualityPanel && !showFsKeyboard && (
                <div className="pointer-events-none fixed inset-0 z-30 flex items-center justify-center gap-10">
                  <button
                    type="button"
                    aria-label={t.cinemaSeekBack}
                    onClick={() => triggerCinemaSeek(-10)}
                    className="pointer-events-auto w-14 h-14 rounded-full bg-black/45 backdrop-blur-sm text-white flex flex-col items-center justify-center cursor-pointer"
                  >
                    <ArrowCounterClockwise size={22} weight="bold" />
                    <span className="text-[10px] font-semibold tabular-mono -mt-0.5">10</span>
                  </button>
                  <button
                    type="button"
                    aria-label={effectiveMediaPaused ? t.play : t.pause}
                    onClick={() => {
                      resetHudAutoHide();
                      setOptimisticPaused(!effectiveMediaPaused);
                      send("media:command", { action: "toggle" });
                    }}
                    className="pointer-events-auto w-16 h-16 rounded-full bg-black/55 backdrop-blur-md border border-white/25 text-white flex items-center justify-center cursor-pointer"
                  >
                    {effectiveMediaPaused ? (
                      <Play size={26} weight="fill" className="ml-0.5" />
                    ) : (
                      <Pause size={26} weight="fill" />
                    )}
                  </button>
                  <button
                    type="button"
                    aria-label={t.cinemaSeekFwd}
                    onClick={() => triggerCinemaSeek(10)}
                    className="pointer-events-auto w-14 h-14 rounded-full bg-black/45 backdrop-blur-sm text-white flex flex-col items-center justify-center cursor-pointer"
                  >
                    <ArrowClockwise size={22} weight="bold" />
                    <span className="text-[10px] font-semibold tabular-mono -mt-0.5">10</span>
                  </button>
                </div>
              )}

              {/* Bottom Gradient Scrim Bar */}
              <div className="cinema-scrim-bottom fixed bottom-0 inset-x-0 z-40 px-4 pt-10 pb-3 safe-bottom flex flex-col gap-2">
                {showFsKeyboard && <LiveKeyboardInput send={send} locale={locale} showQuickKeys={false} />}
                {volumeBar}
                {mouseButtonsRow}
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={cycleMouseMode}
                      className={`min-h-[40px] px-3 rounded-full text-xs font-medium flex items-center gap-1.5 backdrop-blur-sm cursor-pointer ${
                        mouseMode === "off" ? "bg-black/40 text-slate-300" : "bg-white/15 text-white"
                      }`}
                    >
                      <MouseIcon size={15} /> {mouseLabel}
                    </button>
                    <button
                      type="button"
                      aria-label={t.liveKeyboardLabel}
                      onClick={() => setShowFsKeyboard((k) => !k)}
                      className={`min-w-[40px] min-h-[40px] rounded-full flex items-center justify-center backdrop-blur-sm cursor-pointer ${
                        showFsKeyboard ? "bg-[#E11D48] text-white" : "bg-black/40 text-slate-200"
                      }`}
                    >
                      <Keyboard size={16} />
                    </button>
                  </div>
                  {mouseMode === "off" && (
                    <span className="hidden sm:inline text-[11px] text-slate-300/80">
                      {t.cinemaDoubleTapHint}
                    </span>
                  )}
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      aria-label={t.screenRotate90}
                      onClick={() => {
                        resetHudAutoHide();
                        setRotated90((r) => !r);
                      }}
                      className={`min-w-[40px] min-h-[40px] px-2.5 rounded-full text-xs font-medium flex items-center gap-1 backdrop-blur-sm cursor-pointer ${
                        rotated90 ? "bg-[#E11D48] text-white" : "bg-black/40 text-slate-200"
                      }`}
                    >
                      <DeviceRotate size={16} />
                    </button>
                    <button
                      type="button"
                      aria-label={fillCrop ? t.screenFitScreen : t.screenFillCrop}
                      onClick={() => {
                        resetHudAutoHide();
                        setFillCrop((f) => !f);
                      }}
                      className={`min-h-[40px] px-3 rounded-full text-xs font-medium flex items-center gap-1 backdrop-blur-sm cursor-pointer ${
                        fillCrop ? "bg-[#E11D48] text-white" : "bg-black/40 text-slate-200"
                      }`}
                    >
                      <ArrowsOutSimple size={15} />
                      <span>{fillCrop ? t.screenFitScreen : t.screenFillCrop}</span>
                    </button>
                  </div>
                </div>
              </div>

              {/* Unified Settings Bottom Sheet (scrim backdrop dismisses on tap) */}
              {showQualityPanel && (
                <div
                  className="fixed inset-0 z-[58] bg-black/55 backdrop-blur-[2px]"
                  onClick={() => setShowQualityPanel(false)}
                />
              )}
              {unifiedSettingsSheet}
            </>
          )}
        </>
      )}
    </div>
  );
}
