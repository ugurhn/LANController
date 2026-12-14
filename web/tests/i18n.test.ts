import { describe, it, expect } from "vitest";
import { detectLocale, translations } from "../src/i18n";

describe("PWA Localization", () => {
  it("auto-detects Turkish vs global English fallback", () => {
    expect(detectLocale("tr-TR")).toBe("tr");
    expect(detectLocale("tr")).toBe("tr");
    expect(detectLocale("en-US")).toBe("en");
    expect(detectLocale("ja-JP")).toBe("en");
  });

  it("keeps identical translation keys across tr and en", () => {
    const trKeys = Object.keys(translations.tr).sort();
    const enKeys = Object.keys(translations.en).sort();
    expect(enKeys).toEqual(trKeys);
  });
});
