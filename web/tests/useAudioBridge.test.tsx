import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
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
    // Push 60ms of continuous 440Hz sine @ 48kHz in 10ms chunks (480 samples each)
    let phase = 0;
    const pushMs = (ms: number) => {
      const steps = Math.round(ms / 10);
      for (let s = 0; s < steps; s++) {
        const l = new Float32Array(480);
        const r = new Float32Array(480);
        for (let i = 0; i < 480; i++) {
          const v = 0.5 * Math.sin((2 * Math.PI * 440 * phase) / 48000);
          l[i] = v;
          r[i] = v;
          phase += 1;
        }
        ring.push(l, r);
      }
    };

    pushMs(60);
    const outL = new Float32Array(1024);
    const outR = new Float32Array(1024);
    ring.pull(outL, outR);

    // Must start primed after 45ms and preserve smooth sample-to-sample sine gradient (no hard jumps)
    let maxStep = 0;
    for (let i = 1; i < outL.length; i++) {
      const d = Math.abs(outL[i] - outL[i - 1]);
      if (d > maxStep) maxStep = d;
    }
    expect(outL.some((v) => Math.abs(v) > 0.2)).toBe(true);
    expect(maxStep).toBeLessThan(0.08);

    // Push a 110ms burst; soft clock catchup must drain gently instead of triggering >0.08 click jump
    pushMs(110);
    const prevLast = outL[outL.length - 1];
    ring.pull(outL, outR);
    expect(Math.abs(outL[0] - prevLast)).toBeLessThan(0.08);
  });

  it("mounts continuous ScriptProcessorNode with active dummy oscillator on plain HTTP LAN", () => {
    const origAudioCtx = window.AudioContext;
    const origWs = globalThis.WebSocket;
    let procInputs = -1;
    let procOutputs = -1;
    let oscStarted = false;
    const createdNodes: Array<{ disconnect: ReturnType<typeof vi.fn> }> = [];

    class MockWebSocket {
      static OPEN = 1;
      readyState = 1;
      binaryType = "blob";
      constructor(_url: string) {}
      send() {}
      close() {}
    }

    class MockAudioCtx {
      sampleRate = 48000;
      state = "running";
      destination = {};
      createBuffer() {
        return { getChannelData: () => new Float32Array(1), duration: 0.01 };
      }
      createBufferSource() {
        return { buffer: null, connect: vi.fn(), start: vi.fn() };
      }
      createOscillator() {
        const node = { connect: vi.fn(), start: vi.fn(() => { oscStarted = true; }), stop: vi.fn(), disconnect: vi.fn() };
        createdNodes.push(node);
        return node;
      }
      createGain() {
        const node = { gain: { value: 1 }, connect: vi.fn(), disconnect: vi.fn() };
        createdNodes.push(node);
        return node;
      }
      createScriptProcessor(_bufSize: number, inCh: number, outCh: number) {
        procInputs = inCh;
        procOutputs = outCh;
        const node = { onaudioprocess: null, connect: vi.fn(), disconnect: vi.fn() };
        createdNodes.push(node);
        return node;
      }
      resume = vi.fn().mockResolvedValue(undefined);
      close = vi.fn().mockResolvedValue(undefined);
    }

    globalThis.WebSocket = MockWebSocket as unknown as typeof WebSocket;
    window.AudioContext = MockAudioCtx as unknown as typeof AudioContext;

    try {
      render(<App />);
      fireEvent.click(screen.getByRole("button", { name: /Ses Köprüsü|Audio Bridge/i }));
      expect(procInputs).toBe(1);
      expect(procOutputs).toBe(2);
      expect(oscStarted).toBe(true);
    } finally {
      window.AudioContext = origAudioCtx;
      globalThis.WebSocket = origWs;
    }
  });
});
