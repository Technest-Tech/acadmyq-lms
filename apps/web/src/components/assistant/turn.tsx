"use client";

import { Check, Copy, RotateCcw, Sparkles } from "lucide-react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { useAuth } from "@/components/auth-provider";
import { Octagram } from "@/components/ornaments";
import { academyFormat } from "@/lib/academy-clock";
import { useCentreLook } from "@/lib/capabilities";
import { cn } from "@/lib/utils";
import { Answer } from "./answer";

/** Why a question has no answer under it. Each is a sentence in the `assistant.note` messages. */
export type Note = "capped" | "rateLimited" | "refused" | "failed";

export interface Turn {
  key: string;
  question: string;
  answer: string | null;
  note: Note | null;
  pending: boolean;
  /** When it was asked. */
  at: string;
  /** The look-ups the answer was read from. */
  sources: readonly string[];
}

/** The page each look-up reads, so a number can be checked where it lives. `can` = any of these opens it. */
const PAGES: Record<string, { href: string; label: string; can: readonly string[] }> = {
  lessons: { href: "/attendance", label: "attendance", can: ["session.read"] },
  unmarked_lessons: { href: "/attendance", label: "attendance", can: ["session.read"] },
  bills: { href: "/invoices", label: "invoices", can: ["invoice.read"] },
  bills_summary: { href: "/invoices", label: "invoices", can: ["invoice.read"] },
  students: { href: "/students", label: "students", can: ["student.read"] },
  student_file: { href: "/students", label: "students", can: ["student.read"] },
  teachers: { href: "/teachers", label: "teachers", can: ["teacher.read"] },
  teacher_performance: { href: "/teacher-quality", label: "teacherQuality", can: ["teacher_quality.insights", "teacher_quality.read"] },
  trials: { href: "/trials", label: "trials", can: ["trial.read"] },
  leads: { href: "/crm", label: "crm", can: ["crm.read"] },
  packages: { href: "/packages", label: "packages", can: ["package.read"] },
  packages_summary: { href: "/packages", label: "packages", can: ["package.read"] },
  salaries: { href: "/payroll", label: "payroll", can: ["payout.read"] },
  whatsapp_replies: { href: "/whatsapp", label: "whatsapp", can: ["settings.manage"] },
  whatsapp_conversations: { href: "/whatsapp", label: "whatsapp", can: ["settings.manage"] },
  whatsapp_messages: { href: "/whatsapp", label: "whatsapp", can: ["settings.manage"] },
  whatsapp_payment_requests: { href: "/whatsapp", label: "whatsapp", can: ["settings.manage"] },
  whatsapp_notes: { href: "/whatsapp", label: "whatsapp", can: ["settings.manage"] },
};

/** How long a look-up may take before the page says it is still at it. */
const SLOW_AFTER_MS = 8000;

/** The assistant's mark: the panel's own star, which turns while it is looking. A centre has no star. */
export function AssistantMark({ working = false, className }: { working?: boolean; className?: string }) {
  const Icon = useCentreLook() ? Sparkles : Octagram;
  return (
    <span className={cn("bg-primary/10 text-primary flex size-8 shrink-0 items-center justify-center rounded-full", className)} aria-hidden>
      <Icon className={cn("size-1/2", working && "animate-spin [animation-duration:2.4s] motion-reduce:animate-none")} />
    </span>
  );
}

function Thinking() {
  const t = useTranslations("assistant");
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), SLOW_AFTER_MS);
    return () => clearTimeout(timer);
  }, []);
  return <p className="text-muted-foreground pt-1 text-[0.9375rem]">{t(slow ? "stillThinking" : "thinking")}</p>;
}

function CopyButton({ text }: { text: string }) {
  const t = useTranslations("assistant");
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(timer);
  }, [copied]);
  const Icon = copied ? Check : Copy;
  return (
    <button
      type="button"
      onClick={() => {
        navigator.clipboard?.writeText(text).then(
          () => setCopied(true),
          () => undefined,
        );
      }}
      className="text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:ring-ring/50 inline-flex h-8 items-center gap-1.5 rounded-lg px-2 text-xs font-medium outline-none transition-colors focus-visible:ring-2"
      data-testid="assistant-copy"
    >
      <Icon className="size-3.5" aria-hidden />
      {t(copied ? "copied" : "copy")}
    </button>
  );
}

/** One question and what came of it: the question in a bubble, the answer straight on the page. */
export function TurnView({ turn, busy, onRetry }: { turn: Turn; busy: boolean; onRetry: () => void }) {
  const t = useTranslations("assistant");
  const tNav = useTranslations("nav");
  const locale = useLocale();
  const { can } = useAuth();

  const pages = [...new Map(turn.sources.flatMap((name) => (PAGES[name] === undefined ? [] : [[PAGES[name].href, PAGES[name]] as const]))).values()].filter(
    (page) => page.can.some((code) => can(code)),
  );

  return (
    <article className="space-y-4" data-testid="assistant-turn">
      <div className="flex justify-end">
        <p dir="auto" className="bg-primary/10 max-w-[85%] whitespace-pre-wrap break-words rounded-3xl rounded-ee-lg px-4 py-2.5 text-[0.9375rem] leading-relaxed">
          {turn.question}
        </p>
      </div>
      <div className="flex gap-3">
        <AssistantMark working={turn.pending} className="max-sm:size-7" />
        <div className="min-w-0 flex-1 pt-0.5" aria-live="polite" aria-busy={turn.pending}>
          {turn.pending ? (
            <Thinking />
          ) : turn.answer !== null ? (
            <>
              <Answer text={turn.answer} />
              <div className="mt-3 flex flex-wrap items-center gap-x-1 gap-y-2">
                {pages.length > 0 && (
                  <span className="me-2 flex flex-wrap items-center gap-1.5" data-testid="assistant-sources">
                    <span className="text-muted-foreground text-xs">{t("sources")}</span>
                    {pages.map((page) => (
                      <Link
                        key={page.href}
                        href={page.href}
                        className="border-border bg-card hover:border-primary/40 hover:text-primary focus-visible:ring-ring/50 inline-flex h-8 items-center rounded-full border px-3 text-xs font-semibold outline-none transition-colors focus-visible:ring-2"
                      >
                        {tNav(page.label)}
                      </Link>
                    ))}
                  </span>
                )}
                <CopyButton text={turn.answer} />
                <time dateTime={turn.at} className="text-muted-foreground px-1 text-xs tabular-nums">
                  {academyFormat(locale, { hour: "numeric", minute: "2-digit" }).format(new Date(turn.at))}
                </time>
              </div>
            </>
          ) : (
            <div data-testid="assistant-note" className="border-s-2 border-amber-400 ps-3 text-[0.9375rem] leading-relaxed">
              <p>{t(`note.${turn.note ?? "failed"}`)}</p>
              {(turn.note === "failed" || turn.note === "rateLimited") && (
                <button
                  type="button"
                  onClick={onRetry}
                  disabled={busy}
                  className="text-primary focus-visible:ring-ring/50 mt-1 inline-flex min-h-8 items-center gap-1.5 rounded text-sm font-semibold underline-offset-4 outline-none hover:underline focus-visible:ring-2 disabled:opacity-60"
                >
                  <RotateCcw className="size-3.5" aria-hidden />
                  {t("retry")}
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </article>
  );
}
