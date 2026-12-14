import { useEffect, useState } from "react";
import {
  ArrowsClockwise,
  Browsers,
  CaretDown,
  CaretRight,
  Desktop,
  Eye,
  EyeSlash,
  Plus,
  ShieldCheck,
  SpeakerHigh,
  SpeakerSlash,
  X,
} from "@phosphor-icons/react";
import { getDict, type Locale } from "../i18n";
import type { BrowserTab, WindowInfo } from "../types/protocol";

export function TabsView({
  tabs,
  windows,
  popupCount,
  showOperaTabs,
  showDesktopWindows,
  onToggleShowOpera,
  onToggleShowDesktop,
  send,
  locale,
}: {
  tabs: BrowserTab[];
  windows: WindowInfo[];
  popupCount: number;
  showOperaTabs: boolean;
  showDesktopWindows: boolean;
  onToggleShowOpera: () => void;
  onToggleShowDesktop: () => void;
  send: (type: string, payload?: Record<string, unknown>) => void;
  locale?: Locale;
}) {
  const t = getDict(locale);
  const [urlInput, setUrlInput] = useState("");
  const [guardOn, setGuardOn] = useState(false);
  const [operaCollapsed, setOperaCollapsed] = useState(false);
  const [desktopCollapsed, setDesktopCollapsed] = useState(false);

  useEffect(() => {
    send("system:windows_list");
  }, [send]);

  const openUrl = () => {
    if (!urlInput.trim()) return;
    send("tabs:open", { url: urlInput.trim() });
    setUrlInput("");
  };

  const toggleGuard = () => {
    const next = !guardOn;
    setGuardOn(next);
    send("browser:popup_guard", { enabled: next });
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="rounded-3xl bg-[#0C0C0D] border border-white/10 p-3 flex flex-col gap-3">
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setOperaCollapsed((c) => !c)}
            className="min-h-[40px] flex items-center gap-2 text-sm font-semibold text-slate-100 flex-1 text-left"
          >
            {operaCollapsed ? <CaretRight size={16} /> : <CaretDown size={16} />}
            <Browsers size={18} className="text-[#E11D48]" />
            <span>{t.operaSectionTitle}</span>
            <span className="text-xs text-slate-400 tabular-mono">({tabs.length})</span>
          </button>
          <button
            type="button"
            aria-label={showOperaTabs ? t.hideList : t.showList}
            onClick={onToggleShowOpera}
            className="min-w-[40px] min-h-[40px] rounded-xl bg-[#181818] text-slate-300 flex items-center justify-center"
          >
            {showOperaTabs ? <Eye size={16} /> : <EyeSlash size={16} className="text-slate-500" />}
          </button>
        </div>

        {showOperaTabs && !operaCollapsed ? (
          <div className="flex flex-col gap-2.5">
            <div className="flex gap-2">
              <input
                value={urlInput}
                onChange={(e) => setUrlInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") openUrl();
                }}
                placeholder={t.urlPlaceholder}
                className="flex-1 min-h-[44px] px-3 rounded-xl bg-[#181818] border border-white/5 text-sm"
              />
              <button
                type="button"
                aria-label={t.openNewTab}
                onClick={openUrl}
                className="min-w-[44px] min-h-[44px] rounded-xl bg-[#E11D48] text-white flex items-center justify-center"
              >
                <Plus size={20} />
              </button>
            </div>

            <button
              type="button"
              onClick={toggleGuard}
              className={`min-h-[42px] px-3 rounded-xl flex items-center justify-between text-xs font-medium border ${
                guardOn
                  ? "bg-rose-950/50 border-[#E11D48] text-rose-200"
                  : "bg-[#181818] border-white/5 text-slate-300"
              }`}
            >
              <span className="flex items-center gap-2">
                <ShieldCheck size={16} /> {t.popupGuard}
              </span>
              <span>{guardOn ? t.on : t.off}</span>
            </button>

            {popupCount > 0 && (
              <button
                type="button"
                onClick={() => send("tabs:close_popup")}
                className="min-h-[42px] rounded-xl bg-[#181818] border border-rose-500/40 text-rose-300 text-xs"
              >
                {t.closeLastPopup} ({popupCount})
              </button>
            )}

            <div className="flex flex-col gap-2">
              {tabs.map((tab) => (
                <div
                  key={tab.id}
                  className={`rounded-2xl p-2.5 border flex items-center gap-2 ${
                    tab.active ? "bg-[#181818] border-[#E11D48]/60" : "bg-black/50 border-white/5"
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => send("tabs:switch", { tabId: tab.id })}
                    className="flex-1 min-h-[44px] text-left min-w-0"
                  >
                    <div className="text-sm font-medium text-slate-100 truncate">{tab.title}</div>
                    <div className="text-xs text-slate-400 truncate">{tab.url}</div>
                  </button>
                  <button
                    type="button"
                    aria-label={t.tabMute}
                    onClick={() => send("tabs:mute", { tabId: tab.id })}
                    className={`min-w-[40px] min-h-[40px] rounded-xl flex items-center justify-center ${
                      tab.audible ? "text-rose-400 bg-rose-950/40" : "text-slate-400 bg-[#181818]"
                    }`}
                  >
                    {tab.muted ? <SpeakerSlash size={18} /> : <SpeakerHigh size={18} />}
                  </button>
                  <button
                    type="button"
                    aria-label={t.tabClose}
                    onClick={() => send("tabs:close", { tabId: tab.id })}
                    className="min-w-[40px] min-h-[40px] rounded-xl bg-[#181818] text-slate-300 flex items-center justify-center"
                  >
                    <X size={18} />
                  </button>
                </div>
              ))}
            </div>
          </div>
        ) : (
          !showOperaTabs && <span className="text-xs text-slate-500 px-1">{t.hiddenNotice}</span>
        )}
      </div>

      <div className="rounded-3xl bg-[#0C0C0D] border border-white/10 p-3 flex flex-col gap-3">
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setDesktopCollapsed((c) => !c)}
            className="min-h-[40px] flex items-center gap-2 text-sm font-semibold text-slate-100 flex-1 text-left"
          >
            {desktopCollapsed ? <CaretRight size={16} /> : <CaretDown size={16} />}
            <Desktop size={18} className="text-slate-300" />
            <span>{t.desktopSectionTitle}</span>
            <span className="text-xs text-slate-400 tabular-mono">({windows.length})</span>
          </button>
          <button
            type="button"
            aria-label={t.refreshWindows}
            onClick={() => send("system:windows_list")}
            className="min-w-[40px] min-h-[40px] rounded-xl bg-[#181818] text-slate-300 flex items-center justify-center"
          >
            <ArrowsClockwise size={16} />
          </button>
          <button
            type="button"
            aria-label={showDesktopWindows ? t.hideList : t.showList}
            onClick={onToggleShowDesktop}
            className="min-w-[40px] min-h-[40px] rounded-xl bg-[#181818] text-slate-300 flex items-center justify-center"
          >
            {showDesktopWindows ? <Eye size={16} /> : <EyeSlash size={16} className="text-slate-500" />}
          </button>
        </div>

        {showDesktopWindows && !desktopCollapsed ? (
          <div className="flex flex-col gap-2">
            {windows.map((w) => (
              <button
                key={w.hwnd}
                type="button"
                onClick={() => send("system:window_focus", { hwnd: w.hwnd })}
                className={`min-h-[44px] px-3 rounded-xl border text-left flex items-center justify-between gap-2 ${
                  w.active ? "bg-[#181818] border-[#E11D48]/60 text-slate-50" : "bg-black/50 border-white/5 text-slate-300"
                }`}
              >
                <span className="text-xs truncate flex-1">{w.title}</span>
                {w.process && <span className="text-[11px] text-slate-500 shrink-0">{w.process}</span>}
              </button>
            ))}
          </div>
        ) : (
          !showDesktopWindows && <span className="text-xs text-slate-500 px-1">{t.hiddenNotice}</span>
        )}
      </div>
    </div>
  );
}
