import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/** The one thing worth saying now, and how it reads. */
export interface EditorLine {
  tone: "ok" | "wait" | "bad" | "muted";
  text: string;
}

const LINE: Record<EditorLine["tone"], string> = {
  ok: "text-studio-ok",
  wait: "text-studio-wait",
  bad: "text-studio-bad",
  muted: "text-studio-muted font-normal",
};

/**
 * The bar that stays at the foot of an editor page, as on the course editor: at its start what went
 * wrong, what was just done or what is still unsaved; at its end the buttons, the main one last.
 */
export function StudioEditorBar({
  line,
  children,
}: {
  line: EditorLine | null;
  children: ReactNode;
}) {
  return (
    <div
      data-testid="save-bar"
      className="bg-studio-surface border-studio-rule sticky bottom-3 z-10 mt-[14px] flex flex-wrap items-center justify-end gap-2.5 rounded-[14px] border p-[13px] md:mt-5"
    >
      <p
        role={line?.tone === "bad" ? "alert" : "status"}
        className={cn(
          "min-w-0 flex-1 basis-52 text-sm leading-[1.7] font-bold empty:hidden",
          line && LINE[line.tone],
        )}
      >
        {line?.text}
      </p>
      {children}
    </div>
  );
}
