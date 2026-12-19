import { describe, it, expect } from "vitest";
import { extractStreamingIntelligence } from "../src/content/adapters/streaming_extractor";

describe("Universal Streaming Intelligence Extractor", () => {
  it("extracts episodes, sources, and next/prev controls across generic multi-language DOMs", () => {
    document.title = "Sample Series - Season 1 Episode 2";
    document.body.innerHTML = `
      <div class="video-sources">
        <button class="active">Subbed (Server 1)</button>
        <button>Dubbed 1080p</button>
      </div>
      <div class="episodes-list">
        <a href="/s1/ep1">Episode 1</a>
        <a href="/s1/ep2" class="active">Episode 2</a>
        <a href="/s1/ep3">Episode 3</a>
      </div>
      <a href="/s1/ep1">Previous Episode</a>
      <a href="/s1/ep3">Next Episode</a>
    `;

    const intel = extractStreamingIntelligence(document, "www.stream.example.test");
    expect(intel.site).toBe("stream.example.test");
    expect(intel.episodes.length).toBe(3);
    expect(intel.episodes[1].active).toBe(true);
    expect(intel.sources.length).toBe(2);
    expect(intel.sources[1].label).toContain("1080p");
    expect(intel.hasNextEpisode).toBe(true);
    expect(intel.hasPrevEpisode).toBe(true);
  });

  it("supports localized episode and navigation labels (e.g. German, Japanese, Turkish)", () => {
    document.body.innerHTML = `
      <a href="/ep1">Folge 1</a>
      <a href="/ep2" class="selected">第2話</a>
      <a href="/ep3">3. Bölüm</a>
      <button>Untertitel</button>
      <a href="/prev">前の話</a>
      <a href="/next">Nächste Folge</a>
    `;
    const intel = extractStreamingIntelligence(document, "player.example.test");
    expect(intel.episodes.length).toBe(3);
    expect(intel.episodes[1].active).toBe(true);
    expect(intel.sources.length).toBe(1);
    expect(intel.hasPrevEpisode).toBe(true);
    expect(intel.hasNextEpisode).toBe(true);
  });

  it("extracts YouTube playlist/next controls without polluting episodes from sidebar recommendations", () => {
    document.title = "Episode 5 - Sample Channel - YouTube";
    document.body.innerHTML = `
      <a class="ytp-next-button" href="/watch?v=next">Next</a>
      <div id="related">
        <a href="/watch?v=r1">Episode 6 Recommended</a>
        <a href="/watch?v=r2">1080p Trailer</a>
      </div>
    `;
    const intel = extractStreamingIntelligence(document, "www.youtube.com");
    expect(intel.site).toBe("youtube.com");
    expect(intel.hasNextEpisode).toBe(true);
    expect(intel.episodes).toEqual([]);
    expect(intel.sources).toEqual([]);
  });
});
