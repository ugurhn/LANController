import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { decodeAudioChunkToChannels, encodeUlawSample } from "../src/hooks/useAudioBridge";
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
});
