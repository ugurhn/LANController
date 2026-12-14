import { X } from "@phosphor-icons/react";
import { getDict, type Locale } from "../i18n";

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
}) {
  if (!open) return null;
  const t = getDict(locale);

  return (
    <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-end">
      <div className="w-full bg-[#0C0C0D] border-t border-white/10 rounded-t-3xl p-5 safe-bottom flex flex-col gap-4">
        <div className="flex items-center justify-between">
          <h3 className="text-base font-semibold text-slate-50">{t.settingsTitle}</h3>
          <button
            type="button"
            aria-label={t.close}
            onClick={onClose}
            className="min-w-[44px] min-h-[44px] rounded-full bg-[#181818] flex items-center justify-center"
          >
            <X size={20} />
          </button>
        </div>

        <div className="flex flex-col gap-2">
          <div className="flex justify-between items-center text-sm">
            <label htmlFor="lc-sens-slider" className="text-slate-200 font-medium">
              {t.trackpadSensitivity}
            </label>
            <span className="text-xs text-rose-400 tabular-mono">{sensitivity.toFixed(1)}x</span>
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
            className="w-full accent-[#E11D48] h-8"
          />
        </div>

        <button
          type="button"
          onClick={onToggleShowOpera}
          className="min-h-[48px] px-4 rounded-xl bg-[#181818] flex items-center justify-between text-sm"
        >
          <span>{t.showOperaTabs}</span>
          <span className={`text-xs font-semibold ${showOperaTabs ? "text-emerald-400" : "text-slate-500"}`}>
            {showOperaTabs ? t.on : t.off}
          </span>
        </button>

        <button
          type="button"
          onClick={onToggleShowDesktop}
          className="min-h-[48px] px-4 rounded-xl bg-[#181818] flex items-center justify-between text-sm"
        >
          <span>{t.showDesktopWindows}</span>
          <span className={`text-xs font-semibold ${showDesktopWindows ? "text-emerald-400" : "text-slate-500"}`}>
            {showDesktopWindows ? t.on : t.off}
          </span>
        </button>

        <button
          type="button"
          onClick={onToggleLocale}
          className="min-h-[48px] px-4 rounded-xl bg-[#181818] flex items-center justify-between text-sm"
        >
          <span>{t.languageLabel}</span>
          <span className="text-xs font-semibold text-rose-400">{locale.toUpperCase()}</span>
        </button>
      </div>
    </div>
  );
}
