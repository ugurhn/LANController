import { describe, it, expect } from "vitest";
import { pickBestCandidate, scoreCandidate } from "../src/background/arbitrator";
import { PopupTracker } from "../src/background/tabs";
import type { FrameMediaCandidate } from "../src/shared/protocol";

const base = (overrides: Partial<FrameMediaCandidate>): FrameMediaCandidate => ({
  tabId: 1,
  frameId: 0,
  frameUrl: "https://embed.example/v",
  title: "Film",
  site: "example",
  paused: true,
  currentTime: 0,
  duration: 0,
  playbackRate: 1,
  volume: 1,
  muted: false,
  canSeek: true,
  area: 0,
  readyState: 4,
  skipAdAvailable: false,
  subtitles: [],
  qualities: [],
  chapters: [],
  playerKind: "html5",
  updatedAt: 1000,
  ...overrides,
});

describe("Player Arbitrator & PopupTracker", () => {
  it("picks the main movie iframe over a muted 15s ad or 1px tracker", () => {
    const tracker = base({ frameId: 1, area: 1, duration: 10, muted: true, paused: false });
    const ad = base({ frameId: 2, area: 300 * 200, duration: 15, paused: false });
    const movie = base({ frameId: 3, area: 1280 * 720, duration: 5400, paused: false, currentTime: 400 });

    expect(scoreCandidate(movie, 1, new Set([1]))).toBeGreaterThan(scoreCandidate(ad, 1, new Set([1])));
    expect(scoreCandidate(ad, 1, new Set([1]))).toBeGreaterThan(scoreCandidate(tracker, 1, new Set([1])));

    const winner = pickBestCandidate([tracker, ad, movie], 1, new Set([1]));
    expect(winner?.frameId).toBe(3);
  });

  it("tracks popup tabs spawned from an active tab", () => {
    const popups = new PopupTracker();
    popups.onTabCreated({ id: 99, openerTabId: 10 });
    expect(popups.hasPopup(99)).toBe(true);
    expect(popups.count()).toBe(1);
    expect(popups.popLastPopup()).toBe(99);
    expect(popups.popLastPopup()).toBeNull();
  });
});
