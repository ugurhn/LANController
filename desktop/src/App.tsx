import { useCallback, useEffect, useState } from "react";

type TabId = "overview" | "devices" | "diagnostics" | "settings";
type Lang = "tr" | "en";

interface DevicePerms {
  input: boolean;
  screen: boolean;
  audio: boolean;
}

interface ApprovedDevice {
  deviceId: string;
  name: string;
  via: string;
  ip: string;
  blocked: boolean;
  online: boolean;
  permissions: DevicePerms;
}

interface PendingRequest {
  requestId: string;
  deviceId: string;
  deviceName: string;
  via: string;
  ip: string;
}

interface DiagnosticsData {
  screen: {
    captureBackend: string;
    encoder: string;
    fps: number;
    bitrateKbps: number;
    encodeMs: number;
    frameKb: number;
    unchangedSkipped: number;
    activeViewers: number;
    lastWidth: number;
    lastHeight: number;
  };
  audio: {
    active: boolean;
    deviceName: string;
    sampleRate: number;
    channels: number;
    format: string;
    peakDb: number;
    activeListeners: number;
    droppedFrames: number;
    micEnabled: boolean;
  };
}

interface DashboardState {
  url: string;
  ip: string;
  port: number;
  pin: string;
  qrDataUrl: string;
  tunnelQrDataUrl: string | null;
  tunnelUrl: string | null;
  tunnelStatus: string;
  tunnelError: string | null;
  tunnelEnabled: boolean;
  micEnabled: boolean;
  extensionConnected: boolean;
  extensionDistPath: string;
  requireDeviceApproval: boolean;
  showDashboardOnStartup: boolean;
  autostartEnabled: boolean;
  approvedDevices: ApprovedDevice[];
  pendingRequests: PendingRequest[];
  liveClients: number;
  diagnostics: DiagnosticsData;
}

interface TauriInternals {
  invoke: <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>;
}

function getTauri(): TauriInternals | null {
  const w = window as unknown as { __TAURI_INTERNALS__?: TauriInternals };
  return w.__TAURI_INTERNALS__ ?? null;
}

async function ipc<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const t = getTauri();
  if (!t) {
    throw new Error("Tauri IPC unavailable");
  }
  return t.invoke<T>(cmd, args);
}

const I18N = {
  tr: {
    tabOverview: "Bağlantı",
    tabDevices: "Cihazlar",
    tabDiagnostics: "Performans",
    tabSettings: "Ayarlar",
    pairTitle: "Mobil Eşleştirme",
    pairHint: "Telefon kamerasıyla QR kodu okutun veya 6 haneli PIN'i girin.",
    copyUrl: "URL Kopyala",
    rotatePin: "PIN Yenile",
    copied: "Panoya kopyalandı.",
    tunnelTitle: "Uzak Erişim (Cloudflare)",
    tunnelStart: "Tüneli Başlat",
    tunnelStop: "Tüneli Durdur",
    tunnelCopy: "Tünel URL Kopyala",
    extTitle: "Tarayıcı Eklentisi",
    extConnected: "Opera GX / Tarayıcı Eklentisi Bağlı",
    extDisconnected: "Eklenti bağlı değil (İsteğe bağlı)",
    copyExtPath: "Eklenti Yolunu Kopyala",
    openExtPage: "Uzantılar Sayfasını Aç",
    micTitle: "PC Mikrofon Aktarımı",
    micOn: "Açık (Kapatmak için tıkla)",
    micOff: "Kapalı (Yalnızca PC kontrolü)",
    pendingTitle: "Onay Bekleyen Cihazlar",
    approvedTitle: "Kayıtlı Cihazlar",
    clearAll: "Tümünü Temizle",
    noDevices: "Henüz kayıtlı cihaz yok.",
    allow: "İzin Ver",
    deny: "Reddet",
    kick: "Bağlantıyı Kes",
    block: "Engelle",
    unblock: "Engeli Kaldır",
    remove: "Sil",
    permInput: "Giriş",
    permScreen: "Ekran",
    permAudio: "Ses",
    online: "Çevrimiçi",
    offline: "Çevrimdışı",
    initializing: "Yerel kontrol hizmeti başlatılıyor...",
    bitrate: "Bit Hızı",
    resolution: "Çözünürlük",
    frameSize: "Kare Boyutu",
    format: "Biçim",
    screenDiagTitle: "Ekran Akışı Teşhisi",
    audioDiagTitle: "Ses Yakalama Teşhisi",
    backend: "Yakalama",
    encoder: "Kodlayıcı",
    skipped: "Atlanan Kare",
    viewers: "İzleyici",
    sampleRate: "Örnekleme",
    listeners: "Dinleyici",
    dropped: "Düşen Paket",
    peak: "Tepe Seviye",
    settingsTitle: "Uygulama Ayarları",
    optStartup: "Windows açılışında başlat",
    optShowDash: "Açılışta bu paneli göster",
    optApproval: "Yeni cihazlar için PC onayı iste",
    optLang: "Arayüz Dili",
    hideTray: "Sistem Tepsisine Küçült",
  },
  en: {
    tabOverview: "Pairing",
    tabDevices: "Devices",
    tabDiagnostics: "Diagnostics",
    tabSettings: "Settings",
    pairTitle: "Mobile Pairing",
    pairHint: "Scan the QR code with your phone camera or enter the 6-digit PIN.",
    copyUrl: "Copy URL",
    rotatePin: "Rotate PIN",
    copied: "Copied to clipboard.",
    tunnelTitle: "Remote Access (Cloudflare)",
    tunnelStart: "Start Tunnel",
    tunnelStop: "Stop Tunnel",
    tunnelCopy: "Copy Tunnel URL",
    extTitle: "Browser Extension",
    extConnected: "Browser Extension Connected",
    extDisconnected: "Extension not connected (Optional)",
    copyExtPath: "Copy Extension Path",
    openExtPage: "Open Extensions Page",
    micTitle: "PC Microphone Relay",
    micOn: "Enabled (Click to disable)",
    micOff: "Disabled (PC-controlled only)",
    pendingTitle: "Pending Approvals",
    approvedTitle: "Registered Devices",
    clearAll: "Clear All",
    noDevices: "No registered devices yet.",
    allow: "Allow",
    deny: "Deny",
    kick: "Disconnect",
    block: "Block",
    unblock: "Unblock",
    remove: "Remove",
    permInput: "Input",
    permScreen: "Screen",
    permAudio: "Audio",
    online: "Online",
    offline: "Offline",
    initializing: "Initializing local control service...",
    bitrate: "Bitrate",
    resolution: "Resolution",
    frameSize: "Frame Size",
    format: "Format",
    screenDiagTitle: "Screen Stream Telemetry",
    audioDiagTitle: "Audio Capture Telemetry",
    backend: "Capture",
    encoder: "Encoder",
    skipped: "Skipped Idle",
    viewers: "Viewers",
    sampleRate: "Sample Rate",
    listeners: "Listeners",
    dropped: "Dropped",
    peak: "Peak Level",
    settingsTitle: "Application Preferences",
    optStartup: "Launch on Windows startup",
    optShowDash: "Show this dashboard on startup",
    optApproval: "Require PC approval for new devices",
    optLang: "Interface Language",
    hideTray: "Minimize to Tray",
  },
} as const;

export function App() {
  const [tab, setTab] = useState<TabId>("overview");
  const [lang, setLang] = useState<Lang>(() =>
    typeof navigator !== "undefined" && navigator.language.toLowerCase().startsWith("tr") ? "tr" : "en",
  );
  const [state, setState] = useState<DashboardState | null>(null);
  const [notice, setNotice] = useState("");
  const t = I18N[lang];

  const showNotice = useCallback((msg: string) => {
    setNotice(msg);
    window.setTimeout(() => setNotice((cur) => (cur === msg ? "" : cur)), 2200);
  }, []);

  const refresh = useCallback(async () => {
    if (!getTauri()) return;
    try {
      const next = await ipc<DashboardState>("get_dashboard_state");
      setState(next);
    } catch {
      // ignore transient errors during startup
    }
  }, []);

  useEffect(() => {
    void refresh();
    const id = window.setInterval(() => void refresh(), 1200);
    return () => window.clearInterval(id);
  }, [refresh]);

  const copy = async (text: string) => {
    try {
      await ipc("copy_text", { text });
      showNotice(t.copied);
    } catch {
      await navigator.clipboard?.writeText(text);
      showNotice(t.copied);
    }
  };

  const toggleSetting = async (key: string, value: boolean) => {
    await ipc("set_app_setting", { key, value });
    void refresh();
  };

  const peakPercent = state ? Math.max(0, Math.min(100, ((state.diagnostics.audio.peakDb + 60) / 60) * 100)) : 0;

  return (
    <div className="shell">
      <header className="topbar">
        <div className="brand">
          <div className="brand-mark">
            <svg viewBox="0 0 12 12" aria-hidden="true">
              <polygon points="2,1 11,6 2,11" />
            </svg>
          </div>
          <span>LANController</span>
          {state && (
            <span className="status-pill">
              <span className={`dot ${state.liveClients > 0 ? "ok" : ""}`} aria-hidden="true" />
              {state.liveClients}
            </span>
          )}
        </div>
        <nav className="tabs">
          {(
            [
              ["overview", t.tabOverview],
              ["devices", `${t.tabDevices}${state?.pendingRequests.length ? ` (${state.pendingRequests.length})` : ""}`],
              ["diagnostics", t.tabDiagnostics],
              ["settings", t.tabSettings],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              aria-current={tab === key ? "page" : undefined}
              className={`tab-btn ${tab === key ? "active" : ""}`}
              onClick={() => setTab(key)}
            >
              {label}
            </button>
          ))}
        </nav>
      </header>

      <main className="content">
        {!state ? (
          <div className="card">
            <h1>LANController</h1>
            <p className="muted">{t.initializing}</p>
          </div>
        ) : tab === "overview" ? (
          <>
          {state.pendingRequests.length > 0 && (
            <section className="card card-pending">
              <h2>{t.pendingTitle}</h2>
              {state.pendingRequests.map((req) => (
                <div key={req.requestId} className="device-row">
                  <div>
                    <strong>{req.deviceName}</strong>{" "}
                    <span className="muted">· {req.via} ({req.ip})</span>
                  </div>
                  <div className="row">
                    <button
                      type="button"
                      className="btn ok"
                      onClick={() => void ipc("approve_device", { requestId: req.requestId }).then(() => refresh())}
                    >
                      {t.allow}
                    </button>
                    <button
                      type="button"
                      className="btn danger"
                      onClick={() => void ipc("deny_device", { requestId: req.requestId }).then(() => refresh())}
                    >
                      {t.deny}
                    </button>
                  </div>
                </div>
              ))}
            </section>
          )}
          <div className="grid-2">
            <section className="card">
              <div className="row between">
                <h2>{t.pairTitle}</h2>
                <span className="status-pill">
                  <span className="dot ok" />
                  {state.ip}:{state.port}
                </span>
              </div>
              <div className="qr-wrap">
                {state.qrDataUrl && <img className="qr-img" src={state.qrDataUrl} alt="Pairing QR" />}
                <div className="qr-meta">
                  <div className="pin-box">{state.pin}</div>
                  <div className="url-line">{state.url}</div>
                  <div className="row">
                    <button type="button" className="btn primary" onClick={() => void copy(state.url)}>
                      {t.copyUrl}
                    </button>
                    <button
                      type="button"
                      className="btn"
                      onClick={() => void ipc("rotate_pin").then(() => refresh())}
                    >
                      {t.rotatePin}
                    </button>
                  </div>
                </div>
              </div>
              <p className="muted">{t.pairHint}</p>
            </section>

            <section className="card">
              <div className="row between">
                <h2>{t.tunnelTitle}</h2>
                <span className="status-pill">
                  <span
                    className={`dot ${
                      state.tunnelStatus === "running"
                        ? "ok"
                        : state.tunnelStatus === "starting" || state.tunnelStatus === "downloading"
                          ? "warn"
                          : ""
                    }`}
                  />
                  {state.tunnelStatus}
                </span>
              </div>
              {state.tunnelUrl && <div className="url-line">{state.tunnelUrl}</div>}
              {state.tunnelError && <p className="error-text">{state.tunnelError}</p>}
              <div className="row">
                <button
                  type="button"
                  className={`btn ${state.tunnelEnabled ? "danger" : "primary"}`}
                  onClick={() => void ipc("toggle_tunnel").then(() => refresh())}
                >
                  {state.tunnelEnabled ? t.tunnelStop : t.tunnelStart}
                </button>
                {state.tunnelUrl && (
                  <button type="button" className="btn" onClick={() => void copy(state.tunnelUrl!)}>
                    {t.tunnelCopy}
                  </button>
                )}
              </div>

              <hr className="divider" />

              <div className="row between">
                <h3>{t.extTitle}</h3>
                <span className="status-pill">
                  <span className={`dot ${state.extensionConnected ? "ok" : ""}`} aria-hidden="true" />
                  {state.extensionConnected ? t.extConnected : t.extDisconnected}
                </span>
              </div>
              <div className="row">
                <button type="button" className="btn" onClick={() => void copy(state.extensionDistPath)}>
                  {t.copyExtPath}
                </button>
                <button type="button" className="btn" onClick={() => void ipc("open_extensions_page")}>
                  {t.openExtPage}
                </button>
              </div>

              <hr className="divider" />

              <div className="row between">
                <h3>{t.micTitle}</h3>
                <button
                  type="button"
                  className={`btn ${state.micEnabled ? "ok" : ""}`}
                  onClick={() => void ipc("toggle_mic").then(() => refresh())}
                >
                  {state.micEnabled ? t.micOn : t.micOff}
                </button>
              </div>
            </section>
          </div>
          </>
        ) : tab === "devices" ? (
          <>
            {state.pendingRequests.length > 0 && (
              <section className="card">
                <h2>{t.pendingTitle}</h2>
                {state.pendingRequests.map((req) => (
                  <div key={req.requestId} className="device-row">
                    <div>
                      <strong>{req.deviceName}</strong>{" "}
                      <span className="muted">· {req.via} ({req.ip})</span>
                    </div>
                    <div className="row">
                      <button
                        type="button"
                        className="btn ok"
                        onClick={() => void ipc("approve_device", { requestId: req.requestId }).then(() => refresh())}
                      >
                        {t.allow}
                      </button>
                      <button
                        type="button"
                        className="btn danger"
                        onClick={() => void ipc("deny_device", { requestId: req.requestId }).then(() => refresh())}
                      >
                        {t.deny}
                      </button>
                    </div>
                  </div>
                ))}
              </section>
            )}

            <section className="card">
              <div className="row between">
                <h2>{t.approvedTitle}</h2>
                <button
                  type="button"
                  className="btn danger"
                  onClick={() => void ipc("clear_devices").then(() => refresh())}
                >
                  {t.clearAll}
                </button>
              </div>
              {state.approvedDevices.length === 0 ? (
                <p className="muted">{t.noDevices}</p>
              ) : (
                state.approvedDevices.map((dev) => (
                  <div key={dev.deviceId} className="device-row">
                    <div>
                      <span className={`dot dot-inline ${dev.online ? "ok" : ""}`} aria-hidden="true" />
                      <strong>{dev.name}</strong>{" "}
                      <span className="muted">
                        · {dev.online ? t.online : t.offline} · {dev.via} ({dev.ip})
                      </span>
                    </div>
                    <div className="row">
                      {(["input", "screen", "audio"] as const).map((perm) => (
                        <button
                          key={perm}
                          type="button"
                          aria-pressed={dev.permissions[perm]}
                          className={`btn ${dev.permissions[perm] ? "ok" : ""}`}
                          onClick={() =>
                            void ipc("update_device", {
                              deviceId: dev.deviceId,
                              permissions: { [perm]: !dev.permissions[perm] },
                            }).then(() => refresh())
                          }
                        >
                          {perm === "input" ? t.permInput : perm === "screen" ? t.permScreen : t.permAudio}
                        </button>
                      ))}
                      <button
                        type="button"
                        className="btn"
                        onClick={() => void ipc("disconnect_device", { deviceId: dev.deviceId }).then(() => refresh())}
                      >
                        {t.kick}
                      </button>
                      <button
                        type="button"
                        className={`btn ${dev.blocked ? "ok" : "danger"}`}
                        onClick={() =>
                          void ipc("update_device", {
                            deviceId: dev.deviceId,
                            blocked: !dev.blocked,
                          }).then(() => refresh())
                        }
                      >
                        {dev.blocked ? t.unblock : t.block}
                      </button>
                      <button
                        type="button"
                        className="btn danger"
                        onClick={() => void ipc("remove_device", { deviceId: dev.deviceId }).then(() => refresh())}
                      >
                        {t.remove}
                      </button>
                    </div>
                  </div>
                ))
              )}
            </section>
          </>
        ) : tab === "diagnostics" ? (
          <>
            <section className="card">
              <h2>{t.screenDiagTitle}</h2>
              <div className="metric-grid">
                <div className="metric">
                  <div className="metric-label">{t.backend}</div>
                  <div className="metric-value">{state.diagnostics.screen.captureBackend}</div>
                </div>
                <div className="metric">
                  <div className="metric-label">FPS</div>
                  <div className="metric-value">{state.diagnostics.screen.fps.toFixed(1)}</div>
                </div>
                <div className="metric">
                  <div className="metric-label">{t.bitrate}</div>
                  <div className="metric-value">{(state.diagnostics.screen.bitrateKbps / 1000).toFixed(2)} Mbps</div>
                </div>
                <div className="metric">
                  <div className="metric-label">{t.encoder}</div>
                  <div className="metric-value">{state.diagnostics.screen.encodeMs.toFixed(1)} ms</div>
                </div>
                <div className="metric">
                  <div className="metric-label">{t.resolution}</div>
                  <div className="metric-value">
                    {state.diagnostics.screen.lastWidth > 0
                      ? `${state.diagnostics.screen.lastWidth}×${state.diagnostics.screen.lastHeight}`
                      : "—"}
                  </div>
                </div>
                <div className="metric">
                  <div className="metric-label">{t.frameSize}</div>
                  <div className="metric-value">{state.diagnostics.screen.frameKb.toFixed(1)} KB</div>
                </div>
                <div className="metric">
                  <div className="metric-label">{t.skipped}</div>
                  <div className="metric-value">{state.diagnostics.screen.unchangedSkipped}</div>
                </div>
                <div className="metric">
                  <div className="metric-label">{t.viewers}</div>
                  <div className="metric-value">{state.diagnostics.screen.activeViewers}</div>
                </div>
              </div>
            </section>

            <section className="card">
              <div className="row between">
                <h2>{t.audioDiagTitle}</h2>
                <span className="muted">{state.diagnostics.audio.deviceName || "—"}</span>
              </div>
              <div className="metric-grid">
                <div className="metric">
                  <div className="metric-label">{t.sampleRate}</div>
                  <div className="metric-value">{state.diagnostics.audio.sampleRate} Hz</div>
                </div>
                <div className="metric">
                  <div className="metric-label">{t.format}</div>
                  <div className="metric-value">{state.diagnostics.audio.format}</div>
                </div>
                <div className="metric">
                  <div className="metric-label">{t.listeners}</div>
                  <div className="metric-value">{state.diagnostics.audio.activeListeners}</div>
                </div>
                <div className="metric">
                  <div className="metric-label">{t.dropped}</div>
                  <div className="metric-value">{state.diagnostics.audio.droppedFrames}</div>
                </div>
              </div>
              <div className="row between meter-header">
                <span className="muted">{t.peak}</span>
                <span className="muted">{state.diagnostics.audio.peakDb.toFixed(1)} dBFS</span>
              </div>
              <div className="meter-track">
                <div className="meter-fill" style={{ width: `${peakPercent}%` }} />
              </div>
            </section>
          </>
        ) : (
          <section className="card">
            <h2>{t.settingsTitle}</h2>
            <div className="setting-row">
              <span>{t.optStartup}</span>
              <label className="switch">
                <input
                  type="checkbox"
                  aria-label={t.optStartup}
                  checked={state.autostartEnabled}
                  onChange={(e) => void toggleSetting("autostart", e.target.checked)}
                />
                <span className="switch-track" aria-hidden="true" />
              </label>
            </div>
            <div className="setting-row">
              <span>{t.optShowDash}</span>
              <label className="switch">
                <input
                  type="checkbox"
                  aria-label={t.optShowDash}
                  checked={state.showDashboardOnStartup}
                  onChange={(e) => void toggleSetting("showDashboardOnStartup", e.target.checked)}
                />
                <span className="switch-track" aria-hidden="true" />
              </label>
            </div>
            <div className="setting-row">
              <span>{t.optApproval}</span>
              <label className="switch">
                <input
                  type="checkbox"
                  aria-label={t.optApproval}
                  checked={state.requireDeviceApproval}
                  onChange={(e) => void toggleSetting("requireDeviceApproval", e.target.checked)}
                />
                <span className="switch-track" aria-hidden="true" />
              </label>
            </div>
            <div className="setting-row">
              <span>{t.optLang}</span>
              <div className="row">
                <button
                  type="button"
                  className={`btn ${lang === "tr" ? "primary" : ""}`}
                  onClick={() => setLang("tr")}
                >
                  TR
                </button>
                <button
                  type="button"
                  className={`btn ${lang === "en" ? "primary" : ""}`}
                  onClick={() => setLang("en")}
                >
                  EN
                </button>
              </div>
            </div>
          </section>
        )}
      </main>

      <footer className="footer">
        <label className="check switch">
          <input
            type="checkbox"
            checked={state?.showDashboardOnStartup ?? true}
            onChange={(e) => void toggleSetting("showDashboardOnStartup", e.target.checked)}
          />
          <span className="switch-track" aria-hidden="true" />
          <span>{t.optShowDash}</span>
        </label>
        <div className="row">
          {notice && <span className="toast">{notice}</span>}
          <button type="button" className="btn" onClick={() => void ipc("hide_to_tray")}>
            {t.hideTray}
          </button>
        </div>
      </footer>
    </div>
  );
}
