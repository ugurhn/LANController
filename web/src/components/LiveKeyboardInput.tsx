import { useRef } from "react";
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
  const prevRef = useRef<string>("");

  const syncDiff = (next: string) => {
    const prev = prevRef.current;
    if (prev === next) return;

    let prefix = 0;
    const minLen = Math.min(prev.length, next.length);
    while (prefix < minLen && prev[prefix] === next[prefix]) {
      prefix += 1;
    }

    const deletions = prev.length - prefix;
    for (let i = 0; i < deletions; i++) {
      send("input:hotkey", { keys: ["backspace"] });
    }

    const inserted = next.slice(prefix);
    if (inserted.length > 0) {
      const parts = inserted.split("\n");
      parts.forEach((part, idx) => {
        if (part.length > 0) {
          send("input:text", { text: part });
        }
        if (idx < parts.length - 1) {
          send("input:hotkey", { keys: ["enter"] });
        }
      });
    }
    prevRef.current = next;
  };

  const clearInput = (el?: HTMLInputElement | null) => {
    prevRef.current = "";
    if (el) el.value = "";
  };

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const el = e.currentTarget;
    syncDiff(el.value);
    // Only clear after word boundary/space when long, never mid-word while Android IME composes
    if (el.value.length > 64 && el.value.endsWith(" ")) {
      clearInput(el);
    }
  };

  const handleBeforeInput = (e: React.FormEvent<HTMLInputElement>) => {
    const native = e.nativeEvent as InputEvent | undefined;
    if (native?.inputType === "deleteContentBackward" && e.currentTarget.value.length === 0) {
      send("input:hotkey", { keys: ["backspace"] });
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    const el = e.currentTarget;
    if (e.key === "Backspace") {
      e.preventDefault();
      send("input:hotkey", { keys: ["backspace"] });
      if (el.value.length > 0) {
        const trimmed = el.value.slice(0, -1);
        el.value = trimmed;
        prevRef.current = trimmed;
      }
    } else if (e.key === "Enter") {
      e.preventDefault();
      send("input:hotkey", { keys: ["enter"] });
      clearInput(el);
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
          onBeforeInput={handleBeforeInput}
          onBlur={(e) => clearInput(e.currentTarget)}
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
