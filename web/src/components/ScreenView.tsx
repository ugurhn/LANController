import { useEffect, useRef, useState } from "react";
import { MagnifyingGlassPlus, PaperPlaneRight } from "@phosphor-icons/react";
import { getDict, type Locale } from "../i18n";

interface MonitorMeta {
  index: number;
  left: number;
  top: number;
  width: number;
  height: number;
}

const PRESETS = [
  { key: "low", maxWidth: 720, quality: 45 },
  { key: "med", maxWidth: 960, quality: 60 },
  { key: "high", maxWidth: 1280, quality: 72 },
] as const;

export function ScreenView({
  token,
  send,
  locale,
}: {
  token: string;
  send: (type: string, payload?: Record<string, unknown>) => void;
  locale?: Locale;
}) {
  const t = getDict(locale);
  const [frameUrl, setFrameUrl] = useState<string | null>(null);
  const [monitors, setMonitors] = useState<MonitorMeta[]>([]);
  const [monitorIdx, setMonitorIdx] = useState(0);
  const [presetIdx, setPresetIdx] = useState(1);
  const [zoom2x, setZoom2x] = useState(false);
  const [text, setText] = useState("");
  const currentMonRef = useRef<MonitorMeta>({ index: 0, left: 0, top: 0, width: 1920, height: 1080 });
  const wsRef = useRef<WebSocket | null>(null);
  const prevUrlRef = useRef<string | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);

  useEffect(() => {
    if (!token) return;
    const preset = PRESETS[presetIdx];
    const proto = window.location.protocol === "https:" ? "wss" : "ws";
    const url = `${proto}://${window.location.host}/ws/screen?token=${encodeURIComponent(
      token,
    )}&monitor=${monitorIdx}&max_width=${preset.maxWidth}&quality=${preset.quality}`;
    const ws = new WebSocket(url);
    ws.binaryType = "blob";
    wsRef.current = ws;

    ws.onmessage = (ev) => {
      if (typeof ev.data === "string") {
        const msg = JSON.parse(ev.data);
        if (msg.type === "screen:meta") {
          setMonitors(msg.monitors || []);
          if (msg.monitor) currentMonRef.current = msg.monitor;
        }
        return;
      }
      const nextUrl = URL.createObjectURL(ev.data as Blob);
      if (prevUrlRef.current) URL.revokeObjectURL(prevUrlRef.current);
      prevUrlRef.current = nextUrl;
      setFrameUrl(nextUrl);
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: "next" }));
      }
    };

    return () => {
      ws.close();
      if (prevUrlRef.current) {
        URL.revokeObjectURL(prevUrlRef.current);
        prevUrlRef.current = null;
      }
    };
  }, [token, monitorIdx, presetIdx]);

  const mapTapToAbs = (clientX: number, clientY: number) => {
    const img = imgRef.current;
    const mon = currentMonRef.current;
    if (!img) return { x: mon.left, y: mon.top };
    const r = img.getBoundingClientRect();
    const nx = Math.max(0, Math.min(1, (clientX - r.left) / Math.max(1, r.width)));
    const ny = Math.max(0, Math.min(1, (clientY - r.top) / Math.max(1, r.height)));
    return {
      x: mon.left + Math.round(nx * (mon.width - 1)),
      y: mon.top + Math.round(ny * (mon.height - 1)),
    };
  };

  const presetLabels = [t.qualityLow, t.qualityMed, t.qualityHigh];

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm font-semibold text-slate-100">{t.liveScreenTitle}</span>
        <div className="flex items-center gap-1.5">
          {PRESETS.map((p, idx) => (
            <button
              key={p.key}
              type="button"
              onClick={() => setPresetIdx(idx)}
              className={`min-h-[36px] px-2.5 rounded-lg text-xs ${
                presetIdx === idx ? "bg-[#E11D48] text-white font-medium" : "bg-[#181818] text-slate-300"
              }`}
            >
              {presetLabels[idx]}
            </button>
          ))}
          <button
            type="button"
            onClick={() => setZoom2x((z) => !z)}
            className={`min-h-[36px] px-2.5 rounded-lg text-xs flex items-center gap-1 ${
              zoom2x ? "bg-[#E11D48] text-white" : "bg-[#181818] text-slate-300"
            }`}
          >
            <MagnifyingGlassPlus size={14} /> 2x
          </button>
        </div>
      </div>

      {monitors.length > 1 && (
        <div className="flex gap-2 overflow-x-auto">
          {monitors.map((m) => (
            <button
              key={m.index}
              type="button"
              onClick={() => setMonitorIdx(m.index)}
              className={`min-h-[36px] px-3 rounded-lg text-xs shrink-0 ${
                monitorIdx === m.index ? "bg-[#E11D48] text-white" : "bg-[#181818] text-slate-300"
              }`}
            >
              {t.monitorLabel} {m.index + 1} ({m.width}×{m.height})
            </button>
          ))}
        </div>
      )}

      <div className="rounded-2xl bg-[#0C0C0D] border border-white/10 overflow-auto max-h-[48vh] flex items-center justify-center">
        {frameUrl ? (
          <img
            ref={imgRef}
            src={frameUrl}
            alt={t.liveScreenTitle}
            onClick={(e) => {
              const { x, y } = mapTapToAbs(e.clientX, e.clientY);
              send("input:mouse_click_at", { x, y, button: "left" });
            }}
            style={zoom2x ? { width: "185%", maxWidth: "none" } : undefined}
            className="w-full h-auto cursor-crosshair select-none"
          />
        ) : (
          <div className="h-52 flex items-center justify-center text-xs text-slate-500">
            {t.screenConnecting}
          </div>
        )}
      </div>

      <div className="grid grid-cols-4 gap-2">
        <button
          type="button"
          onClick={() => send("input:mouse_click", { button: "right" })}
          className="min-h-[44px] rounded-xl bg-[#0C0C0D] border border-white/10 text-xs"
        >
          {t.rightClick}
        </button>
        <button
          type="button"
          onClick={() => send("input:mouse_click", { button: "left", double: true })}
          className="min-h-[44px] rounded-xl bg-[#0C0C0D] border border-white/10 text-xs"
        >
          {t.screenDoubleClick}
        </button>
        <button
          type="button"
          onClick={() => send("input:scroll", { dy: 240 })}
          className="min-h-[44px] rounded-xl bg-[#181818] text-xs"
        >
          Scroll ↑
        </button>
        <button
          type="button"
          onClick={() => send("input:scroll", { dy: -240 })}
          className="min-h-[44px] rounded-xl bg-[#181818] text-xs"
        >
          Scroll ↓
        </button>
      </div>

      <div className="flex gap-2">
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && text) {
              send("input:paste_prompt", { text, submit: true });
              setText("");
            }
          }}
          placeholder={t.promptPlaceholder}
          className="flex-1 min-h-[44px] px-3 rounded-xl bg-[#0C0C0D] border border-white/10 text-sm"
        />
        <button
          type="button"
          aria-label={t.sendPromptAria}
          onClick={() => {
            if (!text) return;
            send("input:paste_prompt", { text, submit: true });
            setText("");
          }}
          className="min-w-[46px] min-h-[44px] rounded-xl bg-[#E11D48] text-white flex items-center justify-center"
        >
          <PaperPlaneRight size={18} weight="fill" />
        </button>
      </div>
    </div>
  );
}
