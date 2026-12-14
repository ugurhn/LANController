import { describe, it, expect } from "vitest";
import { findDeepMediaElements, pickPrimaryVideoInFrame } from "../src/content/media_utils";

describe("Frame Media Discovery", () => {
  it("discovers video inside open Shadow DOM", () => {
    const host = document.createElement("div");
    const shadow = host.attachShadow({ mode: "open" });
    const v = document.createElement("video");
    shadow.appendChild(v);
    document.body.appendChild(host);

    const found = findDeepMediaElements(document);
    expect(found).toContain(v);
    host.remove();
  });

  it("chooses largest video element in the frame", () => {
    const small = document.createElement("video");
    small.getBoundingClientRect = () => ({
      width: 20,
      height: 20,
      top: 0,
      left: 0,
      right: 20,
      bottom: 20,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });
    const big = document.createElement("video");
    big.getBoundingClientRect = () => ({
      width: 800,
      height: 450,
      top: 0,
      left: 0,
      right: 800,
      bottom: 450,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });

    expect(pickPrimaryVideoInFrame([small, big])).toBe(big);
  });
});
