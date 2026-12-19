import type { CSSProperties } from "react";
import { X } from "@phosphor-icons/react";
import { getDict, LOCALE_LABELS, SUPPORTED_LOCALES, type Locale } from "../i18n";

function SwitchRow({
  label,
  checked,
  onToggle,
}: {
  label: string;
  checked: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={checked}
      onClick={onToggle}
      className="min-h-[50px] px-4 rounded-2xl lc-surface flex items-center justify-between gap-3 text-sm text-slate-100 active:bg-[#222226]"
    >
      <span className="text-left">{label}</span>
      <span
        aria-hidden="true"
        className={`relative w-11 h-6 rounded-full shrink-0 border transition-colors ${
          checked ? "bg-[#E11D48] border-[#E11D48]" : "bg-black/60 border-white/15"
        }`}
      >
        <span
          className={`block w-4 h-4 rounded-full bg-white absolute top-[3px] transition-transform ${
            checked ? "translate-x-[22px]" : "translate-x-[3px]"
          }`}
        />
      </span>
    </button>
  );
}

export function SettingsModal({
  open,
  onClose,
  sensitivity,
  onChangeSensitivity,
  showOperaTabs,
  showDesktopWindows,
  onToggleShowOpera,
  onToggleShowDesktop,
  locale,
  onToggleLocale,
  onSelectLocale,
}: {
  open: boolean;
  onClose: () => void;
  sensitivity: number;
  onChangeSensitivity: (val: number) => void;
  showOperaTabs: boolean;
  showDesktopWindows: boolean;
  onToggleShowOpera: () => void;
  onToggleShowDesktop: () => void;
  locale: Locale;
  onToggleLocale: () => void;
  onSelectLocale?: (loc: Locale) => void;
}) {
  if (!open) return null;
  const t = getDict(locale);
  const sensPct = ((sensitivity - 0.5) / 3.5) * 100;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-end justify-center"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t.settingsTitle}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-2xl bg-[#0C0C0E] border-t border-white/12 rounded-t-3xl p-5 pt-3 safe-bottom flex flex-col gap-3.5"
      >
        <div className="w-10 h-1 rounded-full bg-white/20 mx-auto mb-1" aria-hidden="true" />
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold text-slate-50">{t.settingsTitle}</h2>
          <button
            type="button"
            aria-label={t.close}
            onClick={onClose}
            className="min-w-[44px] min-h-[44px] rounded-full lc-surface flex items-center justify-center text-slate-200 active:bg-[#222226]"
          >
            <X size={20} aria-hidden="true" />
          </button>
        </div>

        <div className="rounded-2xl lc-surface p-4 flex flex-col gap-1.5">
          <div className="flex justify-between items-center text-sm">
            <label htmlFor="lc-sens-slider" className="text-slate-100 font-medium">
              {t.trackpadSensitivity}
            </label>
            <span className="text-xs font-semibold text-rose-400 tabular-mono">{sensitivity.toFixed(1)}x</span>
          </div>
          <input
            id="lc-sens-slider"
            aria-label={t.trackpadSensitivity}
            type="range"
            min={0.5}
            max={4.0}
            step={0.1}
            value={sensitivity}
            onChange={(e) => onChangeSensitivity(Number(e.target.value))}
            style={{ "--range-pct": `${sensPct}%` } as CSSProperties}
            className="lc-range"
          />
        </div>

        <SwitchRow label={t.showOperaTabs} checked={showOperaTabs} onToggle={onToggleShowOpera} />
        <SwitchRow label={t.showDesktopWindows} checked={showDesktopWindows} onToggle={onToggleShowDesktop} />

        {onSelectLocale ? (
          <div className="rounded-2xl lc-surface p-4 flex flex-col gap-2.5">
            <span className="text-sm text-slate-100 font-medium">{t.languageLabel}</span>
            <div className="grid grid-cols-4 gap-2">
              {SUPPORTED_LOCALES.map((code) => (
                <button
                  key={code}
                  type="button"
                  aria-label={LOCALE_LABELS[code]}
                  aria-pressed={locale === code}
                  onClick={() => onSelectLocale(code)}
                  className={`min-h-[44px] px-2 rounded-xl text-xs font-semibold border ${
                    locale === code
                      ? "bg-[#E11D48] border-[#E11D48] text-white"
                      : "bg-black/45 border-white/10 text-slate-200 active:bg-[#222226]"
                  }`}
                >
                  {code.toUpperCase()}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <button
            type="button"
            onClick={onToggleLocale}
            className="min-h-[50px] px-4 rounded-2xl lc-surface flex items-center justify-between text-sm text-slate-100 active:bg-[#222226]"
          >
            <span>{t.languageLabel}</span>
            <span className="px-2.5 py-1 rounded-lg bg-[#E11D48]/15 border border-[#E11D48]/40 text-xs font-semibold text-rose-300 tabular-mono">
              {locale.toUpperCase()}
            </span>
          </button>
        )}
      </div>
    </div>
  );
}
