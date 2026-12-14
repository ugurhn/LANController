import { X } from "@phosphor-icons/react";
import { getDict, type Locale } from "../i18n";
import type { MediaState } from "../types/protocol";

export function EpisodesDrawer({
  open,
  media,
  onClose,
  send,
  locale,
}: {
  open: boolean;
  media: MediaState;
  onClose: () => void;
  send: (type: string, payload?: Record<string, unknown>) => void;
  locale?: Locale;
}) {
  if (!open) return null;
  const t = getDict(locale);

  return (
    <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-end">
      <div className="w-full max-h-[75vh] bg-[#0C0C0D] border-t border-white/10 rounded-t-3xl p-5 safe-bottom flex flex-col gap-4 overflow-y-auto">
        <div className="flex items-center justify-between">
          <h3 className="text-base font-semibold text-slate-50">{t.episodesSources}</h3>
          <button
            type="button"
            aria-label={t.close}
            onClick={onClose}
            className="min-w-[44px] min-h-[44px] rounded-full bg-[#181818] flex items-center justify-center"
          >
            <X size={20} />
          </button>
        </div>

        {media.sources.length > 0 && (
          <div className="flex flex-col gap-2">
            <span className="text-xs uppercase tracking-wider text-slate-400">{t.sourcesHeading}</span>
            <div className="flex flex-wrap gap-2">
              {media.sources.map((src) => (
                <button
                  key={src.id}
                  type="button"
                  onClick={() => {
                    send("browser:select_source", { id: src.id });
                    onClose();
                  }}
                  className={`min-h-[44px] px-4 rounded-xl text-sm font-medium ${
                    src.active ? "bg-[#E11D48] text-white" : "bg-[#181818] text-slate-200"
                  }`}
                >
                  {src.label}
                </button>
              ))}
            </div>
          </div>
        )}

        {media.episodes.length > 0 && (
          <div className="flex flex-col gap-2">
            <span className="text-xs uppercase tracking-wider text-slate-400">{t.episodesHeading}</span>
            <div className="grid grid-cols-2 gap-2">
              {media.episodes.map((ep) => (
                <button
                  key={ep.id}
                  type="button"
                  onClick={() => {
                    send("browser:select_episode", { id: ep.id });
                    onClose();
                  }}
                  className={`min-h-[44px] px-3 rounded-xl text-sm text-left truncate ${
                    ep.active ? "bg-[#E11D48] text-white font-semibold" : "bg-[#181818] text-slate-200"
                  }`}
                >
                  {ep.label}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
