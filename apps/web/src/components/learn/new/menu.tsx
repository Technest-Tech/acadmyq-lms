"use client";

import { usePathname } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { cn } from "@/lib/utils";

/**
 * Closes something that is open over the page: on Escape (the focus goes back to what opened it), on
 * a press outside `root`, and when the visitor moves to another page.
 */
export function useDismiss(
  open: boolean,
  close: () => void,
  root: RefObject<HTMLElement | null>,
  opener: RefObject<HTMLElement | null>,
): void {
  const pathname = usePathname();
  const latest = useRef(close);
  useEffect(() => {
    latest.current = close;
  });

  useEffect(() => latest.current(), [pathname]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      latest.current();
      opener.current?.focus();
    };
    const onPress = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) latest.current();
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPress);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onPress);
    };
  }, [open, root, opener]);
}

/** A button and the short list of links under it: the account menu, "More". */
export function LearnMenu({
  trigger,
  label,
  triggerClassName,
  align = "end",
  children,
}: {
  trigger: ReactNode;
  /** Only when the trigger has no words of its own. */
  label?: string;
  triggerClassName?: string;
  align?: "start" | "end";
  children: (close: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const close = () => setOpen(false);
  useDismiss(open, close, root, button);

  return (
    <div ref={root} className="relative">
      <button
        ref={button}
        type="button"
        aria-expanded={open}
        aria-label={label}
        onClick={() => setOpen((v) => !v)}
        className={cn("learn-focus learn-press", triggerClassName)}
      >
        {trigger}
      </button>
      {open && (
        <div
          className={cn(
            "learn-reveal bg-learn-ground border-learn-rule shadow-learn-pop rounded-learn absolute top-full z-50 mt-2 w-64 max-w-[calc(100vw-2.5rem)] border p-2",
            align === "end" ? "end-0" : "start-0",
          )}
        >
          {children(close)}
        </div>
      )}
    </div>
  );
}

/** One line of a menu, 44px tall. */
export const learnMenuItemClass =
  "learn-focus rounded-learn-control hover:bg-learn-tint hover:text-learn-accent flex min-h-11 w-full items-center gap-3 px-3 py-2 text-start text-[0.9375rem] font-bold transition-colors [&_svg]:size-[1.125rem] [&_svg]:shrink-0";
