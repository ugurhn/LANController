import { describe, it, expect } from "vitest";
import { extractStreamingIntelligence } from "../src/content/adapters/streaming_extractor";

describe("Universal Streaming Intelligence Extractor", () => {
  it("extracts episodes, sources, and next/prev episode controls from movie/series DOM", () => {
    document.title = "Breaking Bad 1. Sezon 2. Bölüm İzle | HDFilmCehennemi";
    document.body.innerHTML = `
      <div class="video-sources">
        <button class="active">Türkçe Dublaj</button>
        <button>Altyazılı (Vidmoly)</button>
      </div>
      <div class="episodes-list">
        <a href="/1-sezon-1-bolum">1. Bölüm</a>
        <a href="/1-sezon-2-bolum" class="active">2. Bölüm</a>
        <a href="/1-sezon-3-bolum">3. Bölüm</a>
      </div>
      <a href="/1-sezon-1-bolum">Önceki Bölüm</a>
      <a href="/1-sezon-3-bolum">Sonraki Bölüm</a>
    `;

    const intel = extractStreamingIntelligence(document, "www.hdfilmcehennemi.tv");
    expect(intel.site).toBe("hdfilmcehennemi.tv");
    expect(intel.episodes.length).toBe(3);
    expect(intel.episodes[1].active).toBe(true);
    expect(intel.sources.length).toBe(2);
    expect(intel.sources[1].label).toContain("Altyazılı");
    expect(intel.hasNextEpisode).toBe(true);
    expect(intel.hasPrevEpisode).toBe(true);
  });

  it("extracts YouTube playlist/next controls without polluting episodes from sidebar recommendations", () => {
    document.title = "5. Bölüm - Kurtlar Vadisi - YouTube";
    document.body.innerHTML = `
      <a class="ytp-next-button" href="/watch?v=next">Sonraki</a>
      <div id="related">
        <a href="/watch?v=r1">6. Bölüm Önerilen Video</a>
        <a href="/watch?v=r2">1080p Fragman</a>
      </div>
    `;
    const intel = extractStreamingIntelligence(document, "www.youtube.com");
    expect(intel.site).toBe("youtube.com");
    expect(intel.hasNextEpisode).toBe(true);
    expect(intel.episodes).toEqual([]);
    expect(intel.sources).toEqual([]);
  });
});
