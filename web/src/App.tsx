import { useState } from "react";
import { Browsers, Cursor, FilmSlate, SlidersHorizontal } from "@phosphor-icons/react";
import { getActiveLocale, getDict, LANG_STORAGE_KEY, type Locale } from "./i18n";
import { useControllerSocket } from "./hooks/useControllerSocket";
import { VideoRemote } from "./components/VideoRemote";
import { TrackpadView } from "./components/TrackpadView";
import { TabsView } from "./components/TabsView";
import { SystemView } from "./components/SystemView";

type TabKey = "video" | "trackpad" | "tabs" | "system";

export function App() {
  const { token, authError, updateToken, connected, state, windows, clipboardText, send } = useControllerSocket();
  const [tab, setTab] = useState<TabKey>("video");
  const [pinInput, setPinInput] = useState("");
  const [pinError, setPinError] = useState("");
  const [locale, setLocale] = useState<Locale>(() => getActiveLocale());

  const t = getDict(locale);

  const toggleLocale = () => {
    const next: Locale = locale === "tr" ? "en" : "tr";
    localStorage.setItem(LANG_STORAGE_KEY, next);
    setLocale(next);
  };

  const submitPin = async (candidate: string) => {
    const clean = candidate.replace(/\D/g, "").slice(0, 6);
    if (clean.length !== 6) {
      setPinError(t.authNeedSix);
      return;
    }
    try {
      const res = await fetch(`/api/auth/check?pin=${encodeURIComponent(clean)}`);
      if (!res.ok) {
        setPinError(t.authWrongPin);
        return;
      }
      setPinError("");
      updateToken(clean);
    } catch {
      updateToken(clean);
    }
  };

  if (!token || authError) {
    return (
      <div className="min-h-screen bg-black flex flex-col justify-center p-6 gap-4 safe-top safe-bottom">
        <div className="flex items-center justify-between">
          <h1 className="text-xl font-bold">{t.authTitle}</h1>
          <button
            type="button"
            onClick={toggleLocale}
            className="min-h-[36px] px-3 rounded-lg bg-[#181818] text-xs font-semibold text-slate-300"
          >
            {locale.toUpperCase()}
          </button>
        </div>
        <p className="text-sm text-slate-400">
          {authError || pinError ? pinError || t.authInvalid : t.authHint}
        </p>
        <input
          type="tel"
          inputMode="numeric"
          pattern="[0-9]*"
          maxLength={6}
          value={pinInput}
          onChange={(e) => {
            const digits = e.target.value.replace(/\D/g, "").slice(0, 6);
            setPinInput(digits);
            setPinError("");
            if (digits.length === 6) {
              void submitPin(digits);
            }
          }}
          placeholder={t.pinPlaceholder}
          className="min-h-[56px] px-4 rounded-2xl bg-[#0C0C0D] border border-white/15 text-center text-2xl font-bold tracking-[0.4em] tabular-mono text-slate-50"
        />
        <button
          type="button"
          onClick={() => void submitPin(pinInput)}
          className="min-h-[48px] rounded-xl bg-[#E11D48] text-white font-semibold"
        >
          {t.connectRemember}
        </button>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-black flex flex-col">
      <header className="px-4 pb-2 safe-top flex items-center justify-between border-b border-white/5">
        <span className="text-sm font-semibold tracking-tight">LANController</span>
        <div className="flex items-center gap-3 text-xs">
          <button
            type="button"
            onClick={toggleLocale}
            className="px-2 py-1 rounded-md bg-[#181818] text-[10px] font-semibold text-slate-300"
          >
            {locale.toUpperCase()}
          </button>
          <div className="flex items-center gap-1.5">
            <span className={`w-2 h-2 rounded-full ${connected ? "bg-emerald-500" : "bg-rose-500"}`} />
            <span className="text-slate-400">{state.extensionConnected ? t.operaConnected : t.pcMode}</span>
          </div>
        </div>
      </header>

      <main className="flex-1 p-4 pb-24 overflow-y-auto">
        {tab === "video" && <VideoRemote media={state.media} popupCount={state.popupCount} send={send} locale={locale} />}
        {tab === "trackpad" && (
          <TrackpadView token={token} windows={windows} clipboardText={clipboardText} send={send} locale={locale} />
        )}
        {tab === "tabs" && <TabsView tabs={state.tabs} popupCount={state.popupCount} send={send} locale={locale} />}
        {tab === "system" && (
          <SystemView audio={state.audio} sleepTimer={state.sleepTimer} windows={windows} send={send} locale={locale} />
        )}
      </main>

      <nav className="fixed bottom-0 inset-x-0 bg-[#0C0C0D]/95 backdrop-blur-md border-t border-white/10 px-2 pt-2 safe-bottom grid grid-cols-4 gap-1">
        {[
          { key: "video" as const, label: t.navRemote, icon: FilmSlate },
          { key: "trackpad" as const, label: t.navTrackpad, icon: Cursor },
          { key: "tabs" as const, label: t.navTabs, icon: Browsers },
          { key: "system" as const, label: t.navSystem, icon: SlidersHorizontal },
        ].map(({ key, label, icon: Icon }) => (
          <button
            key={key}
            type="button"
            onClick={() => setTab(key)}
            className={`min-h-[48px] rounded-xl flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium ${
              tab === key ? "text-[#E11D48]" : "text-slate-400"
            }`}
          >
            <Icon size={22} weight={tab === key ? "fill" : "regular"} />
            {label}
          </button>
        ))}
      </nav>
    </div>
  );
}
