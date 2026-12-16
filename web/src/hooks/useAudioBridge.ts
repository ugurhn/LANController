import { useCallback, useEffect, useRef, useState } from "react";

export type AudioCodec = "s16le" | "ulaw";

export interface AudioBridgeController {
  audioOn: boolean;
  codec: AudioCodec;
  bufferMs: number;
  toggleAudio: () => void;
  setCodec: (next: AudioCodec) => void;
}

const AUDIO_CODEC_KEY = "lc_audio_codec";

const ULAW_TO_FLOAT_LUT = (() => {
  const lut = new Float32Array(256);
  for (let i = 0; i < 256; i++) {
    const u = (~i) & 0xff;
    const sign = u & 0x80;
    const exp = (u >> 4) & 0x07;
    const mant = u & 0x0f;
    const sample = (((mant << 3) + 0x84) << exp) - 0x84;
    lut[i] = (sign ? -sample : sample) / 32768;
  }
  return lut;
})();

export function encodeUlawSample(sample: number): number {
  let s = Math.max(-32768, Math.min(32767, sample | 0));
  const sign = s < 0 ? 0x80 : 0;
  if (s < 0) s = -s;
  if (s > 32635) s = 32635;
  s += 0x84;
  let exponent = 7;
  let mask = 0x4000;
  while (exponent > 0 && !(s & mask)) {
    exponent -= 1;
    mask >>= 1;
  }
  const mantissa = (s >> (exponent + 3)) & 0x0f;
  return (~(sign | (exponent << 4) | mantissa)) & 0xff;
}

export function decodeAudioChunkToChannels(
  buf: ArrayBuffer,
  channels: number,
  format: AudioCodec,
): Float32Array[] {
  const chCount = Math.max(1, channels | 0);
  if (format === "ulaw") {
    const bytes = new Uint8Array(buf);
    const frames = Math.floor(bytes.length / chCount);
    const out = Array.from({ length: chCount }, () => new Float32Array(frames));
    for (let i = 0; i < frames; i++) {
      const base = i * chCount;
      for (let ch = 0; ch < chCount; ch++) {
        out[ch][i] = ULAW_TO_FLOAT_LUT[bytes[base + ch]];
      }
    }
    return out;
  }

  const evenLen = buf.byteLength - (buf.byteLength % 2);
  const pcm = new Int16Array(buf, 0, Math.floor(evenLen / 2));
  const frames = Math.floor(pcm.length / chCount);
  const out = Array.from({ length: chCount }, () => new Float32Array(frames));
  for (let i = 0; i < frames; i++) {
    const base = i * chCount;
    for (let ch = 0; ch < chCount; ch++) {
      out[ch][i] = pcm[base + ch] / 32768;
    }
  }
  return out;
}

function createSilentWavUrl(): string | null {
  try {
    const sampleRate = 8000;
    const samples = 4000;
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

const WORKLET_CODE = `
class PcmRingProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.cap = 12000;
    this.left = new Float32Array(this.cap);
    this.right = new Float32Array(this.cap);
    this.readIdx = 0;
    this.writeIdx = 0;
    this.count = 0;
    this.primed = false;
    this.minLead = 960;   // ~20ms @ 48kHz
    this.maxLead = 3600;  // ~75ms hard trim cap
    this.ticks = 0;
    this.port.onmessage = (ev) => {
      const ch = ev.data;
      if (!ch || !ch.length) return;
      const lArr = ch[0];
      const rArr = ch[1] || ch[0];
      const n = lArr.length;
      if (this.count + n > this.maxLead) {
        const drop = Math.min(this.count, this.count + n - this.minLead);
        this.readIdx = (this.readIdx + drop) % this.cap;
        this.count -= drop;
      }
      for (let i = 0; i < n; i++) {
        this.left[this.writeIdx] = lArr[i];
        this.right[this.writeIdx] = rArr[i];
        this.writeIdx = (this.writeIdx + 1) % this.cap;
      }
      this.count = Math.min(this.cap, this.count + n);
      if (this.count >= this.minLead) this.primed = true;
    };
  }
  process(_inputs, outputs) {
    const out = outputs[0];
    if (!out || !out.length) return true;
    const outL = out[0];
    const outR = out[1] || out[0];
    const frames = outL.length;
    if (!this.primed || this.count < frames) {
      outL.fill(0);
      if (outR !== outL) outR.fill(0);
      if (this.count === 0) this.primed = false;
    } else {
      for (let i = 0; i < frames; i++) {
        outL[i] = this.left[this.readIdx];
        outR[i] = this.right[this.readIdx];
        this.readIdx = (this.readIdx + 1) % this.cap;
      }
      this.count -= frames;
    }
    this.ticks++;
    if ((this.ticks & 31) === 0) {
      this.port.postMessage({ bufferMs: Math.round((this.count / sampleRate) * 1000) });
    }
    return true;
  }
}
registerProcessor("lc-pcm-ring", PcmRingProcessor);
`;

export function useAudioBridge({
  token,
  deviceId = "",
  deviceSecret = "",
}: {
  token: string;
  deviceId?: string;
  deviceSecret?: string;
}): AudioBridgeController {
  const [audioOn, setAudioOn] = useState(false);
  const [codec, setCodecState] = useState<AudioCodec>(() => {
    try {
      return localStorage.getItem(AUDIO_CODEC_KEY) === "ulaw" ? "ulaw" : "s16le";
    } catch {
      return "s16le";
    }
  });
  const [bufferMs, setBufferMs] = useState(0);

  const audioCtxRef = useRef<AudioContext | null>(null);
  const workletNodeRef = useRef<AudioWorkletNode | null>(null);
  const workletUrlRef = useRef<string | null>(null);
  const silentAudioElRef = useRef<HTMLAudioElement | null>(null);
  const silentWavUrlRef = useRef<string | null>(null);
  const audioWsRef = useRef<WebSocket | null>(null);
  const metaRef = useRef<{ sampleRate: number; channels: number; format: AudioCodec }>({
    sampleRate: 48000,
    channels: 2,
    format: codec,
  });
  const nextPlayTimeRef = useRef(0);
  const lastUiReportRef = useRef(0);

  const setCodec = useCallback((next: AudioCodec) => {
    setCodecState(next);
    try {
      localStorage.setItem(AUDIO_CODEC_KEY, next);
    } catch {
      // ignore
    }
  }, []);

  const stopAudioStream = useCallback((closeContext: boolean) => {
    if (audioWsRef.current) {
      try {
        audioWsRef.current.close();
      } catch {
        // ignore
      }
      audioWsRef.current = null;
    }
    if (workletNodeRef.current) {
      try {
        workletNodeRef.current.disconnect();
      } catch {
        // ignore
      }
      workletNodeRef.current = null;
    }
    if (workletUrlRef.current) {
      try {
        URL.revokeObjectURL(workletUrlRef.current);
      } catch {
        // ignore
      }
      workletUrlRef.current = null;
    }
    if (closeContext) {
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
      if (typeof navigator !== "undefined" && "mediaSession" in navigator) {
        try {
          navigator.mediaSession.playbackState = "none";
        } catch {
          // ignore
        }
      }
    }
    nextPlayTimeRef.current = 0;
  }, []);

  useEffect(() => {
    if (!audioOn || !token) {
      stopAudioStream(true);
      setBufferMs(0);
      return;
    }

    let cancelled = false;
    const proto = window.location.protocol === "https:" ? "wss" : "ws";
    const qs = new URLSearchParams({ token, codec });
    if (deviceId) qs.set("device_id", deviceId);
    if (deviceSecret) qs.set("device_secret", deviceSecret);
    const url = `${proto}://${window.location.host}/ws/audio?${qs.toString()}`;
    const ws = new WebSocket(url);
    ws.binaryType = "arraybuffer";
    audioWsRef.current = ws;

    const ctx = audioCtxRef.current;
    if (
      ctx &&
      typeof window !== "undefined" &&
      window.isSecureContext &&
      ctx.audioWorklet &&
      typeof AudioWorkletNode !== "undefined" &&
      typeof URL.createObjectURL === "function"
    ) {
      try {
        const blobUrl = URL.createObjectURL(new Blob([WORKLET_CODE], { type: "application/javascript" }));
        workletUrlRef.current = blobUrl;
        void ctx.audioWorklet
          .addModule(blobUrl)
          .then(() => {
            if (cancelled || !audioCtxRef.current || audioCtxRef.current.state === "closed") return;
            const node = new AudioWorkletNode(audioCtxRef.current, "lc-pcm-ring", {
              numberOfInputs: 0,
              numberOfOutputs: 1,
              outputChannelCount: [2],
            });
            node.port.onmessage = (ev) => {
              const ms = Number(ev.data?.bufferMs);
              if (Number.isFinite(ms)) setBufferMs(ms);
            };
            node.connect(audioCtxRef.current.destination);
            workletNodeRef.current = node;
          })
          .catch(() => {
            // Fall back cleanly to AudioBufferSourceNode scheduling
            workletNodeRef.current = null;
          });
      } catch {
        workletNodeRef.current = null;
      }
    }

    ws.onmessage = (ev) => {
      if (typeof ev.data === "string") {
        try {
          const msg = JSON.parse(ev.data);
          if (msg.type === "audio:meta") {
            metaRef.current = {
              sampleRate: Number(msg.sampleRate) || 48000,
              channels: Number(msg.channels) || 2,
              format: msg.format === "ulaw" ? "ulaw" : "s16le",
            };
          }
        } catch {
          // ignore
        }
        return;
      }

      const activeCtx = audioCtxRef.current;
      if (!activeCtx || activeCtx.state === "closed") return;
      if (activeCtx.state === "suspended") void activeCtx.resume();

      const { sampleRate, channels, format } = metaRef.current;
      const channelBuffers = decodeAudioChunkToChannels(ev.data as ArrayBuffer, channels, format);
      const frames = channelBuffers[0]?.length ?? 0;
      if (frames <= 0) return;

      const workletNode = workletNodeRef.current;
      if (workletNode) {
        workletNode.port.postMessage(
          channelBuffers,
          channelBuffers.map((ch) => ch.buffer),
        );
        return;
      }

      const audioBuf = activeCtx.createBuffer(channels, frames, sampleRate);
      for (let ch = 0; ch < channels; ch++) {
        audioBuf.getChannelData(ch).set(channelBuffers[ch]);
      }

      const src = activeCtx.createBufferSource();
      src.buffer = audioBuf;
      src.connect(activeCtx.destination);

      const now = activeCtx.currentTime;
      if (nextPlayTimeRef.current < now || nextPlayTimeRef.current > now + 0.085) {
        nextPlayTimeRef.current = now + 0.02;
      }
      src.start(nextPlayTimeRef.current);
      nextPlayTimeRef.current += audioBuf.duration;

      const nowMs = performance.now();
      if (nowMs - lastUiReportRef.current > 220) {
        lastUiReportRef.current = nowMs;
        setBufferMs(Math.max(0, Math.round((nextPlayTimeRef.current - now) * 1000)));
      }
    };

    return () => {
      cancelled = true;
      stopAudioStream(false);
    };
  }, [audioOn, codec, token, deviceId, deviceSecret, stopAudioStream]);

  useEffect(() => () => stopAudioStream(true), [stopAudioStream]);

  const toggleAudio = useCallback(() => {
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
      if (AudioCtor && !audioCtxRef.current) {
        const ctx = new AudioCtor();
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

      if (typeof navigator !== "undefined" && "mediaSession" in navigator) {
        try {
          if (typeof MediaMetadata !== "undefined") {
            navigator.mediaSession.metadata = new MediaMetadata({
              title: "LANController Audio Bridge",
              artist: "PC -> Phone",
              album: "Low-Latency Stream",
            });
          }
          navigator.mediaSession.playbackState = "playing";
          navigator.mediaSession.setActionHandler("pause", () => setAudioOn(false));
          navigator.mediaSession.setActionHandler("stop", () => setAudioOn(false));
          navigator.mediaSession.setActionHandler("play", () => setAudioOn(true));
        } catch {
          // ignore
        }
      }
      setAudioOn(true);
    } else {
      setAudioOn(false);
    }
  }, [audioOn]);

  return {
    audioOn,
    codec,
    bufferMs,
    toggleAudio,
    setCodec,
  };
}
