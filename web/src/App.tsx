import { useEffect, useState } from "react";
import { Browsers, Cursor, FilmSlate, GearSix, Headphones, Monitor, ShieldCheck, SlidersHorizontal, X } from "@phosphor-icons/react";
import { getActiveLocale, getDict, getNextLocale, LANG_STORAGE_KEY, LOCALE_LABELS, SUPPORTED_LOCALES, type Locale } from "./i18n";
import { useAudioBridge } from "./hooks/useAudioBridge";
import { getDeviceName, getOrCreateDeviceId, useControllerSocket } from "./hooks/useControllerSocket";
import { VideoRemote } from "./components/VideoRemote";
import { TrackpadView } from "./components/TrackpadView";
import { ScreenView } from "./components/ScreenView";
import { TabsView } from "./components/TabsView";
import { SystemView } from "./components/SystemView";
import { SettingsModal } from "./components/SettingsModal";

type TabKey = "video" | "trackpad" | "screen" | "tabs" | "system";

const SENS_KEY = "lc_trackpad_sens";
const SHOW_OPERA_KEY = "lc_show_opera_tabs";
const SHOW_DESKTOP_KEY = "lc_show_desktop_windows";

function readBoolPref(key: string, fallback: boolean): boolean {
  const val = localStorage.getItem(key);
  if (val === "true") return true;
  if (val === "false") return false;
  return fallback;
}

export function App() {
  const {
    token,
    deviceId,
    deviceSecret,
    authError,
    approvalPending,
    approvalDenied,
    rateLimited,
    updateToken,
    cancelApproval,
    connected,
    state,
    windows,
    clipboardText,
    send,
  } = useControllerSocket();
  const [tab, setTab] = useState<TabKey>("video");
  const [pinInput, setPinInput] = useState("");
  const [pinError, setPinError] = useState("");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [locale, setLocale] = useState<Locale>(() => getActiveLocale());
  const [sensitivity, setSensitivity] = useState<number>(() => {
    const raw = Number(localStorage.getItem(SENS_KEY));
    return Number.isFinite(raw) && raw >= 0.5 && raw <= 4.0 ? raw : 2.0;
  });
  const [showOperaTabs, setShowOperaTabs] = useState<boolean>(() => readBoolPref(SHOW_OPERA_KEY, true));
  const [showDesktopWindows, setShowDesktopWindows] = useState<boolean>(() => readBoolPref(SHOW_DESKTOP_KEY, true));
  const audioBridge = useAudioBridge({ token, deviceId, deviceSecret });

  const t = getDict(locale);

  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);

  const selectLocale = (next: Locale) => {
    localStorage.setItem(LANG_STORAGE_KEY, next);
    setLocale(next);
  };

  const toggleLocale = () => {
    selectLocale(getNextLocale(locale));
  };

  const changeSensitivity = (val: number) => {
    setSensitivity(val);
    localStorage.setItem(SENS_KEY, String(val));
  };

  const toggleShowOpera = () => {
    setShowOperaTabs((prev) => {
      localStorage.setItem(SHOW_OPERA_KEY, String(!prev));
      return !prev;
    });
  };

  const toggleShowDesktop = () => {
    setShowDesktopWindows((prev) => {
      localStorage.setItem(SHOW_DESKTOP_KEY, String(!prev));
      return !prev;
    });
  };

  const submitPin = (candidate: string) => {
    const clean = candidate.replace(/\D/g, "").slice(0, 6);
    if (clean.length !== 6) {
      setPinError(t.authNeedSix);
      return;
    }
    setPinError("");
    updateToken(clean);
  };

  if (approvalPending) {
    return (
      <div className="min-h-screen bg-black flex flex-col justify-center items-center text-center p-6 safe-top safe-bottom">
        <div className="lc-card w-full max-w-sm p-6 flex flex-col items-center gap-4">
          <div className="w-16 h-16 rounded-2xl bg-[#161618] border border-[#E11D48]/40 flex items-center justify-center text-[#E11D48]">
            <ShieldCheck size={34} weight="fill" aria-hidden="true" />
          </div>
          <h1 className="text-xl font-bold text-slate-50">{t.approvalTitle}</h1>
          <p className="text-sm text-slate-400 leading-relaxed">{t.approvalDesc}</p>
          <div className="px-3 py-1.5 rounded-lg lc-surface text-xs text-slate-300 tabular-mono">
            {getDeviceName()} · {deviceId.slice(0, 8)}
          </div>
          <button
            type="button"
            onClick={cancelApproval}
            className="w-full min-h-[44px] px-5 rounded-xl lc-surface text-xs font-medium text-slate-200 active:bg-[#222226]"
          >
            {t.approvalCancel}
          </button>
        </div>
      </div>
    );
  }

  if (!token || authError) {
    const hasError = Boolean(rateLimited || approvalDenied || authError || pinError);
    const statusMsg = rateLimited
      ? t.authRateLimited
      : approvalDenied
        ? t.approvalDenied
        : authError || pinError
          ? pinError || t.authInvalid
          : t.authHint;
    return (
      <div className="min-h-screen bg-black flex flex-col justify-center items-center p-6 safe-top safe-bottom">
        <div className="lc-card w-full max-w-sm p-6 flex flex-col gap-5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <span className="w-7 h-7 rounded-lg border-2 border-[#E11D48] flex items-center justify-center shrink-0" aria-hidden="true">
                <svg viewBox="0 0 12 12" className="w-3 h-3 fill-[#E11D48] ml-0.5">
                  <polygon points="2,1 11,6 2,11" />
                </svg>
              </span>
              <h1 className="text-lg font-bold tracking-tight text-slate-50">{t.authTitle}</h1>
            </div>
            <select
              aria-label={t.languageLabel}
              value={locale}
              onChange={(e) => selectLocale(e.target.value as Locale)}
              className="min-h-[38px] px-2.5 rounded-lg lc-surface text-xs font-semibold text-slate-200 cursor-pointer"
            >
              {SUPPORTED_LOCALES.map((code) => (
                <option key={code} value={code} className="bg-[#161618] text-slate-100">
                  {LOCALE_LABELS[code]}
                </option>
              ))}
            </select>
          </div>
          <p className={`text-sm leading-relaxed ${hasError ? "text-rose-400" : "text-slate-400"}`}>{statusMsg}</p>
          <input
            type="tel"
            inputMode="numeric"
            pattern="[0-9]*"
            maxLength={6}
            aria-label={t.pinPlaceholder}
            value={pinInput}
            onChange={(e) => {
              const digits = e.target.value.replace(/\D/g, "").slice(0, 6);
              setPinInput(digits);
              setPinError("");
              if (digits.length === 6) {
                submitPin(digits);
              }
            }}
            placeholder={t.pinPlaceholder}
            className="min-h-[58px] px-4 rounded-2xl bg-[#161618] border border-white/15 focus:border-[#E11D48] text-center text-2xl font-bold tracking-[0.4em] tabular-mono text-slate-50 placeholder:tracking-normal placeholder:text-base placeholder:font-normal placeholder:text-slate-500"
          />
          <button
            type="button"
            onClick={() => submitPin(pinInput)}
            className="min-h-[48px] rounded-xl bg-[#E11D48] hover:bg-[#be123c] active:bg-[#9f1239] text-white font-semibold shadow-lg shadow-rose-950/35"
          >
            {t.connectRemember}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-black flex flex-col">
      <header className="px-4 pb-2.5 safe-top flex items-center justify-between gap-2 border-b border-white/10 bg-[#0C0C0E]/90 backdrop-blur-md sticky top-0 z-30">
        <div className="flex items-center gap-2 min-w-0">
          <span className="w-6 h-6 rounded-md border-2 border-[#E11D48] flex items-center justify-center shrink-0" aria-hidden="true">
            <svg viewBox="0 0 12 12" className="w-2.5 h-2.5 fill-[#E11D48] ml-0.5">
              <polygon points="2,1 11,6 2,11" />
            </svg>
          </span>
          <span className="text-sm font-semibold tracking-tight text-slate-50 truncate">LANController</span>
        </div>
        <div className="flex items-center gap-2 text-xs shrink-0">
          <div className="flex items-center gap-1.5 px-2 py-1 rounded-full bg-[#161618] border border-white/10">
            <span
              aria-hidden="true"
              className={`w-2 h-2 rounded-full ${connected ? "bg-emerald-500" : "bg-rose-500"}`}
            />
            <span className="text-slate-300 font-medium hidden min-[380px]:inline">
              {state.extensionConnected ? t.operaConnected : t.pcMode}
            </span>
          </div>
          <button
            type="button"
            aria-label={audioBridge.audioOn ? t.audioBridgeOn : t.audioBridgeOff}
            aria-pressed={audioBridge.audioOn}
            onClick={audioBridge.toggleAudio}
            className={`min-h-[38px] px-2.5 rounded-xl flex items-center gap-1.5 font-medium whitespace-nowrap border ${
              audioBridge.audioOn
                ? "bg-[#E11D48] border-[#E11D48] text-white"
                : "bg-[#161618] border-white/10 text-slate-200 active:bg-[#222226]"
            }`}
          >
            <Headphones size={16} weight={audioBridge.audioOn ? "fill" : "regular"} aria-hidden="true" />
            <span className="tabular-mono">
              {audioBridge.audioOn
                ? audioBridge.bufferMs > 0
                  ? `${audioBridge.bufferMs}ms`
                  : t.audioBridgeLive
                : t.audioBridgeBtn}
            </span>
          </button>
          <button
            type="button"
            aria-label={t.settingsTitle}
            onClick={() => setSettingsOpen(true)}
            className="min-w-[38px] min-h-[38px] rounded-xl bg-[#161618] border border-white/10 text-slate-200 flex items-center justify-center active:bg-[#222226]"
          >
            <GearSix size={18} aria-hidden="true" />
          </button>
        </div>
      </header>

      {audioBridge.audioOn && (
        <div className="px-4 py-2 bg-[#0C0C0E] border-b border-white/10 flex flex-wrap items-center justify-between gap-2 text-[11px]">
          <span className="text-slate-300 truncate">
            {t.audioBtHint.replace("{ms}", String(audioBridge.bufferMs || audioBridge.leadMs))}
          </span>
          <div className="flex items-center gap-2 shrink-0">
            {[55, 85, 140].map((msOpt) => (
              <button
                key={msOpt}
                type="button"
                aria-pressed={audioBridge.leadMs === msOpt}
                onClick={() => audioBridge.setLeadMs(msOpt)}
                className={`min-h-[32px] px-2 rounded-lg font-medium tabular-mono border ${
                  audioBridge.leadMs === msOpt
                    ? "bg-emerald-600 border-emerald-500 text-white"
                    : "bg-[#161618] border-white/10 text-slate-300"
                }`}
              >
                {msOpt}ms
              </button>
            ))}
            <button
              type="button"
              aria-pressed={audioBridge.codec === "s16le"}
              onClick={() => audioBridge.setCodec("s16le")}
              className={`min-h-[32px] px-2 rounded-lg font-medium border ${
                audioBridge.codec === "s16le"
                  ? "bg-[#E11D48] border-[#E11D48] text-white"
                  : "bg-[#161618] border-white/10 text-slate-300"
              }`}
            >
              {t.audioCodecPcm}
            </button>
            <button
              type="button"
              aria-pressed={audioBridge.codec === "ulaw"}
              onClick={() => audioBridge.setCodec("ulaw")}
              className={`min-h-[32px] px-2 rounded-lg font-medium border ${
                audioBridge.codec === "ulaw"
                  ? "bg-[#E11D48] border-[#E11D48] text-white"
                  : "bg-[#161618] border-white/10 text-slate-300"
              }`}
            >
              {t.audioCodecCompact}
            </button>
            <button
              type="button"
              aria-label={t.close}
              onClick={audioBridge.toggleAudio}
              className="min-w-[32px] min-h-[32px] rounded-lg bg-[#161618] border border-white/10 text-slate-200 flex items-center justify-center"
            >
              <X size={14} aria-hidden="true" />
            </button>
          </div>
        </div>
      )}

      <main className="flex-1 w-full max-w-2xl mx-auto p-4 pb-28 overflow-y-auto">
        {tab === "video" && <VideoRemote media={state.media} popupCount={state.popupCount} send={send} locale={locale} />}
        {tab === "trackpad" && (
          <TrackpadView
            token={token}
            deviceId={deviceId}
            deviceSecret={deviceSecret}
            windows={windows}
            clipboardText={clipboardText}
            sensitivity={sensitivity}
            send={send}
            locale={locale}
          />
        )}
        {tab === "screen" && (
          <ScreenView
            token={token}
            deviceId={deviceId}
            deviceSecret={deviceSecret}
            sensitivity={sensitivity}
            mediaPaused={state.media.paused}
            masterVolume={state.audio.masterVolume}
            masterMuted={state.audio.masterMuted}
            audioBridge={audioBridge}
            send={send}
            locale={locale}
          />
        )}
        {tab === "tabs" && (
          <TabsView
            tabs={state.tabs}
            windows={windows}
            popupCount={state.popupCount}
            showOperaTabs={showOperaTabs}
            showDesktopWindows={showDesktopWindows}
            send={send}
            locale={locale}
          />
        )}
        {tab === "system" && (
          <SystemView audio={state.audio} sleepTimer={state.sleepTimer} windows={windows} send={send} locale={locale} />
        )}
      </main>

      <nav className="fixed bottom-0 inset-x-0 bg-[#0C0C0E]/95 backdrop-blur-md border-t border-white/10 px-2 pt-2 safe-bottom z-30">
        <div className="max-w-2xl mx-auto grid grid-cols-5 gap-2">
          {[
            { key: "video" as const, label: t.navRemote, icon: FilmSlate },
            { key: "trackpad" as const, label: t.navTrackpad, icon: Cursor },
            { key: "screen" as const, label: t.navScreen, icon: Monitor },
            { key: "tabs" as const, label: t.navTabs, icon: Browsers },
            { key: "system" as const, label: t.navSystem, icon: SlidersHorizontal },
          ].map(({ key, label, icon: Icon }) => {
            const active = tab === key;
            return (
              <button
                key={key}
                type="button"
                aria-current={active ? "page" : undefined}
                onClick={() => setTab(key)}
                className={`relative min-h-[48px] rounded-xl flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium ${
                  active ? "text-[#f8fafc] bg-[#E11D48]/15" : "text-slate-400 active:bg-white/5"
                }`}
              >
                {active && (
                  <span
                    aria-hidden="true"
                    className="absolute top-0 inset-x-3 h-0.5 rounded-full bg-[#E11D48]"
                  />
                )}
                <Icon
                  size={21}
                  weight={active ? "fill" : "regular"}
                  className={active ? "text-[#E11D48]" : ""}
                  aria-hidden="true"
                />
                <span className="truncate max-w-full px-0.5">{label}</span>
              </button>
            );
          })}
        </div>
      </nav>

      <SettingsModal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        sensitivity={sensitivity}
        onChangeSensitivity={changeSensitivity}
        showOperaTabs={showOperaTabs}
        showDesktopWindows={showDesktopWindows}
        onToggleShowOpera={toggleShowOpera}
        onToggleShowDesktop={toggleShowDesktop}
        locale={locale}
        onToggleLocale={toggleLocale}
        onSelectLocale={selectLocale}
      />
    </div>
  );
}
