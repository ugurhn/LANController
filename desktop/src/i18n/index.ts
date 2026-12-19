import { de } from "./de";
import { en, type DesktopMessages, type DesktopMessageKey } from "./en";
import { es } from "./es";
import { fr } from "./fr";
import { ja } from "./ja";
import { pt } from "./pt";
import { ru } from "./ru";
import { tr } from "./tr";

export const desktopTranslations = { en, tr, de, es, fr, ru, pt, ja } as const;
export type Locale = keyof typeof desktopTranslations;
export const SUPPORTED_LOCALES = Object.keys(desktopTranslations) as Locale[];
export const DEFAULT_LOCALE: Locale = "en";
export const DESKTOP_LANG_STORAGE_KEY = "lc_desktop_lang";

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

export type { DesktopMessages, DesktopMessageKey };

function isSupportedLocale(code: string): code is Locale {
  return Object.prototype.hasOwnProperty.call(desktopTranslations, code);
}

function normalizeTag(tag: string): string {
  return tag.trim().toLowerCase().split(/[-_]/)[0] ?? "";
}

export function detectDesktopLocale(preferred?: string | readonly string[]): Locale {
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

export function getActiveDesktopLocale(): Locale {
  try {
    const saved = localStorage.getItem(DESKTOP_LANG_STORAGE_KEY);
    if (saved && isSupportedLocale(saved)) {
      return saved;
    }
  } catch {
    // Ignore storage access errors
  }
  return detectDesktopLocale();
}

export function getDesktopDict(locale: Locale): DesktopMessages {
  return desktopTranslations[locale] ?? desktopTranslations[DEFAULT_LOCALE];
}
