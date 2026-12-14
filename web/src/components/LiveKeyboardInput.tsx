import { useRef, useState } from "react";
import { Keyboard } from "@phosphor-icons/react";
import { getDict, type Locale } from "../i18n";

export function LiveKeyboardInput({
  send,
  locale,
  showQuickKeys = true,
}: {
  send: (type: string, payload?: Record<string, unknown>) => void;
  locale?: Locale;
  showQuickKeys?: boolean;
}) {
  const t = getDict(locale);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [focused, setFocused] = useState(false);

  const resetSentinel = (el: HTMLInputElement) => {
    el.value = " ";
    try {
      el.setSelectionRange(1, 1);
    } catch {
      // Ignore selection error on unsupported input states
    }
  };

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const el = e.currentTarget;
    const raw = el.value;
    if (raw === "") {
      if (focused) {
        send("input:hotkey", { keys: ["backspace"] });
        resetSentinel(el);
      }
      return;
    }
    const typed = raw.startsWith(" ") ? raw.slice(1) : raw;
    if (typed.length > 0) {
      const parts = typed.split("\n");
      parts.forEach((part, idx) => {
        if (part.length > 0) {
          send("input:text", { text: part });
        }
        if (idx < parts.length - 1) {
          send("input:hotkey", { keys: ["enter"] });
        }
      });
    }
    if (focused) {
      resetSentinel(el);
    } else {
      el.value = "";
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Backspace") {
      e.preventDefault();
      send("input:hotkey", { keys: ["backspace"] });
      resetSentinel(e.currentTarget);
    } else if (e.key === "Enter") {
      e.preventDefault();
      send("input:hotkey", { keys: ["enter"] });
    } else if (e.key === "Escape") {
      e.preventDefault();
      send("input:hotkey", { keys: ["escape"] });
    } else if (e.key === "Tab") {
      e.preventDefault();
      send("input:hotkey", { keys: ["tab"] });
    }
  };

  return (
    <div className="flex flex-col gap-1.5">
      <div className="relative flex items-center bg-[#0C0C0D] border border-white/10 rounded-xl px-3 min-h-[44px]">
        <Keyboard size={18} className="text-[#E11D48] shrink-0 mr-2" />
        <input
          ref={inputRef}
          type="text"
          aria-label={t.liveKeyboardLabel}
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="none"
          spellCheck={false}
          defaultValue=""
          onFocus={(e) => {
            setFocused(true);
            resetSentinel(e.currentTarget);
          }}
          onBlur={(e) => {
            setFocused(false);
            e.currentTarget.value = "";
          }}
          onChange={handleChange}
          onKeyDown={handleKeyDown}
          placeholder={t.liveKeyboardPlaceholder}
          className="w-full bg-transparent text-sm text-slate-100 outline-none placeholder:text-slate-400"
        />
      </div>
      {showQuickKeys && (
        <div className="grid grid-cols-5 gap-1.5">
          <button
            type="button"
            onClick={() => send("input:hotkey", { keys: ["escape"] })}
            className="min-h-[36px] rounded-lg bg-[#181818] text-[11px] text-slate-200"
          >
            Esc
          </button>
          <button
            type="button"
            onClick={() => send("input:hotkey", { keys: ["tab"] })}
            className="min-h-[36px] rounded-lg bg-[#181818] text-[11px] text-slate-200"
          >
            Tab
          </button>
          <button
            type="button"
            onClick={() => send("input:hotkey", { keys: ["space"] })}
            className="min-h-[36px] rounded-lg bg-[#181818] text-[11px] text-slate-200"
          >
            Space
          </button>
          <button
            type="button"
            onClick={() => send("input:hotkey", { keys: ["backspace"] })}
            className="min-h-[36px] rounded-lg bg-[#181818] text-[11px] text-slate-200"
          >
            {t.del}
          </button>
          <button
            type="button"
            onClick={() => send("input:hotkey", { keys: ["enter"] })}
            className="min-h-[36px] rounded-lg bg-[#E11D48] text-white text-[11px] font-medium"
          >
            Enter
          </button>
        </div>
      )}
    </div>
  );
}
