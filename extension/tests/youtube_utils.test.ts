import { describe, it, expect } from "vitest";
import { buildYouTubeQualities, resolveYouTubeQualityTarget } from "../src/content/youtube_utils";

describe("YouTube Quality Mapping", () => {
  it("maps 480p label to YouTube internal 'large' level", () => {
    const levels = ["hd1080", "hd720", "large", "medium", "small", "tiny", "auto"];
    const labels = ["1080p", "720p", "480p", "360p", "240p", "144p", "auto"];

    const list = buildYouTubeQualities(levels, labels, "hd1080", "1080p");
    const q480 = list.find((q) => q.label === "480p");
    expect(q480).toBeDefined();
    expect(q480?.id).toBe("ytq-large::480p");
    expect(q480?.active).toBe(false);

    const target = resolveYouTubeQualityTarget(q480!.id);
    expect(target).toEqual({ level: "large", label: "480p" });
  });

  it("falls back to label lookup table if levels array is unavailable", () => {
    const list = buildYouTubeQualities([], ["1080p", "480p"], "", "1080p");
    expect(list[1].id).toBe("ytq-large::480p");
    expect(resolveYouTubeQualityTarget("ytq-480p")).toEqual({ level: "large", label: "480p" });
  });
});
