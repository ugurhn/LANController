import { useEffect, useState } from "react";
import {
  ArrowsClockwise,
  Browsers,
  CaretDown,
  CaretRight,
  Desktop,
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
  send,
  locale,
}: {
  tabs: BrowserTab[];
  windows: WindowInfo[];
  popupCount: number;
  showOperaTabs: boolean;
  showDesktopWindows: boolean;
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
      {showOperaTabs && (
        <section className="lc-card p-3.5 flex flex-col gap-3">
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => send("system:focus_opera")}
              className="min-h-[44px] px-2 rounded-xl flex items-center gap-2 text-sm font-semibold text-slate-100 flex-1 min-w-0 text-left active:bg-[#161618]"
            >
              <Browsers size={18} className="text-[#E11D48] shrink-0" aria-hidden="true" />
              <span className="truncate">{t.operaSectionTitle}</span>
              <span className="px-2 py-0.5 rounded-full bg-[#161618] border border-white/10 text-[11px] text-slate-300 tabular-mono shrink-0">
                {tabs.length}
              </span>
            </button>
            <button
              type="button"
              aria-expanded={!operaCollapsed}
              aria-label={operaCollapsed ? t.expandList : t.collapseList}
              onClick={() => setOperaCollapsed((c) => !c)}
              className="min-w-[44px] min-h-[44px] rounded-xl lc-surface text-slate-200 flex items-center justify-center shrink-0 active:bg-[#222226]"
            >
              {operaCollapsed ? <CaretRight size={16} aria-hidden="true" /> : <CaretDown size={16} aria-hidden="true" />}
            </button>
          </div>

          {!operaCollapsed && (
            <div className="flex flex-col gap-2.5">
              <div className="flex gap-2">
                <input
                  value={urlInput}
                  aria-label={t.urlPlaceholder}
                  onChange={(e) => setUrlInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") openUrl();
                  }}
                  placeholder={t.urlPlaceholder}
                  className="flex-1 min-h-[44px] px-3.5 rounded-xl bg-[#161618] border border-white/10 focus:border-[#E11D48] text-sm text-slate-50 placeholder:text-slate-500"
                />
                <button
                  type="button"
                  aria-label={t.openNewTab}
                  disabled={!urlInput.trim()}
                  onClick={openUrl}
                  className="min-w-[44px] min-h-[44px] rounded-xl bg-[#E11D48] hover:bg-[#be123c] active:bg-[#9f1239] disabled:opacity-45 text-white flex items-center justify-center shrink-0"
                >
                  <Plus size={20} aria-hidden="true" />
                </button>
              </div>

              <button
                type="button"
                aria-pressed={guardOn}
                onClick={toggleGuard}
                className={`min-h-[44px] px-3.5 rounded-xl flex items-center justify-between text-xs font-medium border ${
                  guardOn
                    ? "bg-rose-950/45 border-[#E11D48]/60 text-rose-100"
                    : "bg-[#161618] border-white/10 text-slate-200 active:bg-[#222226]"
                }`}
              >
                <span className="flex items-center gap-2">
                  <ShieldCheck size={16} aria-hidden="true" /> {t.popupGuard}
                </span>
                <span
                  className={`px-2 py-0.5 rounded-md text-[10px] font-semibold tabular-mono ${
                    guardOn ? "bg-[#E11D48] text-white" : "bg-black/40 text-slate-400"
                  }`}
                >
                  {guardOn ? t.on : t.off}
                </span>
              </button>

              {popupCount > 0 && (
                <button
                  type="button"
                  onClick={() => send("tabs:close_popup")}
                  className="min-h-[44px] rounded-xl bg-rose-950/35 border border-rose-500/40 text-rose-200 text-xs font-medium active:bg-rose-950/55"
                >
                  {t.closeLastPopup} ({popupCount})
                </button>
              )}

              {tabs.length === 0 ? (
                <div className="rounded-2xl bg-black/40 border border-dashed border-white/10 px-4 py-6 text-center text-xs text-slate-400">
                  {t.noTabsYet}
                </div>
              ) : (
                <div className="flex flex-col gap-2">
                  {tabs.map((tab) => (
                    <div
                      key={tab.id}
                      className={`rounded-2xl p-2.5 border flex items-center gap-2 ${
                        tab.active
                          ? "bg-[#161618] border-[#E11D48]/55 border-l-2 border-l-[#E11D48]"
                          : "bg-black/45 border-white/8"
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => send("tabs:switch", { tabId: tab.id })}
                        className="flex-1 min-h-[44px] px-1 text-left min-w-0"
                      >
                        <div className="text-sm font-medium text-slate-100 truncate">{tab.title}</div>
                        <div className="text-xs text-slate-400 truncate">{tab.url}</div>
                      </button>
                      <button
                        type="button"
                        aria-label={t.tabMute}
                        aria-pressed={tab.muted}
                        onClick={() => send("tabs:mute", { tabId: tab.id })}
                        className={`min-w-[44px] min-h-[44px] rounded-xl flex items-center justify-center shrink-0 border ${
                          tab.audible
                            ? "text-rose-300 bg-rose-950/45 border-rose-500/40"
                            : "text-slate-300 bg-[#161618] border-white/10 active:bg-[#222226]"
                        }`}
                      >
                        {tab.muted ? (
                          <SpeakerSlash size={18} aria-hidden="true" />
                        ) : (
                          <SpeakerHigh size={18} aria-hidden="true" />
                        )}
                      </button>
                      <button
                        type="button"
                        aria-label={t.tabClose}
                        onClick={() => send("tabs:close", { tabId: tab.id })}
                        className="min-w-[44px] min-h-[44px] rounded-xl lc-surface text-slate-200 flex items-center justify-center shrink-0 active:bg-[#222226]"
                      >
                        <X size={18} aria-hidden="true" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </section>
      )}

      {showDesktopWindows && (
        <section className="lc-card p-3.5 flex flex-col gap-3">
          <div className="flex items-center justify-between gap-2">
            <div className="min-h-[44px] px-2 flex items-center gap-2 text-sm font-semibold text-slate-100 flex-1 min-w-0">
              <Desktop size={18} className="text-slate-300 shrink-0" aria-hidden="true" />
              <span className="truncate">{t.desktopSectionTitle}</span>
              <span className="px-2 py-0.5 rounded-full bg-[#161618] border border-white/10 text-[11px] text-slate-300 tabular-mono shrink-0">
                {windows.length}
              </span>
            </div>
            <button
              type="button"
              aria-label={t.refreshWindows}
              onClick={() => send("system:windows_list")}
              className="min-w-[44px] min-h-[44px] rounded-xl lc-surface text-slate-200 flex items-center justify-center shrink-0 active:bg-[#222226]"
            >
              <ArrowsClockwise size={16} aria-hidden="true" />
            </button>
            <button
              type="button"
              aria-expanded={!desktopCollapsed}
              aria-label={desktopCollapsed ? t.expandList : t.collapseList}
              onClick={() => setDesktopCollapsed((c) => !c)}
              className="min-w-[44px] min-h-[44px] rounded-xl lc-surface text-slate-200 flex items-center justify-center shrink-0 active:bg-[#222226]"
            >
              {desktopCollapsed ? (
                <CaretRight size={16} aria-hidden="true" />
              ) : (
                <CaretDown size={16} aria-hidden="true" />
              )}
            </button>
          </div>

          {!desktopCollapsed &&
            (windows.length === 0 ? (
              <div className="rounded-2xl bg-black/40 border border-dashed border-white/10 px-4 py-6 text-center text-xs text-slate-400">
                {t.noWindowsYet}
              </div>
            ) : (
              <div className="flex flex-col gap-2">
                {windows.map((w) => (
                  <button
                    key={w.hwnd}
                    type="button"
                    onClick={() => send("system:window_focus", { hwnd: w.hwnd })}
                    className={`min-h-[46px] px-3.5 rounded-xl border text-left flex items-center justify-between gap-2.5 ${
                      w.active
                        ? "bg-[#161618] border-[#E11D48]/55 border-l-2 border-l-[#E11D48] text-slate-50"
                        : "bg-black/45 border-white/8 text-slate-200 active:bg-[#161618]"
                    }`}
                  >
                    <span className="text-xs font-medium truncate flex-1">{w.title}</span>
                    {w.process && (
                      <span className="text-[11px] text-slate-400 shrink-0">{w.process}</span>
                    )}
                  </button>
                ))}
              </div>
            ))}
        </section>
      )}
    </div>
  );
}
