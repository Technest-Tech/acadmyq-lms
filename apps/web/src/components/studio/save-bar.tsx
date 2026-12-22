import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/** The one thing worth saying in the bar now, and how it reads. */
export interface SaveBarLine {
  tone: "ok" | "wait" | "bad" | "muted";
  text: string;
}

/**
 * The bar that stays at the foot of a page with something to save. At its start, one line: what went
 * wrong, what was just done, or what is still unsaved. At its end, the page's actions, the main one
 * last. One per page.
 */
export function StudioSaveBar({ line, children }: { line: SaveBarLine | null; children: ReactNode }) {
  return (
    <div
      data-testid="save-bar"
      className="bg-studio-surface border-studio-rule sticky bottom-3 z-10 mt-[14px] flex flex-wrap items-center justify-end gap-2.5 rounded-[14px] border p-[13px] md:mt-5"
    >
      <p
        role={line?.tone === "bad" ? "alert" : "status"}
        className={cn(
          "min-w-0 flex-1 basis-52 text-sm leading-[1.7] font-bold empty:hidden",
          line?.tone === "bad" && "text-studio-bad",
          line?.tone === "ok" && "text-studio-ok",
          line?.tone === "wait" && "text-studio-wait",
          line?.tone === "muted" && "text-studio-muted font-normal",
        )}
      >
        {line?.text}
      </p>
      {children}
    </div>
  );
}
