import { useRef, useState } from "react";
import { Browsers, Crosshair, MagnifyingGlassPlus, PaperPlaneRight, Trash } from "@phosphor-icons/react";

export function TrackpadView({
  token,
  send,
}: {
  token: string;
  send: (type: string, payload?: Record<string, unknown>) => void;
}) {
  const [sniper, setSniper] = useState(false);
  const [dragLock, setDragLock] = useState(false);
  const [text, setText] = useState("");
  const [loupeUrl, setLoupeUrl] = useState<string | null>(null);

  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const hadMultiTouch = useRef(false);
  const movedDist = useRef(0);
  const pendingMove = useRef({ dx: 0, dy: 0 });
  const rafId = useRef<number | null>(null);

  const flushMove = () => {
    rafId.current = null;
    if (pendingMove.current.dx !== 0 || pendingMove.current.dy !== 0) {
      send("input:mouse_move", {
        dx: Math.round(pendingMove.current.dx),
        dy: Math.round(pendingMove.current.dy),
      });
      pendingMove.current = { dx: 0, dy: 0 };
    }
  };

  const openLoupe = () => {
    setLoupeUrl(`/api/loupe?token=${encodeURIComponent(token)}&t=${Date.now()}`);
  };

  const sendText = () => {
    if (!text) return;
    send("input:text", { text });
    setText("");
  };

  return (
    <div className="flex flex-col gap-3">
      <div
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
          if (pointers.current.size > 1) hadMultiTouch.current = true;
          if (pointers.current.size === 1) movedDist.current = 0;
        }}
        onPointerMove={(e) => {
          const prev = pointers.current.get(e.pointerId);
          if (!prev) return;
          const rawDx = e.clientX - prev.x;
          const rawDy = e.clientY - prev.y;
          pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
          movedDist.current += Math.hypot(rawDx, rawDy);

          if (pointers.current.size >= 2) {
            if (Math.abs(rawDy) >= 1.5) {
              send("input:scroll", { dy: Math.round(rawDy * -8) });
            }
            return;
          }

          const mult = sniper ? 0.35 : 1.55;
          pendingMove.current.dx += rawDx * mult;
          pendingMove.current.dy += rawDy * mult;
          if (!rafId.current) rafId.current = requestAnimationFrame(flushMove);
        }}
        onPointerUp={(e) => {
          const wasSingleTap = pointers.current.size === 1 && !hadMultiTouch.current && movedDist.current < 6;
          pointers.current.delete(e.pointerId);
          if (pointers.current.size === 0) hadMultiTouch.current = false;
          if (wasSingleTap) send("input:mouse_click", { button: "left" });
        }}
        onPointerCancel={(e) => {
          pointers.current.delete(e.pointerId);
          if (pointers.current.size === 0) hadMultiTouch.current = false;
        }}
        className="h-60 rounded-3xl bg-[#0C0C0D] border border-white/10 touch-none flex flex-col items-center justify-center gap-1 text-xs text-slate-500"
      >
        <span className="font-medium text-slate-400">
          TRACKPAD ({sniper ? "HASSAS MOD" : "NORMAL"})
        </span>
        <span className="text-[11px] text-slate-600">Tek parmak fare · İki parmak kaydırma · Dokun tıkla</span>
      </div>

      <div className="grid grid-cols-4 gap-2">
        <button
          type="button"
          onClick={() => send("input:mouse_click", { button: "left" })}
          className="min-h-[48px] rounded-xl bg-[#0C0C0D] border border-white/10 text-sm font-medium"
        >
          Sol Tık
        </button>
        <button
          type="button"
          onClick={() => send("input:mouse_click", { button: "right" })}
          className="min-h-[48px] rounded-xl bg-[#0C0C0D] border border-white/10 text-sm font-medium"
        >
          Sağ Tık
        </button>
        <button
          type="button"
          onClick={() => setSniper((v) => !v)}
          className={`min-h-[48px] rounded-xl flex items-center justify-center gap-1 text-xs font-medium ${
            sniper ? "bg-[#E11D48] text-white" : "bg-[#0C0C0D] border border-white/10"
          }`}
        >
          <Crosshair size={18} /> Hassas
        </button>
        <button
          type="button"
          onClick={openLoupe}
          className="min-h-[48px] rounded-xl bg-[#0C0C0D] border border-white/10 flex items-center justify-center gap-1 text-xs font-medium"
        >
          <MagnifyingGlassPlus size={18} /> Büyüteç
        </button>
      </div>

      <div className="grid grid-cols-4 gap-2">
        <button
          type="button"
          onClick={() => send("input:scroll", { dy: 240 })}
          className="min-h-[44px] rounded-xl bg-[#181818] text-xs"
        >
          Yukarı
        </button>
        <button
          type="button"
          onClick={() => send("input:scroll", { dy: -240 })}
          className="min-h-[44px] rounded-xl bg-[#181818] text-xs"
        >
          Aşağı
        </button>
        <button
          type="button"
          onClick={() => {
            const next = !dragLock;
            setDragLock(next);
            send(next ? "input:mouse_down" : "input:mouse_up", { button: "left" });
          }}
          className={`min-h-[44px] rounded-xl text-xs ${dragLock ? "bg-[#E11D48] text-white" : "bg-[#181818]"}`}
        >
          Sürükle
        </button>
        <button
          type="button"
          onClick={() => send("tabs:close_popup")}
          className="min-h-[44px] rounded-xl bg-[#181818] text-xs flex items-center justify-center gap-1"
        >
          <Trash size={15} /> Reklam Sil
        </button>
      </div>

      <div className="flex gap-2">
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              sendText();
              send("input:hotkey", { keys: ["enter"] });
            }
          }}
          placeholder="Yaz veya dikte ile söyle..."
          className="flex-1 min-h-[46px] px-4 rounded-xl bg-[#0C0C0D] border border-white/10 text-sm text-slate-50"
        />
        <button
          type="button"
          aria-label="Metni Gönder"
          onClick={sendText}
          className="min-w-[48px] min-h-[46px] rounded-xl bg-[#E11D48] text-white flex items-center justify-center"
        >
          <PaperPlaneRight size={20} weight="fill" />
        </button>
      </div>

      <div className="grid grid-cols-5 gap-2">
        <button
          type="button"
          onClick={() => send("input:hotkey", { keys: ["enter"] })}
          className="min-h-[44px] rounded-xl bg-[#0C0C0D] border border-white/10 text-xs"
        >
          Enter
        </button>
        <button
          type="button"
          onClick={() => send("input:hotkey", { keys: ["backspace"] })}
          className="min-h-[44px] rounded-xl bg-[#0C0C0D] border border-white/10 text-xs"
        >
          Sil
        </button>
        <button
          type="button"
          onClick={() => send("input:hotkey", { keys: ["escape"] })}
          className="min-h-[44px] rounded-xl bg-[#0C0C0D] border border-white/10 text-xs"
        >
          Esc
        </button>
        <button
          type="button"
          onClick={() => send("input:hotkey", { keys: ["f11"] })}
          className="min-h-[44px] rounded-xl bg-[#0C0C0D] border border-white/10 text-xs"
        >
          F11
        </button>
        <button
          type="button"
          onClick={() => send("system:focus_opera")}
          className="min-h-[44px] rounded-xl bg-[#0C0C0D] border border-white/10 text-xs flex items-center justify-center gap-1"
        >
          <Browsers size={15} /> Opera
        </button>
      </div>

      {loupeUrl && (
        <div
          className="fixed inset-0 z-50 bg-black/85 flex flex-col items-center justify-center gap-4 p-6"
          onClick={() => setLoupeUrl(null)}
        >
          <img src={loupeUrl} alt="Cursor Loupe" className="w-64 h-64 rounded-2xl border border-rose-500/60" />
          <div className="flex gap-3">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                openLoupe();
              }}
              className="min-h-[44px] px-4 rounded-xl bg-[#181818] text-xs font-medium"
            >
              Yenile
            </button>
            <button
              type="button"
              onClick={() => setLoupeUrl(null)}
              className="min-h-[44px] px-4 rounded-xl bg-[#E11D48] text-white text-xs font-medium"
            >
              Kapat
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
