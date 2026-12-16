import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, render, screen, fireEvent } from "@testing-library/react";
import { decodeAudioChunkToChannels, encodeUlawSample, StereoRingBuffer } from "../src/hooks/useAudioBridge";
import { App } from "../src/App";

describe("AudioBridge Codec & Persistent Header", () => {
  const originalWebSocket = globalThis.WebSocket;

  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem("lc_device_token", "123456");
  });

  afterEach(() => {
    globalThis.WebSocket = originalWebSocket;
    vi.restoreAllMocks();
  });

  it("decodes s16le and u-law stereo chunks into normalized Float32 channels", () => {
    const pcm = new Int16Array([0, 16384, -16384, 32767]);
    const chPcm = decodeAudioChunkToChannels(pcm.buffer, 2, "s16le");
    expect(chPcm).toHaveLength(2);
    expect(chPcm[0][0]).toBeCloseTo(0, 4);
    expect(chPcm[1][0]).toBeCloseTo(0.5, 4);
    expect(chPcm[0][1]).toBeCloseTo(-0.5, 4);
    expect(chPcm[1][1]).toBeGreaterThan(0.99);

    const ulaw = new Uint8Array([
      encodeUlawSample(0),
      encodeUlawSample(16000),
      encodeUlawSample(-16000),
      encodeUlawSample(32000),
    ]);
    const chUlaw = decodeAudioChunkToChannels(ulaw.buffer, 2, "ulaw");
    expect(chUlaw).toHaveLength(2);
    expect(Math.abs(chUlaw[0][0])).toBeLessThan(0.01);
    expect(chUlaw[1][0]).toBeGreaterThan(0.44);
    expect(chUlaw[1][0]).toBeLessThan(0.55);
    expect(chUlaw[0][1]).toBeLessThan(-0.44);
    expect(chUlaw[1][1]).toBeGreaterThan(0.92);
  });

  it("keeps /ws/audio alive across tabs and switches between PCM and u-law without mounting /ws/screen", () => {
    const openedUrls: string[] = [];
    const closedUrls: string[] = [];

    class MockWebSocket {
      static OPEN = 1;
      readyState = 1;
      binaryType = "blob";
      url: string;
      onopen: (() => void) | null = null;
      onmessage: ((ev: MessageEvent) => void) | null = null;
      onclose: (() => void) | null = null;
      onerror: (() => void) | null = null;
      constructor(url: string) {
        this.url = url;
        openedUrls.push(url);
      }
      send() {}
      close() {
        closedUrls.push(this.url);
      }
    }

    globalThis.WebSocket = MockWebSocket as unknown as typeof WebSocket;

    render(<App />);
    const toggleBtn = screen.getByRole("button", { name: /Ses Köprüsü|Audio Bridge/i });
    fireEvent.click(toggleBtn);

    expect(openedUrls.some((u) => u.includes("/ws/audio?") && u.includes("codec=s16le"))).toBe(true);
    expect(openedUrls.some((u) => u.includes("/ws/screen?"))).toBe(false);

    // Switching tabs must keep audio active and never open screen capture
    fireEvent.click(screen.getByRole("button", { name: /Trackpad/i }));
    fireEvent.click(screen.getByRole("button", { name: /PC & Ses|PC & Audio/i }));
    expect(closedUrls.some((u) => u.includes("/ws/audio"))).toBe(false);
    expect(openedUrls.some((u) => u.includes("/ws/screen?"))).toBe(false);

    // Switching to 2x compact u-law reconnects /ws/audio with codec=ulaw
    const ulawBtn = screen.getByRole("button", { name: /Hafif|Compact/i });
    fireEvent.click(ulawBtn);
    expect(openedUrls.some((u) => u.includes("/ws/audio?") && u.includes("codec=ulaw"))).toBe(true);
  });

  it("streams continuous interpolated audio across 48k->44.1k without clicks or burst overlap", () => {
    const ring = new StereoRingBuffer(48000, 44100);
    // Push 100ms of continuous 440Hz sine @ 48kHz in 20ms chunks (960 samples each)
    let phase = 0;
    const pushMs = (ms: number) => {
      const steps = Math.round(ms / 20);
      for (let s = 0; s < steps; s++) {
        const l = new Float32Array(960);
        const r = new Float32Array(960);
        for (let i = 0; i < 960; i++) {
          const v = 0.5 * Math.sin((2 * Math.PI * 440 * phase) / 48000);
          l[i] = v;
          r[i] = v;
          phase += 1;
        }
        ring.push(l, r);
      }
    };

    pushMs(100);
    const outL = new Float32Array(2048);
    const outR = new Float32Array(2048);
    ring.pull(outL, outR);

    // Must start primed after target lead (default 85ms) and preserve smooth sample-to-sample sine gradient
    let maxStep = 0;
    for (let i = 1; i < outL.length; i++) {
      const d = Math.abs(outL[i] - outL[i - 1]);
      if (d > maxStep) maxStep = d;
    }
    expect(outL.some((v) => Math.abs(v) > 0.2)).toBe(true);
    expect(maxStep).toBeLessThan(0.08);

    // Push a 140ms burst; soft clock catchup drains gently without jump clicks
    pushMs(140);
    const prevLast = outL[outL.length - 1];
    ring.pull(outL, outR);
    expect(Math.abs(outL[0] - prevLast)).toBeLessThan(0.08);
  });

  it("schedules quantum-aligned 2048-frame non-overlapping AudioBuffers at exact ctx.sampleRate on plain HTTP", () => {
    const origAudioCtx = window.AudioContext;
    const origWs = globalThis.WebSocket;
    const createdWs: Array<{ onmessage: ((ev: MessageEvent) => void) | null }> = [];
    const scheduledStarts: number[] = [];
    const createdSampleRates: number[] = [];
    const createdLengths: number[] = [];

    class MockWebSocket {
      static OPEN = 1;
      readyState = 1;
      binaryType = "blob";
      onmessage: ((ev: MessageEvent) => void) | null = null;
      constructor(_url: string) {
        createdWs.push(this);
      }
      send() {}
      close() {}
    }

    class MockAudioCtx {
      sampleRate = 44100;
      currentTime = 1.0;
      state = "running";
      destination = {};
      createBuffer(_ch: number, len: number, sr: number) {
        createdLengths.push(len);
        createdSampleRates.push(sr);
        const chans = [new Float32Array(len), new Float32Array(len)];
        return {
          length: len,
          sampleRate: sr,
          duration: len / sr,
          getChannelData: (c: number) => chans[c],
        };
      }
      createBufferSource() {
        return {
          buffer: null,
          onended: null as (() => void) | null,
          connect: vi.fn(),
          start: (when = 0) => scheduledStarts.push(when),
          stop: vi.fn(),
          disconnect: vi.fn(),
        };
      }
      resume = vi.fn().mockResolvedValue(undefined);
      close = vi.fn().mockResolvedValue(undefined);
    }

    globalThis.WebSocket = MockWebSocket as unknown as typeof WebSocket;
    window.AudioContext = MockAudioCtx as unknown as typeof AudioContext;

    try {
      render(<App />);
      fireEvent.click(screen.getByRole("button", { name: /Ses Köprüsü|Audio Bridge/i }));
      // Clear initial 1-sample iOS AudioContext unlock buffer before pushing WS frames
      createdLengths.length = 0;
      createdSampleRates.length = 0;
      scheduledStarts.length = 0;

      const latestWs = createdWs[createdWs.length - 1];
      expect(latestWs?.onmessage).toBeTruthy();

      act(() => {
        latestWs.onmessage!({
          data: JSON.stringify({ type: "audio:meta", sampleRate: 48000, channels: 2, format: "s16le" }),
        } as MessageEvent);

        // Push 160ms of 48kHz stereo PCM (8 chunks of 20ms = 960 frames each -> 160ms)
        const chunk = new Int16Array(960 * 2);
        for (let i = 0; i < 8; i++) {
          latestWs.onmessage!({ data: chunk.buffer } as MessageEvent);
        }
      });

      // Every emitted buffer must match ctx.sampleRate (44100) and 2048 quantum size
      expect(createdLengths.length).toBeGreaterThanOrEqual(2);
      expect(createdLengths.every((l) => l === 2048)).toBe(true);
      expect(createdSampleRates.every((r) => r === 44100)).toBe(true);

      // Scheduled start timestamps must be strictly monotonic with zero overlap
      for (let i = 1; i < scheduledStarts.length; i++) {
        const diff = scheduledStarts[i] - scheduledStarts[i - 1];
        expect(diff).toBeCloseTo(2048 / 44100, 6);
      }
    } finally {
      window.AudioContext = origAudioCtx;
      globalThis.WebSocket = origWs;
    }
  });
});
