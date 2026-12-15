"use client";

import { ExternalLink, FileAudio, FileImage, FileText, FileVideo, Paperclip } from "lucide-react";
import { useSyncExternalStore } from "react";
import type { LucideIcon } from "lucide-react";
import type { PortalFile, PortalInvoice, PortalLessonStatus } from "@/lib/portal-api";
import type { LevelLabel } from "@/lib/levels";
import { COPY, type Lang, fileSize, num } from "./copy";

// ── The viewer's clock ──────────────────────────────────────────────────────

const noSubscription = () => () => {};
let clientNow: number | null = null;

function browserTimeZone(): string | null {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || null;
  } catch {
    return null;
  }
}

/**
 * Times in the PARENT's zone — many families live abroad from their academy. The server renders in
 * the academy's zone (the only one it knows) and hydration switches to the browser's, through
 * useSyncExternalStore so the first client render matches the server's HTML exactly.
 */
export function useViewerClock(academyTz: string, renderedAt: number): { tz: string; now: number } {
  const tz = useSyncExternalStore(noSubscription, () => browserTimeZone() ?? academyTz, () => academyTz);
  const now = useSyncExternalStore(noSubscription, () => (clientNow ??= Date.now()), () => renderedAt);
  return { tz, now };
}

// ── The pages ───────────────────────────────────────────────────────────────

export const SECTIONS = ["home", "lessons", "homework", "reports", "bills"] as const;
export type Section = (typeof SECTIONS)[number];

export function isSection(value: unknown): value is Section {
  return typeof value === "string" && (SECTIONS as readonly string[]).includes(value);
}

/** What every page needs to draw a row: the words, the clock, and who is who. */
export interface ViewCtx {
  lang: Lang;
  tz: string;
  now: number;
  /** The link's own token — a file opens through `/p/{token}/file/{id}`. */
  token: string;
  hueOf: Map<string, Hue>;
  nameOf: Map<string, string>;
  /** Name the child on each row — only when several children are shown together. */
  showChild: boolean;
  /** The centre's word for its classification (lib/levels.ts). */
  word: LevelLabel;
  go: (section: Section) => void;
}

// ── Look ────────────────────────────────────────────────────────────────────

/** One colour per child, by position — stable across pages so a parent learns "Sara is violet". */
export const HUES = [
  { avatar: "bg-[#12233d] text-white", edge: "bg-[#12233d]", dot: "bg-[#12233d]" },
  { avatar: "bg-[#8a5a12] text-white", edge: "bg-[#b8862b]", dot: "bg-[#b8862b]" },
  { avatar: "bg-teal-700 text-white", edge: "bg-teal-600", dot: "bg-teal-600" },
  { avatar: "bg-violet-700 text-white", edge: "bg-violet-600", dot: "bg-violet-600" },
  { avatar: "bg-rose-700 text-white", edge: "bg-rose-600", dot: "bg-rose-600" },
  { avatar: "bg-sky-700 text-white", edge: "bg-sky-600", dot: "bg-sky-600" },
] as const;
export type Hue = (typeof HUES)[number];

/** The page's one surface: white on the cool paper, a hairline instead of a shadow. */
export const SURFACE = "rounded-2xl bg-white ring-1 ring-[#12233d]/[0.08]";

/** Headings and the big numbers speak in Almarai's extra bold; everything else stays in Tajawal. */
export const DISPLAY = "font-[family-name:var(--font-centre),var(--font-sans)] font-extrabold";

export const STATUS_TONE: Record<PortalLessonStatus, string> = {
  SCHEDULED: "bg-slate-100 text-slate-700",
  ATTENDED: "bg-emerald-50 text-emerald-800",
  LATE: "bg-amber-50 text-amber-900",
  ABSENT: "bg-rose-50 text-rose-800",
  EXCUSED: "bg-amber-50 text-amber-900",
  CANCELLED: "bg-slate-100 text-slate-500",
  CANCELLED_BY_TEACHER: "bg-slate-100 text-slate-500",
  CANCELLED_BY_STUDENT: "bg-slate-100 text-slate-500",
  HELD: "bg-slate-100 text-slate-700",
};

export const INVOICE_TONE: Record<PortalInvoice["state"], string> = {
  PAID: "bg-emerald-50 text-emerald-800",
  PARTIAL: "bg-amber-50 text-amber-900",
  UNPAID: "bg-rose-50 text-rose-800",
};

export function initial(name: string): string {
  return Array.from(name.trim())[0]?.toUpperCase() ?? "•";
}

export function Avatar({ name, hue, size = "md" }: { name: string; hue: Hue; size?: "sm" | "md" | "lg" }) {
  const box = size === "lg" ? "size-12 text-lg" : size === "md" ? "size-9 text-sm" : "size-6 text-[11px]";
  return (
    <span aria-hidden className={`flex shrink-0 items-center justify-center rounded-full font-bold ${box} ${hue.avatar}`}>
      {initial(name)}
    </span>
  );
}

export function Pill({ tone, children }: { tone: string; children: React.ReactNode }) {
  return <span className={`inline-flex shrink-0 items-center rounded-full px-2.5 py-0.5 text-xs font-bold ${tone}`}>{children}</span>;
}

export function PageTitle({ children, note }: { children: React.ReactNode; note?: React.ReactNode }) {
  return (
    <div className="mb-4">
      <h1 className={`${DISPLAY} text-2xl leading-tight text-[#12233d]`}>{children}</h1>
      {note && <p className="mt-1 text-sm text-slate-500">{note}</p>}
    </div>
  );
}

export function SectionTitle({ children, count }: { children: React.ReactNode; count?: number }) {
  return (
    <h2 className="mb-2.5 flex items-baseline gap-2 text-[15px] font-bold text-[#12233d]">
      {children}
      {count !== undefined && count > 0 && <span className="text-xs font-medium text-slate-400 tabular-nums">{count}</span>}
    </h2>
  );
}

export function Empty({ children }: { children: React.ReactNode }) {
  return <p className="rounded-2xl border border-dashed border-slate-300 px-5 py-8 text-center text-sm text-slate-500">{children}</p>;
}

/** Two or three views of one page, switched in place. */
export function Segmented<T extends string>({
  value,
  onChange,
  options,
  label,
}: {
  value: T;
  onChange: (next: T) => void;
  options: { key: T; label: string; count?: number }[];
  label: string;
}) {
  return (
    <div role="tablist" aria-label={label} className="mb-5 flex gap-1 rounded-xl bg-[#12233d]/[0.06] p-1">
      {options.map((o) => {
        const on = o.key === value;
        return (
          <button
            key={o.key}
            type="button"
            role="tab"
            aria-selected={on}
            data-testid={`parent-seg-${o.key}`}
            onClick={() => onChange(o.key)}
            className={`flex flex-1 items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-sm font-bold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#b8862b] ${
              on ? "bg-white text-[#12233d] shadow-sm" : "text-slate-600 hover:text-[#12233d]"
            }`}
          >
            {o.label}
            {o.count !== undefined && o.count > 0 && (
              <span className={`rounded-full px-1.5 text-[11px] leading-5 tabular-nums ${on ? "bg-[#12233d] text-white" : "bg-white/70 text-slate-600"}`}>
                {o.count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

// ── Progress ────────────────────────────────────────────────────────────────

const METER_TONE = {
  navy: "bg-[#12233d]",
  gold: "bg-[#b8862b]",
  good: "bg-emerald-600",
  warn: "bg-amber-500",
  bad: "bg-rose-500",
} as const;
export type MeterTone = keyof typeof METER_TONE;

/** A progress bar that says what it measures: the label, the count in words, then the bar. */
export function Meter({
  label,
  value,
  max,
  text,
  tone = "navy",
  note,
  testId,
}: {
  label: string;
  value: number;
  max: number;
  /** "8 of 12 lessons" — the bar's reading, in words. */
  text: string;
  tone?: MeterTone;
  note?: React.ReactNode;
  testId?: string;
}) {
  const pct = max > 0 ? Math.min(100, Math.max(0, Math.round((value / max) * 100))) : 0;
  return (
    <div data-testid={testId}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
        <span className="text-[13px] font-bold text-slate-700">{label}</span>
        <span className="text-xs text-slate-500 tabular-nums">{text}</span>
      </div>
      <div
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={pct}
        aria-valuetext={text}
        className="mt-1.5 h-2.5 overflow-hidden rounded-full bg-slate-100"
      >
        <div className={`h-full rounded-full ${METER_TONE[tone]}`} style={{ width: `${pct}%` }} />
      </div>
      {note && <p className="mt-1 text-xs text-slate-500">{note}</p>}
    </div>
  );
}

/**
 * The month as its lessons: one segment each — taken, missed, still to come. A parent reads "how is
 * the month going" off it without a number; the legend under it says the numbers anyway.
 */
export function LessonTrack({
  attended,
  absent,
  remaining,
  lang,
}: {
  attended: number;
  absent: number;
  remaining: number;
  lang: Lang;
}) {
  const t = COPY[lang];
  const total = attended + absent + remaining;
  // Past ~30 lessons a segment is a sliver: the same three parts then draw as one proportional bar.
  const segmented = total > 0 && total <= 30;
  const parts = [
    { key: "attended", n: attended, fill: "bg-emerald-600", label: t.track.attended },
    { key: "absent", n: absent, fill: "bg-rose-500", label: t.track.absent },
    { key: "remaining", n: remaining, fill: "bg-slate-200", label: t.track.remaining },
  ] as const;

  return (
    <div data-testid="parent-month-track">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
        <span className="text-[13px] font-bold text-slate-700">{t.track.title}</span>
        <span className="text-xs text-slate-500 tabular-nums">{total > 0 ? t.track.done(attended + absent, total) : t.track.none}</span>
      </div>
      <div
        role="progressbar"
        aria-label={t.track.title}
        aria-valuemin={0}
        aria-valuemax={Math.max(total, 1)}
        aria-valuenow={attended + absent}
        aria-valuetext={t.track.done(attended + absent, total)}
        className={`mt-1.5 flex h-2.5 ${segmented ? "gap-[3px]" : "overflow-hidden rounded-full"} ${total === 0 ? "rounded-full bg-slate-100" : ""}`}
      >
        {segmented
          ? parts.flatMap((p) =>
              Array.from({ length: p.n }, (_, i) => <span key={`${p.key}-${i}`} className={`h-full min-w-0 flex-1 rounded-full ${p.fill}`} />),
            )
          : parts.map((p) => (p.n > 0 ? <span key={p.key} className={`h-full ${p.fill}`} style={{ flexGrow: p.n }} /> : null))}
      </div>
      {total > 0 && (
        <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600">
          {parts.map((p) => (
            <li key={p.key} className="inline-flex items-center gap-1.5" data-testid={`parent-track-${p.key}`}>
              <span className={`size-2 rounded-full ${p.fill}`} aria-hidden />
              {p.label} <b className="font-bold text-[#12233d] tabular-nums">{num(p.n, lang)}</b>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** The attendance rate as a ring — the one number a parent looks for. */
export function Ring({ rate, label, lang, size = 64 }: { rate: number; label: string; lang: Lang; size?: number }) {
  const r = 26;
  const c = 2 * Math.PI * r;
  const tone = rate >= 90 ? "stroke-emerald-600" : rate >= 75 ? "stroke-amber-500" : "stroke-rose-500";

  return (
    <div
      className="relative shrink-0"
      style={{ width: size, height: size }}
      role="img"
      aria-label={`${label}: ${num(rate, lang)}%`}
      data-testid="parent-attendance-rate"
    >
      <svg viewBox="0 0 64 64" className="size-full -rotate-90">
        <circle cx="32" cy="32" r={r} className="fill-none stroke-slate-100" strokeWidth="6" />
        <circle
          cx="32"
          cy="32"
          r={r}
          className={`fill-none ${tone}`}
          strokeWidth="6"
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={c * (1 - Math.min(100, Math.max(0, rate)) / 100)}
        />
      </svg>
      <span className={`${DISPLAY} absolute inset-0 flex items-center justify-center text-sm text-[#12233d] tabular-nums`}>{num(rate, lang)}%</span>
    </div>
  );
}

// ── Files and links ─────────────────────────────────────────────────────────

function fileIcon(mime: string): LucideIcon {
  if (mime.startsWith("image/")) return FileImage;
  if (mime.startsWith("audio/")) return FileAudio;
  if (mime.startsWith("video/")) return FileVideo;
  return FileText;
}

/** What a homework or a material carries: its file, its link, or both — each opens in a new tab. */
export function Attachments({
  id,
  file,
  link,
  ctx,
}: {
  id: string;
  file: PortalFile | null;
  link: string | null;
  ctx: ViewCtx;
}) {
  const t = COPY[ctx.lang];
  if (!file && !link) return null;
  const FileIcon = file ? fileIcon(file.mime) : Paperclip;
  const button =
    "inline-flex max-w-full items-center gap-2 rounded-xl bg-[#12233d]/[0.05] px-3 py-2 text-sm font-bold text-[#12233d] transition-colors hover:bg-[#12233d]/[0.1] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#b8862b]";

  return (
    <div className="mt-3 flex flex-wrap gap-2">
      {file && (
        <a href={`/p/${encodeURIComponent(ctx.token)}/file/${id}`} target="_blank" rel="noopener noreferrer" className={button} data-testid="parent-file">
          <FileIcon className="size-4 shrink-0 text-[#b8862b]" aria-hidden />
          <span className="min-w-0 truncate">{file.name}</span>
          {file.size > 0 && <span className="shrink-0 text-xs font-medium text-slate-500">{fileSize(file.size, ctx.lang)}</span>}
        </a>
      )}
      {link && (
        <a href={link} target="_blank" rel="noopener noreferrer" className={button} data-testid="parent-link">
          <ExternalLink className="size-4 shrink-0 text-[#b8862b]" aria-hidden />
          {t.study.openLink}
        </a>
      )}
    </div>
  );
}

/** The child a row is about — shown only when several children share the list. */
export function ChildTag({ childId, ctx }: { childId: string; ctx: ViewCtx }) {
  if (!ctx.showChild) return null;
  const name = ctx.nameOf.get(childId) ?? "";
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-700">
      <span className={`size-2 rounded-full ${(ctx.hueOf.get(childId) ?? HUES[0]).dot}`} aria-hidden />
      {name}
    </span>
  );
}
