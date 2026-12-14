import { useState } from "react";
import { Plus, ShieldCheck, SpeakerHigh, SpeakerSlash, X } from "@phosphor-icons/react";
import { getDict, type Locale } from "../i18n";
import type { BrowserTab } from "../types/protocol";

export function TabsView({
  tabs,
  popupCount,
  send,
  locale,
}: {
  tabs: BrowserTab[];
  popupCount: number;
  send: (type: string, payload?: Record<string, unknown>) => void;
  locale?: Locale;
}) {
  const t = getDict(locale);
  const [urlInput, setUrlInput] = useState("");
  const [guardOn, setGuardOn] = useState(false);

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
    <div className="flex flex-col gap-3">
      <div className="flex gap-2">
        <input
          value={urlInput}
          onChange={(e) => setUrlInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") openUrl();
          }}
          placeholder={t.urlPlaceholder}
          className="flex-1 min-h-[46px] px-4 rounded-xl bg-[#0C0C0D] border border-white/10 text-sm"
        />
        <button
          type="button"
          aria-label={t.openNewTab}
          onClick={openUrl}
          className="min-w-[48px] min-h-[46px] rounded-xl bg-[#E11D48] text-white flex items-center justify-center"
        >
          <Plus size={20} />
        </button>
      </div>

      <button
        type="button"
        onClick={toggleGuard}
        className={`min-h-[44px] px-4 rounded-xl flex items-center justify-between text-xs font-medium border ${
          guardOn
            ? "bg-rose-950/50 border-[#E11D48] text-rose-200"
            : "bg-[#0C0C0D] border-white/10 text-slate-300"
        }`}
      >
        <span className="flex items-center gap-2">
          <ShieldCheck size={18} /> {t.popupGuard}
        </span>
        <span>{guardOn ? t.on : t.off}</span>
      </button>

      {popupCount > 0 && (
        <button
          type="button"
          onClick={() => send("tabs:close_popup")}
          className="min-h-[44px] rounded-xl bg-[#181818] border border-rose-500/40 text-rose-300 text-sm"
        >
          {t.closeLastPopup} ({popupCount})
        </button>
      )}

      <div className="flex flex-col gap-2">
        {tabs.map((tab) => (
          <div
            key={tab.id}
            className={`rounded-2xl p-3 border flex items-center gap-2 ${
              tab.active ? "bg-[#181818] border-[#E11D48]/60" : "bg-[#0C0C0D] border-white/10"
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
              className={`min-w-[44px] min-h-[44px] rounded-xl flex items-center justify-center ${
                tab.audible ? "text-rose-400 bg-rose-950/40" : "text-slate-400 bg-[#181818]"
              }`}
            >
              {tab.muted ? <SpeakerSlash size={18} /> : <SpeakerHigh size={18} />}
            </button>
            <button
              type="button"
              aria-label={t.tabClose}
              onClick={() => send("tabs:close", { tabId: tab.id })}
              className="min-w-[44px] min-h-[44px] rounded-xl bg-[#181818] text-slate-300 flex items-center justify-center"
            >
              <X size={18} />
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}
