import { describe, it, expect } from "vitest";
import { DEFAULT_LOCALE, detectLocale, getNextLocale, SUPPORTED_LOCALES, translations } from "../src/i18n";

describe("PWA Localization", () => {
  it("matches supported BCP-47 locales with English fallback", () => {
    expect(DEFAULT_LOCALE).toBe("en");
    expect(detectLocale("tr-TR")).toBe("tr");
    expect(detectLocale("de-DE")).toBe("de");
    expect(detectLocale("es-MX")).toBe("es");
    expect(detectLocale("fr-CA")).toBe("fr");
    expect(detectLocale("ru-RU")).toBe("ru");
    expect(detectLocale("pt-BR")).toBe("pt");
    expect(detectLocale("ja-JP")).toBe("ja");
    expect(detectLocale("ko-KR")).toBe("en");
    expect(detectLocale(["pl-PL", "tr-TR"])).toBe("tr");
    expect(detectLocale(["ar-EG", "ko-KR"])).toBe("en");
  });

  it("cycles through all registered locales", () => {
    const seen = new Set<string>();
    let cur = DEFAULT_LOCALE;
    for (let i = 0; i < SUPPORTED_LOCALES.length; i++) {
      seen.add(cur);
      cur = getNextLocale(cur);
    }
    expect(seen.size).toBe(SUPPORTED_LOCALES.length);
    expect(cur).toBe(DEFAULT_LOCALE);
  });

  it("keeps identical translation keys across all registered locales", () => {
    const baseKeys = Object.keys(translations[DEFAULT_LOCALE]).sort();
    for (const loc of SUPPORTED_LOCALES) {
      expect(Object.keys(translations[loc]).sort()).toEqual(baseKeys);
    }
  });
});
