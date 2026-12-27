"use client";

import { ArrowDown, Banknote, CalendarClock, CalendarDays, CalendarX2, ClipboardList, Eye, MessageCircle, PanelRight, SquarePen, Users } from "lucide-react";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useRef, useState, type ComponentType } from "react";
import { useAuth } from "@/components/auth-provider";
import { Button } from "@/components/ui/button";
import { academyNow } from "@/lib/academy-clock";
import { ApiError } from "@/lib/api";
import {
  askAssistant,
  getAssistant,
  getAssistantConversation,
  type AskStatus,
  type AssistantConversation,
  type AssistantStanding,
  type AssistantTurn,
} from "@/lib/assistant-api";
import { DESKS_CAPABILITY } from "@/lib/whatsapp-desks-api";
import { Composer, onTouch } from "./composer";
import { ConversationRail } from "./conversation-rail";
import { AssistantMark, TurnView, type Note, type Turn } from "./turn";

/**
 * Starters, each shown only to someone who may read what it asks about. `whatsapp` = about the
 * academy's WhatsApp conversations, which the assistant opens to the owner alone.
 */
const SUGGESTIONS: readonly { key: string; permission: string; icon: ComponentType<{ className?: string }>; whatsapp?: true }[] = [
  { key: "unpaid", permission: "invoice.read", icon: Banknote },
  { key: "tomorrow", permission: "session.read", icon: CalendarDays },
  { key: "unmarked", permission: "session.read", icon: ClipboardList },
  { key: "cancelled", permission: "session.read", icon: CalendarX2 },
  { key: "trials", permission: "trial.read", icon: CalendarClock },
  { key: "activeStudents", permission: "student.read", icon: Users },
  { key: "lateReplies", permission: "settings.manage", icon: MessageCircle, whatsapp: true },
  { key: "waReview", permission: "settings.manage", icon: Eye, whatsapp: true },
];

const NOTES: Record<Exclude<AskStatus, "answered">, Note> = {
  capped: "capped",
  rate_limited: "rateLimited",
  refused: "refused",
  failed: "failed",
};

/** The open conversation is in the address, so a refresh or a page opened and closed comes back to it. */
const PARAM = "c";
const inAddress = () => new URLSearchParams(window.location.search).get(PARAM);
function toAddress(id: string | null) {
  const url = new URL(window.location.href);
  if (id === null) url.searchParams.delete(PARAM);
  else url.searchParams.set(PARAM, id);
  window.history.replaceState(window.history.state, "", url);
}

let counter = 0;
const nextKey = () => `q${++counter}`;

/** A question that failed and was then asked again is told once, by its last try. */
const kept = (turns: AssistantTurn[]) =>
  turns.filter((turn, i) => turn.status === "ANSWERED" || turns[i + 1]?.question !== turn.question);

/**
 * المساعد الذكي (/assistant): a person asks about their academy in their own words and is answered
 * from its real records. It only reads: nothing here can mark a lesson or touch a bill, and it sees
 * exactly what the asker's own role may see (the server decides both).
 *
 * The page fills the shell's main area (see `FILLS_THE_FRAME` in app-shell): the conversation scrolls,
 * the question box and the list of conversations stay put.
 *
 * The month's share used is shown as a percentage. The money behind it is the platform's cost and
 * never appears in an academy's panel.
 */
export function AssistantPage() {
  const t = useTranslations("assistant");
  const { can, session } = useAuth();

  const [standing, setStanding] = useState<AssistantStanding | null>(null);
  const [past, setPast] = useState<AssistantConversation[]>([]);
  const [loadError, setLoadError] = useState(false);
  const [openError, setOpenError] = useState(false);
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [opening, setOpening] = useState<string | null>(null);
  const [railOpen, setRailOpen] = useState(false);
  const [away, setAway] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);

  const refresh = useCallback(async () => {
    try {
      const home = await getAssistant();
      setStanding(home.standing);
      setPast(home.conversations);
      setLoadError(false);
    } catch {
      setLoadError(true);
    }
  }, []);

  /** Only the conversation moves, never the page around it. */
  const toEnd = useCallback((behavior: ScrollBehavior) => {
    requestAnimationFrame(() => scroller.current?.scrollTo?.({ top: scroller.current.scrollHeight, behavior }));
  }, []);

  /** To where the last turn begins: a long answer is read from its first line, a short one shows whole. */
  const toLastTurn = useCallback(() => {
    requestAnimationFrame(() => {
      const last = scroller.current?.querySelector<HTMLElement>("article:last-of-type");
      if (last) scroller.current?.scrollTo?.({ top: last.offsetTop - 24, behavior: "smooth" });
    });
  }, []);

  const open = useCallback(
    async (id: string) => {
      setOpening(id);
      setOpenError(false);
      try {
        const conversation = await getAssistantConversation(id);
        setConversationId(conversation.id);
        toAddress(conversation.id);
        setTurns(
          kept(conversation.turns).map((turn) => ({
            key: turn.id,
            question: turn.question,
            answer: turn.status === "ANSWERED" ? turn.answer : null,
            note: turn.status === "ANSWERED" ? null : turn.status === "REFUSED" ? "refused" : "failed",
            pending: false,
            at: turn.created_at,
            sources: turn.sources ?? [],
          })),
        );
        setRailOpen(false);
        toEnd("auto");
      } catch (e) {
        // One that is no longer there is simply not reopened; the address forgets it.
        if (e instanceof ApiError && e.status === 404) toAddress(null);
        else setOpenError(true);
      } finally {
        setOpening(null);
      }
    },
    [toEnd],
  );

  useEffect(() => {
    void refresh();
    const id = inAddress();
    if (id !== null) void open(id);
  }, [refresh, open]);

  useEffect(() => {
    if (!railOpen) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setRailOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [railOpen]);

  const capped = standing?.state === "capped";

  /** Ask; `again` is the unanswered turn being retried, which is answered where it stands. */
  const send = async (raw: string, again?: string) => {
    const question = raw.trim();
    if (question.length < 2 || busy || capped || opening !== null) return;

    const key = again ?? nextKey();
    const asked: Turn = { key, question, answer: null, note: null, pending: true, at: academyNow().toISOString(), sources: [] };
    setBusy(true);
    setOpenError(false);
    if (again === undefined) {
      setDraft("");
      setTurns((list) => [...list, asked]);
      toEnd("smooth");
    } else {
      setTurns((list) => list.map((turn) => (turn.key === key ? asked : turn)));
    }

    const settle = (patch: Partial<Turn>) =>
      setTurns((list) => list.map((turn) => (turn.key === key ? { ...turn, pending: false, ...patch } : turn)));

    try {
      const result = await askAssistant(question, conversationId);
      setStanding(result.standing);
      // A question that was turned away before it was asked leaves no conversation behind to come back to.
      if (result.turn_id !== null) {
        setConversationId(result.conversation_id);
        toAddress(result.conversation_id);
        void refresh();
      }
      if (result.status === "answered" && result.answer !== null) settle({ answer: result.answer, sources: result.sources ?? [] });
      else settle({ note: result.status === "answered" ? "failed" : NOTES[result.status] });
    } catch (e) {
      settle({ note: e instanceof ApiError && e.status === 429 ? "rateLimited" : "failed" });
    } finally {
      setBusy(false);
      if (again === undefined) toLastTurn();
      if (!onTouch()) input.current?.focus({ preventScroll: true });
    }
  };

  const startNew = () => {
    if (busy) return;
    setConversationId(null);
    toAddress(null);
    setTurns([]);
    setOpenError(false);
    setAway(false);
    setRailOpen(false);
    if (!onTouch()) input.current?.focus({ preventScroll: true });
  };

  const readsWhatsApp =
    (session?.role === "ACADEMY_OWNER" || session?.role === "SUPER_ADMIN") && (session?.capabilities?.includes(DESKS_CAPABILITY) ?? false);
  const suggestions = SUGGESTIONS.filter((s) => can(s.permission) && (!s.whatsapp || readsWhatsApp));
  const empty = turns.length === 0;

  return (
    <div className="flex min-h-0 flex-1" data-testid="assistant-page">
      <ConversationRail
        open={railOpen}
        onClose={() => setRailOpen(false)}
        conversations={past}
        loaded={standing !== null}
        currentId={conversationId}
        openingId={opening}
        busy={busy}
        standing={standing}
        onNew={startNew}
        onPick={(id) => {
          if (id === conversationId) setRailOpen(false);
          else void open(id);
        }}
      />

      <section className="relative flex min-w-0 flex-1 flex-col">
        <h1 className="sr-only">{t("title")}</h1>
        <div className="border-border bg-card/80 flex shrink-0 items-center justify-between gap-2 border-b px-3 py-2 xl:hidden">
          <Button variant="ghost" size="sm" onClick={() => setRailOpen(true)} aria-expanded={railOpen} data-testid="assistant-history">
            <PanelRight className="ltr:-scale-x-100" aria-hidden />
            {t("past")}
          </Button>
          {!empty && (
            <Button variant="ghost" size="icon" onClick={startNew} disabled={busy} aria-label={t("newChat")} title={t("newChat")}>
              <SquarePen aria-hidden />
            </Button>
          )}
        </div>

        <div
          ref={scroller}
          onScroll={(e) => {
            const box = e.currentTarget;
            setAway(box.scrollHeight - box.scrollTop - box.clientHeight > 240);
          }}
          className="scroll-ornate relative min-h-0 flex-1 overflow-y-auto overscroll-contain"
          data-testid="assistant-thread"
        >
          {empty ? (
            <div className="mx-auto flex min-h-full w-full max-w-2xl flex-col justify-center px-4 py-8 sm:px-6">
              <AssistantMark className="size-12" />
              <p className="mt-4 text-2xl leading-snug font-bold text-balance sm:text-[1.75rem]">{t("emptyTitle")}</p>
              <p className="text-muted-foreground mt-2 text-[0.9375rem]">{t("subtitle")}</p>
              {suggestions.length > 0 && !capped && (
                <div className="mt-7 grid gap-2 sm:grid-cols-2">
                  {suggestions.map(({ key, icon: Icon }) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => void send(t(`suggestions.${key}`))}
                      disabled={busy || opening !== null}
                      className="border-border bg-card hover:border-primary/40 hover:bg-primary/[0.04] focus-visible:ring-ring/50 flex min-h-12 items-center gap-3 rounded-2xl border px-4 py-3 text-start text-sm font-medium outline-none transition-colors focus-visible:ring-2 disabled:opacity-60"
                      data-testid={`assistant-suggestion-${key}`}
                    >
                      <Icon className="text-primary size-4 shrink-0" aria-hidden />
                      {t(`suggestions.${key}`)}
                    </button>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <div className="mx-auto w-full max-w-3xl space-y-9 px-4 py-6 sm:px-6 sm:py-8">
              {turns.map((turn) => (
                <TurnView key={turn.key} turn={turn} busy={busy || capped} onRetry={() => void send(turn.question, turn.key)} />
              ))}
            </div>
          )}
        </div>

        <div className="relative mx-auto w-full max-w-3xl shrink-0 px-3 pt-2 pb-3 sm:px-6 sm:pb-4">
          {away && !empty && (
            <button
              type="button"
              onClick={() => toEnd("smooth")}
              aria-label={t("toLatest")}
              title={t("toLatest")}
              className="bg-card border-border hover:text-primary focus-visible:ring-ring/50 absolute start-1/2 -top-10 flex size-9 -translate-x-1/2 items-center justify-center rounded-full border shadow-md outline-none focus-visible:ring-2 rtl:translate-x-1/2"
              data-testid="assistant-to-latest"
            >
              <ArrowDown className="size-4" aria-hidden />
            </button>
          )}
          {(loadError || openError) && (
            <p className="text-destructive mb-2 flex flex-wrap items-center justify-center gap-x-2 text-sm" role="alert">
              {t(openError ? "openFailed" : "loadFailed")}
              {!openError && (
                <button type="button" onClick={() => void refresh()} className="font-semibold underline underline-offset-4">
                  {t("retry")}
                </button>
              )}
            </p>
          )}
          {capped && (
            <p
              className="mb-2 rounded-2xl bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:bg-amber-950/40 dark:text-amber-100"
              role="status"
              data-testid="assistant-capped"
            >
              {t("note.capped")}
            </p>
          )}
          <Composer value={draft} onChange={setDraft} onSend={() => void send(draft)} busy={busy} disabled={capped} inputRef={input} />
        </div>
      </section>
    </div>
  );
}
