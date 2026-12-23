"use client";

import { ArrowUp, Loader2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { useLayoutEffect, type KeyboardEvent, type RefObject } from "react";
import { ASSISTANT_QUESTION_MAX } from "@/lib/assistant-api";

/** Room left at which the box starts to count down. */
const COUNT_FROM = 100;

/** A touch keyboard's Enter is how a second line is written; there the button sends. */
export const onTouch = () => typeof window.matchMedia === "function" && window.matchMedia("(pointer: coarse)").matches;

/** The question box: pinned under the conversation, one line tall until more is written. */
export function Composer({
  value,
  onChange,
  onSend,
  busy,
  disabled,
  inputRef,
}: {
  value: string;
  onChange: (value: string) => void;
  onSend: () => void;
  busy: boolean;
  disabled: boolean;
  inputRef: RefObject<HTMLTextAreaElement | null>;
}) {
  const t = useTranslations("assistant");
  const left = ASSISTANT_QUESTION_MAX - value.length;

  useLayoutEffect(() => {
    const box = inputRef.current;
    if (box === null) return;
    box.style.height = "auto";
    box.style.height = `${box.scrollHeight}px`;
  }, [value, inputRef]);

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    // Enter sends, Shift+Enter breaks the line. Not while an input method is still composing a word.
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && !onTouch()) {
      e.preventDefault();
      onSend();
    }
  };

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onSend();
      }}
    >
      <div className="bg-card border-input focus-within:border-primary/60 focus-within:ring-ring/15 flex items-end gap-2 rounded-3xl border p-2 ps-4 shadow-[var(--card-shadow,0_1px_3px_rgb(0_0_0/0.06))] transition-[border-color,box-shadow] focus-within:ring-4">
        <textarea
          ref={inputRef}
          // An empty box reads as the page does; once something is written, as that does.
          dir={value === "" ? undefined : "auto"}
          rows={1}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={onKeyDown}
          maxLength={ASSISTANT_QUESTION_MAX}
          disabled={disabled}
          placeholder={t("placeholder")}
          aria-label={t("placeholder")}
          className="placeholder:text-muted-foreground max-h-44 min-h-10 w-full resize-none bg-transparent py-2 text-base leading-6 outline-none disabled:cursor-not-allowed"
          data-testid="assistant-input"
        />
        {left <= COUNT_FROM && <span className="text-muted-foreground shrink-0 self-center text-xs tabular-nums">{left}</span>}
        <button
          type="submit"
          disabled={busy || disabled || value.trim().length < 2}
          aria-label={t("send")}
          title={t("send")}
          className="bg-primary text-primary-foreground hover:bg-primary/90 focus-visible:ring-ring/50 disabled:bg-muted disabled:text-muted-foreground flex size-10 shrink-0 items-center justify-center rounded-full outline-none transition-colors focus-visible:ring-2 focus-visible:ring-offset-2"
          data-testid="assistant-send"
        >
          {busy ? <Loader2 className="size-5 animate-spin" aria-hidden /> : <ArrowUp className="size-5" aria-hidden />}
        </button>
      </div>
      <p className="text-muted-foreground mt-2 text-center text-xs">{t("readOnly")}</p>
    </form>
  );
}
