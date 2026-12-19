import { de } from "./de";
import { en, type TranslationDict, type TranslationKey } from "./en";
import { es } from "./es";
import { fr } from "./fr";
import { ja } from "./ja";
import { pt } from "./pt";
import { ru } from "./ru";
import { tr } from "./tr";

export const translations = { en, tr, de, es, fr, ru, pt, ja } as const;
export type Locale = keyof typeof translations;
export const SUPPORTED_LOCALES = Object.keys(translations) as Locale[];
export const DEFAULT_LOCALE: Locale = "en";
export const LANG_STORAGE_KEY = "lc_lang";

export const LOCALE_LABELS: Record<Locale, string> = {
  en: "English",
  tr: "Türkçe",
  de: "Deutsch",
  es: "Español",
  fr: "Français",
  ru: "Русский",
  pt: "Português",
  ja: "日本語",
};

export type { TranslationDict, TranslationKey };

function isSupportedLocale(code: string): code is Locale {
  return Object.prototype.hasOwnProperty.call(translations, code);
}

function normalizeTag(tag: string): string {
  return tag.trim().toLowerCase().split(/[-_]/)[0] ?? "";
}

export function detectLocale(preferred?: string | readonly string[]): Locale {
  const candidates: readonly string[] =
    typeof preferred === "string"
      ? [preferred]
      : Array.isArray(preferred)
        ? preferred
        : typeof navigator !== "undefined"
          ? navigator.languages && navigator.languages.length > 0
            ? navigator.languages
            : [navigator.language]
          : [];

  for (const tag of candidates) {
    const primary = normalizeTag(tag);
    if (isSupportedLocale(primary)) {
      return primary;
    }
  }
  return DEFAULT_LOCALE;
}

export function getActiveLocale(): Locale {
  try {
    const saved = localStorage.getItem(LANG_STORAGE_KEY);
    if (saved && isSupportedLocale(saved)) {
      return saved;
    }
  } catch {
    // Ignore storage access errors
  }
  return detectLocale();
}

export function getNextLocale(current: Locale): Locale {
  const idx = SUPPORTED_LOCALES.indexOf(current);
  return SUPPORTED_LOCALES[(idx + 1) % SUPPORTED_LOCALES.length] ?? DEFAULT_LOCALE;
}

export function getDict(locale?: Locale): TranslationDict {
  const loc = locale ?? getActiveLocale();
  return translations[loc] ?? translations[DEFAULT_LOCALE];
}
