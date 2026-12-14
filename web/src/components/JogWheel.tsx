import { useRef, useState } from "react";
import { getDict, type Locale } from "../i18n";

export function computeJogDeltaSeconds(dxPx: number): number {
  const sign = Math.sign(dxPx);
  const mag = Math.abs(dxPx);
  return Number((sign * (mag * 0.08 + mag * mag * 0.004)).toFixed(1));
}

export function JogWheel({
  onSeekDelta,
  locale,
}: {
  onSeekDelta: (delta: number) => void;
  locale?: Locale;
}) {
  const t = getDict(locale);
  const startX = useRef<number | null>(null);
  const [deltaPreview, setDeltaPreview] = useState(0);

  return (
    <div
      role="slider"
      aria-label={t.jogLabel}
      aria-valuenow={deltaPreview}
      tabIndex={0}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        startX.current = e.clientX;
      }}
      onPointerMove={(e) => {
        if (startX.current === null) return;
        setDeltaPreview(computeJogDeltaSeconds(e.clientX - startX.current));
      }}
      onPointerUp={() => {
        if (startX.current !== null && Math.abs(deltaPreview) >= 0.5) {
          onSeekDelta(deltaPreview);
        }
        startX.current = null;
        setDeltaPreview(0);
      }}
      onPointerCancel={() => {
        startX.current = null;
        setDeltaPreview(0);
      }}
      className="relative h-12 rounded-2xl bg-[#181818] border border-white/10 flex items-center justify-center touch-none cursor-ew-resize overflow-hidden"
    >
      <div className="flex gap-2 opacity-30 pointer-events-none">
        {Array.from({ length: 19 }).map((_, i) => (
          <span
            key={i}
            className={`w-0.5 rounded-full bg-slate-300 ${i === 9 ? "h-6 bg-rose-500 opacity-100" : "h-3"}`}
          />
        ))}
      </div>
      <span className="absolute text-xs font-medium tracking-wide text-slate-200 tabular-mono">
        {deltaPreview === 0 ? t.jogIdle : `${deltaPreview > 0 ? "+" : ""}${deltaPreview}s`}
      </span>
    </div>
  );
}
