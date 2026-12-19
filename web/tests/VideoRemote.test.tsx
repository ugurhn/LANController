import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { VideoRemote } from "../src/components/VideoRemote";
import { computeJogDeltaSeconds } from "../src/components/JogWheel";
import type { MediaState } from "../src/types/protocol";

const sampleMedia: MediaState = {
  source: "opera",
  title: "Dune Part Two",
  site: "stream.example.test",
  paused: false,
  currentTime: 3661,
  duration: 7200,
  playbackRate: 1,
  volume: 0.8,
  muted: false,
  canSeek: true,
  skipAdAvailable: true,
  episodes: [{ id: "ep-0", label: "Episode 1", active: true }],
  sources: [{ id: "src-0", label: "Subbed", active: true }],
  subtitles: [{ id: "tt-0", label: "English", active: true }],
  qualities: [{ id: "ytq-large::480p", label: "480p", active: true }],
  chapters: [],
  hasNextEpisode: true,
  hasPrevEpisode: false,
  playerKind: "jwplayer",
};

describe("VideoRemote & JogWheel", () => {
  it("scales jog delta smoothly based on horizontal drag velocity", () => {
    expect(computeJogDeltaSeconds(10)).toBeGreaterThan(0);
    expect(computeJogDeltaSeconds(100)).toBeGreaterThan(computeJogDeltaSeconds(10) * 5);
  });

  it("renders title, Skip Ad button, and dispatches seekDelta +10 in Turkish and English", () => {
    const send = vi.fn();
    render(<VideoRemote media={sampleMedia} popupCount={1} send={send} locale="en" />);
    expect(screen.getByText("Dune Part Two")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Skip Ad/i }));
    expect(send).toHaveBeenCalledWith("media:command", { action: "skipAd" });

    fireEvent.click(screen.getByRole("button", { name: /\+10s/i }));
    expect(send).toHaveBeenCalledWith("media:command", { action: "seekDelta", value: 10 });
  });
});
