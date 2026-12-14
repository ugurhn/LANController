import { useState } from "react";
import { Browsers, Cursor, FilmSlate, SlidersHorizontal } from "@phosphor-icons/react";
import { useControllerSocket } from "./hooks/useControllerSocket";
import { VideoRemote } from "./components/VideoRemote";
import { TrackpadView } from "./components/TrackpadView";
import { TabsView } from "./components/TabsView";
import { SystemView } from "./components/SystemView";

type TabKey = "video" | "trackpad" | "tabs" | "system";

export function App() {
  const { token, authError, updateToken, connected, state, windows, send } = useControllerSocket();
  const [tab, setTab] = useState<TabKey>("video");
  const [manualToken, setManualToken] = useState("");

  if (!token || authError) {
    return (
      <div className="min-h-screen bg-black flex flex-col justify-center p-6 gap-4">
        <h1 className="text-xl font-bold">LANController Eşleştirme</h1>
        <p className="text-sm text-slate-400">
          {authError
            ? "Token geçersiz veya yenilendi. PC tepsisinden yeni QR kodu okutun."
            : "PC'deki QR kodu okutun veya token girin."}
        </p>
        <input
          value={manualToken}
          onChange={(e) => setManualToken(e.target.value)}
          placeholder="Device Token"
          className="min-h-[48px] px-4 rounded-xl bg-[#0C0C0D] border border-white/10"
        />
        <button
          type="button"
          onClick={() => manualToken.trim() && updateToken(manualToken.trim())}
          className="min-h-[48px] rounded-xl bg-[#E11D48] text-white font-semibold"
        >
          Bağlan
        </button>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-black flex flex-col">
      <header className="px-4 pb-2 safe-top flex items-center justify-between border-b border-white/5">
        <span className="text-sm font-semibold tracking-tight">LANController</span>
        <div className="flex items-center gap-2 text-xs">
          <span className={`w-2 h-2 rounded-full ${connected ? "bg-emerald-500" : "bg-rose-500"}`} />
          <span className="text-slate-400">{state.extensionConnected ? "Opera GX Bağlı" : "PC Modu"}</span>
        </div>
      </header>

      <main className="flex-1 p-4 pb-24 overflow-y-auto">
        {tab === "video" && <VideoRemote media={state.media} popupCount={state.popupCount} send={send} />}
        {tab === "trackpad" && <TrackpadView token={token} send={send} />}
        {tab === "tabs" && <TabsView tabs={state.tabs} popupCount={state.popupCount} send={send} />}
        {tab === "system" && (
          <SystemView audio={state.audio} sleepTimer={state.sleepTimer} windows={windows} send={send} />
        )}
      </main>

      <nav className="fixed bottom-0 inset-x-0 bg-[#0C0C0D]/95 backdrop-blur-md border-t border-white/10 px-2 pt-2 safe-bottom grid grid-cols-4 gap-1">
        {[
          { key: "video" as const, label: "Kumanda", icon: FilmSlate },
          { key: "trackpad" as const, label: "Trackpad", icon: Cursor },
          { key: "tabs" as const, label: "Sekmeler", icon: Browsers },
          { key: "system" as const, label: "PC & Ses", icon: SlidersHorizontal },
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
