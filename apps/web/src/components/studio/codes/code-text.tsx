import { cn } from "@/lib/utils";

/** The code itself: Latin letters, read left to right in either language. */
export function CodeText({ code, className }: { code: string; className?: string }) {
  return (
    <bdi dir="ltr" className={cn("text-studio-ink font-mono text-[15px] font-bold tracking-wide whitespace-nowrap", className)}>
      {code}
    </bdi>
  );
}
