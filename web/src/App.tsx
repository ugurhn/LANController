import { useState } from "react";
import { Browsers, Cursor, FilmSlate, GearSix, Headphones, Monitor, ShieldCheck, SlidersHorizontal, X } from "@phosphor-icons/react";
import { getActiveLocale, getDict, LANG_STORAGE_KEY, type Locale } from "./i18n";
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

  const toggleLocale = () => {
    const next: Locale = locale === "tr" ? "en" : "tr";
    localStorage.setItem(LANG_STORAGE_KEY, next);
    setLocale(next);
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
      <div className="min-h-screen bg-black flex flex-col justify-center items-center text-center p-6 gap-4 safe-top safe-bottom">
        <div className="w-16 h-16 rounded-2xl bg-[#181818] border border-[#E11D48]/40 flex items-center justify-center text-[#E11D48]">
          <ShieldCheck size={34} weight="fill" />
        </div>
        <h1 className="text-xl font-bold text-slate-50">{t.approvalTitle}</h1>
        <p className="text-sm text-slate-400 max-w-sm">{t.approvalDesc}</p>
        <div className="px-3 py-1.5 rounded-lg bg-[#181818] text-xs text-slate-300">
          {getDeviceName()} · {deviceId.slice(0, 8)}
        </div>
        <button
          type="button"
          onClick={cancelApproval}
          className="min-h-[44px] px-5 rounded-xl bg-[#181818] border border-white/10 text-xs text-slate-300"
        >
          {t.approvalCancel}
        </button>
      </div>
    );
  }

  if (!token || authError) {
    const statusMsg = rateLimited
      ? t.authRateLimited
      : approvalDenied
        ? t.approvalDenied
        : authError || pinError
          ? pinError || t.authInvalid
          : t.authHint;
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
        <p className="text-sm text-slate-400">{statusMsg}</p>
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
              submitPin(digits);
            }
          }}
          placeholder={t.pinPlaceholder}
          className="min-h-[56px] px-4 rounded-2xl bg-[#0C0C0D] border border-white/15 text-center text-2xl font-bold tracking-[0.4em] tabular-mono text-slate-50"
        />
        <button
          type="button"
          onClick={() => submitPin(pinInput)}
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
        <div className="flex items-center gap-2 text-xs">
          <div className="flex items-center gap-1.5 mr-1">
            <span className={`w-2 h-2 rounded-full ${connected ? "bg-emerald-500" : "bg-rose-500"}`} />
            <span className="text-slate-400">{state.extensionConnected ? t.operaConnected : t.pcMode}</span>
          </div>
          <button
            type="button"
            aria-label={audioBridge.audioOn ? t.audioBridgeOn : t.audioBridgeOff}
            onClick={audioBridge.toggleAudio}
            className={`min-h-[36px] px-2.5 rounded-lg flex items-center gap-1.5 font-medium whitespace-nowrap ${
              audioBridge.audioOn ? "bg-[#E11D48] text-white" : "bg-[#181818] text-slate-300"
            }`}
          >
            <Headphones size={16} weight={audioBridge.audioOn ? "fill" : "regular"} />
            <span>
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
            className="min-w-[36px] min-h-[36px] rounded-lg bg-[#181818] text-slate-300 flex items-center justify-center"
          >
            <GearSix size={18} />
          </button>
        </div>
      </header>

      {audioBridge.audioOn && (
        <div className="px-4 py-1.5 bg-[#0C0C0D] border-b border-white/10 flex flex-wrap items-center justify-between gap-2 text-[11px]">
          <span className="text-slate-300 truncate">
            {t.audioBtHint.replace("{ms}", String(audioBridge.bufferMs || audioBridge.leadMs))}
          </span>
          <div className="flex items-center gap-1.5 shrink-0">
            {[55, 85, 140].map((msOpt) => (
              <button
                key={msOpt}
                type="button"
                onClick={() => audioBridge.setLeadMs(msOpt)}
                className={`min-h-[28px] px-1.5 rounded-md font-medium tabular-mono ${
                  audioBridge.leadMs === msOpt ? "bg-emerald-600 text-white" : "bg-[#181818] text-slate-300"
                }`}
              >
                {msOpt}ms
              </button>
            ))}
            <button
              type="button"
              onClick={() => audioBridge.setCodec("s16le")}
              className={`min-h-[28px] px-2 rounded-md font-medium ${
                audioBridge.codec === "s16le" ? "bg-[#E11D48] text-white" : "bg-[#181818] text-slate-300"
              }`}
            >
              {t.audioCodecPcm}
            </button>
            <button
              type="button"
              onClick={() => audioBridge.setCodec("ulaw")}
              className={`min-h-[28px] px-2 rounded-md font-medium ${
                audioBridge.codec === "ulaw" ? "bg-[#E11D48] text-white" : "bg-[#181818] text-slate-300"
              }`}
            >
              {t.audioCodecCompact}
            </button>
            <button
              type="button"
              aria-label={t.close}
              onClick={audioBridge.toggleAudio}
              className="min-w-[28px] min-h-[28px] rounded-md bg-[#181818] text-slate-300 flex items-center justify-center"
            >
              <X size={13} />
            </button>
          </div>
        </div>
      )}

      <main className="flex-1 p-4 pb-24 overflow-y-auto">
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

      <nav className="fixed bottom-0 inset-x-0 bg-[#0C0C0D]/95 backdrop-blur-md border-t border-white/10 px-1.5 pt-2 safe-bottom grid grid-cols-5 gap-1">
        {[
          { key: "video" as const, label: t.navRemote, icon: FilmSlate },
          { key: "trackpad" as const, label: t.navTrackpad, icon: Cursor },
          { key: "screen" as const, label: t.navScreen, icon: Monitor },
          { key: "tabs" as const, label: t.navTabs, icon: Browsers },
          { key: "system" as const, label: t.navSystem, icon: SlidersHorizontal },
        ].map(({ key, label, icon: Icon }) => (
          <button
            key={key}
            type="button"
            onClick={() => setTab(key)}
            className={`min-h-[48px] rounded-xl flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium ${
              tab === key ? "text-[#E11D48]" : "text-slate-400"
            }`}
          >
            <Icon size={21} weight={tab === key ? "fill" : "regular"} />
            {label}
          </button>
        ))}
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
      />
    </div>
  );
}
