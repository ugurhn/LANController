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

const RING_CAP = 65536;
const RING_MASK = RING_CAP - 1;

/**
 * Click-free circular jitter buffer with continuous linear resampling and smooth clock drift recovery.
 */
export class StereoRingBuffer {
  private left = new Float32Array(RING_CAP);
  private right = new Float32Array(RING_CAP);
  private writeIdx = 0;
  private readIdx = 0;
  private frac = 0;
  private count = 0;
  private primed = false;
  private fadeGain = 0;
  private lastL = 0;
  private lastR = 0;
  private srcRate: number;
  private outRate: number;
  private startSamples: number;
  private hardCapSamples: number;

  constructor(srcRate = 48000, outRate = 48000) {
    this.srcRate = Math.max(8000, srcRate);
    this.outRate = Math.max(8000, outRate);
    this.startSamples = Math.round(this.srcRate * 0.045);
    this.hardCapSamples = Math.round(this.srcRate * 0.28);
  }

  setRates(srcRate: number, outRate: number): void {
    this.srcRate = Math.max(8000, srcRate);
    this.outRate = Math.max(8000, outRate);
    this.startSamples = Math.round(this.srcRate * 0.045);
    this.hardCapSamples = Math.round(this.srcRate * 0.28);
  }

  getBufferMs(): number {
    return Math.round((this.count / this.srcRate) * 1000);
  }

  clear(): void {
    this.writeIdx = 0;
    this.readIdx = 0;
    this.frac = 0;
    this.count = 0;
    this.primed = false;
    this.fadeGain = 0;
    this.lastL = 0;
    this.lastR = 0;
  }

  push(lArr: Float32Array, rArr?: Float32Array): void {
    const r = rArr && rArr.length === lArr.length ? rArr : lArr;
    const n = lArr.length;
    if (n <= 0) return;

    if (this.count + n > this.hardCapSamples) {
      const keep = Math.max(0, this.startSamples - n);
      const drop = Math.max(0, this.count - keep);
      this.readIdx = (this.readIdx + drop) & RING_MASK;
      this.count -= drop;
      this.frac = 0;
      this.fadeGain = 0;
    }

    for (let i = 0; i < n; i++) {
      this.left[this.writeIdx] = lArr[i];
      this.right[this.writeIdx] = r[i];
      this.writeIdx = (this.writeIdx + 1) & RING_MASK;
    }
    this.count = Math.min(RING_CAP - 1, this.count + n);
    if (!this.primed && this.count >= this.startSamples) {
      this.primed = true;
      this.fadeGain = 0;
    }
  }

  pull(outL: Float32Array, outR?: Float32Array): void {
    const targetR = outR ?? outL;
    const frames = outL.length;
    if (!this.primed) {
      for (let i = 0; i < frames; i++) {
        this.lastL *= 0.85;
        this.lastR *= 0.85;
        outL[i] = this.lastL;
        if (targetR !== outL) targetR[i] = this.lastR;
      }
      return;
    }

    const bufSec = this.count / this.srcRate;
    let speed = 1.0;
    if (bufSec > 0.14) speed = 1.02;
    else if (bufSec > 0.09) speed = 1.01;
    else if (bufSec < 0.02) speed = 0.992;

    const step = (this.srcRate / this.outRate) * speed;

    for (let i = 0; i < frames; i++) {
      if (this.count < 2) {
        this.primed = false;
        this.frac = 0;
        this.fadeGain = 0;
        this.lastL *= 0.85;
        this.lastR *= 0.85;
        outL[i] = this.lastL;
        if (targetR !== outL) targetR[i] = this.lastR;
        continue;
      }

      const nextIdx = (this.readIdx + 1) & RING_MASK;
      const f = this.frac;
      const sL = this.left[this.readIdx] + (this.left[nextIdx] - this.left[this.readIdx]) * f;
      const sR = this.right[this.readIdx] + (this.right[nextIdx] - this.right[this.readIdx]) * f;

      if (this.fadeGain < 1) {
        this.fadeGain = Math.min(1, this.fadeGain + 1 / 64);
      }
      this.lastL = sL * this.fadeGain;
      this.lastR = sR * this.fadeGain;
      outL[i] = this.lastL;
      if (targetR !== outL) targetR[i] = this.lastR;

      this.frac += step;
      const adv = Math.floor(this.frac);
      if (adv > 0) {
        this.frac -= adv;
        const consumed = Math.min(this.count, adv);
        this.readIdx = (this.readIdx + consumed) & RING_MASK;
        this.count -= consumed;
      }
    }
  }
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
    this.cap = 65536;
    this.mask = 65535;
    this.left = new Float32Array(this.cap);
    this.right = new Float32Array(this.cap);
    this.readIdx = 0;
    this.writeIdx = 0;
    this.frac = 0;
    this.count = 0;
    this.primed = false;
    this.fadeGain = 0;
    this.lastL = 0;
    this.lastR = 0;
    this.srcRate = 48000;
    this.ticks = 0;
    this.port.onmessage = (ev) => {
      const msg = ev.data;
      if (!msg) return;
      if (msg.srcRate) {
        this.srcRate = Math.max(8000, msg.srcRate);
        return;
      }
      if (!msg.length) return;
      const lArr = msg[0];
      const rArr = msg[1] || msg[0];
      const n = lArr.length;
      const startSamples = Math.round(this.srcRate * 0.045);
      const hardCap = Math.round(this.srcRate * 0.28);
      if (this.count + n > hardCap) {
        const keep = Math.max(0, startSamples - n);
        const drop = Math.max(0, this.count - keep);
        this.readIdx = (this.readIdx + drop) & this.mask;
        this.count -= drop;
        this.frac = 0;
        this.fadeGain = 0;
      }
      for (let i = 0; i < n; i++) {
        this.left[this.writeIdx] = lArr[i];
        this.right[this.writeIdx] = rArr[i];
        this.writeIdx = (this.writeIdx + 1) & this.mask;
      }
      this.count = Math.min(this.mask, this.count + n);
      if (!this.primed && this.count >= startSamples) {
        this.primed = true;
        this.fadeGain = 0;
      }
    };
  }
  process(_inputs, outputs) {
    const out = outputs[0];
    if (!out || !out.length) return true;
    const outL = out[0];
    const outR = out[1] || out[0];
    const frames = outL.length;
    if (!this.primed) {
      for (let i = 0; i < frames; i++) {
        this.lastL *= 0.85;
        this.lastR *= 0.85;
        outL[i] = this.lastL;
        if (outR !== outL) outR[i] = this.lastR;
      }
    } else {
      const bufSec = this.count / this.srcRate;
      let speed = 1.0;
      if (bufSec > 0.14) speed = 1.02;
      else if (bufSec > 0.09) speed = 1.01;
      else if (bufSec < 0.02) speed = 0.992;
      const step = (this.srcRate / sampleRate) * speed;
      for (let i = 0; i < frames; i++) {
        if (this.count < 2) {
          this.primed = false;
          this.frac = 0;
          this.fadeGain = 0;
          this.lastL *= 0.85;
          this.lastR *= 0.85;
          outL[i] = this.lastL;
          if (outR !== outL) outR[i] = this.lastR;
          continue;
        }
        const nextIdx = (this.readIdx + 1) & this.mask;
        const f = this.frac;
        const sL = this.left[this.readIdx] + (this.left[nextIdx] - this.left[this.readIdx]) * f;
        const sR = this.right[this.readIdx] + (this.right[nextIdx] - this.right[this.readIdx]) * f;
        if (this.fadeGain < 1) this.fadeGain = Math.min(1, this.fadeGain + 1 / 64);
        this.lastL = sL * this.fadeGain;
        this.lastR = sR * this.fadeGain;
        outL[i] = this.lastL;
        if (outR !== outL) outR[i] = this.lastR;
        this.frac += step;
        const adv = Math.floor(this.frac);
        if (adv > 0) {
          this.frac -= adv;
          const consumed = Math.min(this.count, adv);
          this.readIdx = (this.readIdx + consumed) & this.mask;
          this.count -= consumed;
        }
      }
    }
    this.ticks++;
    if ((this.ticks & 63) === 0) {
      this.port.postMessage({ bufferMs: Math.round((this.count / this.srcRate) * 1000) });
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
  const ringRef = useRef<StereoRingBuffer>(new StereoRingBuffer(48000, 48000));
  const scriptNodeRef = useRef<ScriptProcessorNode | null>(null);
  const dummyOscRef = useRef<OscillatorNode | null>(null);
  const dummyGainRef = useRef<GainNode | null>(null);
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
  const lastUiReportRef = useRef(0);

  const setCodec = useCallback((next: AudioCodec) => {
    setCodecState(next);
    try {
      localStorage.setItem(AUDIO_CODEC_KEY, next);
    } catch {
      // ignore
    }
  }, []);

  const teardownGraphNodes = useCallback(() => {
    if (dummyOscRef.current) {
      try {
        dummyOscRef.current.stop();
        dummyOscRef.current.disconnect();
      } catch {
        // ignore
      }
      dummyOscRef.current = null;
    }
    if (dummyGainRef.current) {
      try {
        dummyGainRef.current.disconnect();
      } catch {
        // ignore
      }
      dummyGainRef.current = null;
    }
    if (scriptNodeRef.current) {
      try {
        scriptNodeRef.current.onaudioprocess = null;
        scriptNodeRef.current.disconnect();
      } catch {
        // ignore
      }
      scriptNodeRef.current = null;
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
  }, []);

  const stopAudioStream = useCallback(
    (closeContext: boolean) => {
      if (audioWsRef.current) {
        try {
          audioWsRef.current.close();
        } catch {
          // ignore
        }
        audioWsRef.current = null;
      }
      teardownGraphNodes();
      ringRef.current.clear();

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
    },
    [teardownGraphNodes],
  );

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
    ringRef.current.setRates(metaRef.current.sampleRate, ctx?.sampleRate || 48000);

    const mountContinuousScriptNode = (activeCtx: AudioContext) => {
      if (scriptNodeRef.current || typeof activeCtx.createScriptProcessor !== "function") return;
      const scriptNode = activeCtx.createScriptProcessor(1024, 1, 2);
      const osc = activeCtx.createOscillator();
      const zeroGain = activeCtx.createGain();
      zeroGain.gain.value = 0;

      scriptNode.onaudioprocess = (ev) => {
        const outBuf = ev.outputBuffer;
        const outL = outBuf.getChannelData(0);
        const outR = outBuf.numberOfChannels > 1 ? outBuf.getChannelData(1) : outL;
        ringRef.current.pull(outL, outR);
        const nowMs = performance.now();
        if (nowMs - lastUiReportRef.current > 240) {
          lastUiReportRef.current = nowMs;
          setBufferMs(ringRef.current.getBufferMs());
        }
      };

      // Feed an active zero-gain oscillator so iOS WebKit never prunes the 1-input audio graph
      osc.connect(zeroGain);
      zeroGain.connect(scriptNode);
      scriptNode.connect(activeCtx.destination);
      osc.start();

      dummyOscRef.current = osc;
      dummyGainRef.current = zeroGain;
      scriptNodeRef.current = scriptNode;
    };

    const canUseWorklet =
      Boolean(ctx) &&
      typeof window !== "undefined" &&
      window.isSecureContext &&
      Boolean(ctx?.audioWorklet) &&
      typeof AudioWorkletNode !== "undefined" &&
      typeof URL.createObjectURL === "function";

    if (ctx && canUseWorklet) {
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
            node.port.postMessage({ srcRate: metaRef.current.sampleRate });
            node.port.onmessage = (ev) => {
              const ms = Number(ev.data?.bufferMs);
              if (Number.isFinite(ms)) setBufferMs(ms);
            };
            node.connect(audioCtxRef.current.destination);
            workletNodeRef.current = node;
          })
          .catch(() => {
            workletNodeRef.current = null;
            if (!cancelled && audioCtxRef.current) mountContinuousScriptNode(audioCtxRef.current);
          });
      } catch {
        workletNodeRef.current = null;
        mountContinuousScriptNode(ctx);
      }
    } else if (ctx) {
      mountContinuousScriptNode(ctx);
    }

    ws.onmessage = (ev) => {
      if (typeof ev.data === "string") {
        try {
          const msg = JSON.parse(ev.data);
          if (msg.type === "audio:meta") {
            const sr = Number(msg.sampleRate) || 48000;
            metaRef.current = {
              sampleRate: sr,
              channels: Number(msg.channels) || 2,
              format: msg.format === "ulaw" ? "ulaw" : "s16le",
            };
            ringRef.current.setRates(sr, audioCtxRef.current?.sampleRate || 48000);
            if (workletNodeRef.current) {
              workletNodeRef.current.port.postMessage({ srcRate: sr });
            }
          }
        } catch {
          // ignore
        }
        return;
      }

      const activeCtx = audioCtxRef.current;
      if (!activeCtx || activeCtx.state === "closed") return;
      if (activeCtx.state === "suspended") void activeCtx.resume();

      const { channels, format } = metaRef.current;
      const channelBuffers = decodeAudioChunkToChannels(ev.data as ArrayBuffer, channels, format);
      const l = channelBuffers[0];
      const r = channelBuffers[1] ?? l;
      if (!l || l.length <= 0) return;

      const workletNode = workletNodeRef.current;
      if (workletNode) {
        workletNode.port.postMessage(
          channelBuffers,
          channelBuffers.map((ch) => ch.buffer),
        );
        return;
      }

      ringRef.current.push(l, r);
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
        let ctx: AudioContext;
        try {
          ctx = new AudioCtor({ sampleRate: 48000, latencyHint: "interactive" });
        } catch {
          ctx = new AudioCtor();
        }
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
