"use client";

import { Copy, Send } from "lucide-react";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useMemo, useRef, useState } from "react";
import { ApiError } from "@/lib/api";
import { PLATFORM_QUESTION_MAX, askPlatformAssistant } from "@/lib/assistant-api";
import { formatNumber } from "@/lib/money";
import { dueMoney, dueRows } from "../accounts/books";
import { clientRows, matchesStatus, owedByClient } from "../clients";
import { DraftsDialog, useDrafts, type Draft } from "../drafts-dialog";
import { dayText, moneyText } from "../format";
import { PageHead } from "../page-head";
import { PfPanel, PfTag } from "../parts";
import { monthOfServices } from "../performance/performance";
import { usePerformance } from "../performance/use-performance";
import { usePlatformData } from "../platform-data";
import { belongsTo } from "../scope";
import { useWorkText } from "../work-row";
import { QUESTIONS, TALKS, type Question } from "./questions";

/** How many names an answer gives before it only counts. */
const NAMED = 3;

/** What is said, and where what it is about is opened. */
interface Answer {
  text: string;
  open?: { label: string; go: () => void };
}

/** Why a question has no answer under it. */
const NOTES = ["capped", "deep_capped", "rateLimited", "refused", "failed"] as const;
type Note = (typeof NOTES)[number];

interface Turn {
  key: number;
  question: string;
  deep: boolean;
  answer: string | null;
  note: Note | null;
}

/**
 * «المساعد»: what is typed here goes to Claude, which talks about the company, the system (what to improve, what
 * breaks, whose data looks wrong) or anything else, and changes and sends nothing. "A deeper look" asks a dearer model
 * that reads more first. The six ready questions are answered on the spot, from what the panel already read.
 */
export function AssistantScreen() {
  const t = useTranslations("platform.assistant");
  const tPanel = useTranslations("platform");
  const { scope } = usePlatformData();
  const [typed, setTyped] = useState("");
  const [asked, setAsked] = useState<Question | null>("priorities");
  const [turns, setTurns] = useState<Turn[]>([]);
  const [conversation, setConversation] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [deep, setDeep] = useState(false);
  const [copied, setCopied] = useState<number | null>(null);
  const thread = useRef<HTMLDivElement>(null);

  useEffect(() => {
    // The latest question at the top, so a long answer is read from its beginning.
    const box = thread.current;
    const last = box?.lastElementChild;
    if (box && last) box.scrollTop += last.getBoundingClientRect().top - box.getBoundingClientRect().top;
  }, [turns]);

  const copy = async (turn: Turn) => {
    try {
      await navigator.clipboard.writeText(turn.answer ?? "");
      setCopied(turn.key);
    } catch {
      // No clipboard here: the answer is on screen to select.
    }
  };

  const send = async (raw: string, deeper = deep) => {
    const question = raw.trim();
    if (question.length < 2 || busy) return;
    const key = turns.length;
    const settle = (over: Partial<Turn>) => setTurns((list) => list.map((turn) => (turn.key === key ? { ...turn, ...over } : turn)));
    setBusy(true);
    setTyped("");
    setAsked(null);
    // Ticked for one question at a time: it costs too much to be left on by mistake.
    setDeep(false);
    setTurns((list) => [...list, { key, question, deep: deeper, answer: null, note: null }]);
    try {
      const said = await askPlatformAssistant(question, conversation, deeper);
      // The reply starts before the work does, so a server that dies half-way still looks like a success.
      if (!NOTES.includes(said.status as Note) && said.status !== "answered") throw new Error("cut off");
      setConversation(said.conversation_id);
      settle(said.status === "answered" ? { answer: said.answer } : { note: said.status });
    } catch (e) {
      settle({ note: e instanceof ApiError && e.status === 429 ? "rateLimited" : "failed" });
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <PageHead title={tPanel("section.assistant")} sub={tPanel(`scope.${scope}`)} />
      <div className="pf-ui">
        <PfPanel title={t("title")} action={<PfTag tone="violet">{t("fromPanel")}</PfTag>} data-testid="assistant">
          <div className="pf-fields">
            <p>{t("about")}</p>
            <div className="pf-saved">
              {QUESTIONS.map((key) => (
                <button key={key} type="button" aria-pressed={asked === key} onClick={() => setAsked(key)} data-testid={`ask-${key}`}>
                  {t(`ask.${key}`)}
                </button>
              ))}
              {TALKS.map((key) => (
                <button key={key} type="button" disabled={busy} onClick={() => void send(t(`talk.${key}`))} data-testid={`talk-${key}`}>
                  {t(`talk.${key}`)}
                </button>
              ))}
            </div>
            {turns.length > 0 && (
              <div className="pf-messages pf-chat" ref={thread} aria-live="polite" data-testid="assistant-thread">
                {turns.map((turn) => (
                  <div key={turn.key} data-testid="assistant-turn">
                    <b dir="auto">{turn.question}</b>
                    <span dir="auto">{turn.answer ?? t(turn.note !== null ? `note.${turn.note}` : turn.deep ? "thinkingDeep" : "thinking")}</span>
                    {turn.answer !== null && (
                      <button type="button" className="pf-btn pf-copy" onClick={() => void copy(turn)} data-testid="assistant-copy">
                        <Copy size={14} aria-hidden />
                        {t(copied === turn.key ? "copied" : "copy")}
                      </button>
                    )}
                    {turn.note === "failed" && (
                      <button type="button" className="pf-btn" disabled={busy} onClick={() => void send(turn.question, turn.deep)} data-testid="assistant-retry">
                        {t("retry")}
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
            {asked !== null && <Reply asked={asked} />}
            <form
              className="pf-askline"
              onSubmit={(e) => {
                e.preventDefault();
                void send(typed);
              }}
            >
              <label className="pf-query">
                <textarea
                  rows={2}
                  dir={typed === "" ? undefined : "auto"}
                  value={typed}
                  onChange={(e) => setTyped(e.target.value)}
                  onKeyDown={(e) => {
                    // Enter sends, Shift+Enter starts a line; an Enter that picks a word on the keyboard does neither.
                    if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
                    e.preventDefault();
                    void send(typed);
                  }}
                  placeholder={t("placeholder")}
                  aria-label={t("placeholder")}
                  maxLength={PLATFORM_QUESTION_MAX}
                  data-testid="assistant-input"
                />
              </label>
              <button type="submit" className="pf-btn pf-primary" disabled={busy || typed.trim().length < 2} data-testid="assistant-send">
                <Send size={17} aria-hidden />
                {t("send")}
              </button>
              {turns.length > 0 && (
                <button
                  type="button"
                  className="pf-btn"
                  disabled={busy}
                  onClick={() => {
                    setTurns([]);
                    setConversation(null);
                  }}
                  data-testid="assistant-new"
                >
                  {t("newChat")}
                </button>
              )}
            </form>
            <label className="pf-tick">
              <input type="checkbox" checked={deep} onChange={(e) => setDeep(e.target.checked)} data-testid="assistant-deep" />
              {t("deep")}
            </label>
          </div>
        </PfPanel>
      </div>
    </>
  );
}

function Reply({ asked }: { asked: Question }) {
  const t = useTranslations("platform.assistant");
  const tPanel = useTranslations("platform");
  const locale = useLocale();
  const router = useRouter();
  const { sources, known, settled, scope, work, later } = usePlatformData();
  const workText = useWorkText();
  const draftsOf = useDrafts();
  const [drafts, setDrafts] = useState<Draft[] | null>(null);
  const { books, month, today, failed } = usePerformance(asked === "best");
  const { clients, dues } = sources;
  const n = (value: number) => formatNumber(value, locale);
  const comma = tPanel("task.comma");
  const list = (names: string[]) => names.slice(0, NAMED).join(comma) + (names.length > NAMED ? comma + t("more", { n: n(names.length - NAMED) }) : "");
  const late = useMemo(() => dueRows(dues, clients, { scope, product: null, time: "late", search: "" }), [dues, clients, scope]);
  const rows = useMemo(() => clientRows(clients, sources.attention, sources.lms, dues === null ? null : owedByClient(dues.late, clients, scope)), [clients, sources, dues, scope]);
  const to = (href: string) => ({ label: t("records"), go: () => router.push(href) });
  const egp = (minor: number) => moneyText([{ currency: "EGP", minor }], locale);
  const waiting: Answer = { text: settled ? t("unread") : tPanel("loading") };

  const answers: Record<Question, () => Answer> = {
    priorities: () => {
      if (!settled) return waiting;
      const urgent = work.filter((item) => item.urgent);
      if (work.length === 0) return { text: t("noWork"), open: to("/admin") };
      const said = (urgent.length > 0 ? urgent : work).map((item) => [item.name, workText(item).title].filter(Boolean).join(" • "));
      return { text: `${t("work", { count: work.length, n: n(work.length), urgent: n(urgent.length) })} ${list(said)}.`, open: to("/admin") };
    },
    dues: () => {
      if (!known.has("dues")) return waiting;
      if (late.length === 0) return { text: t("noDues"), open: to("/admin/accounts") };
      const sum = moneyText(dueMoney(late.flatMap((row) => row.dues)), locale);
      const names = late.map((row) => `${row.name} (${moneyText(dueMoney(row.dues), locale)})`);
      return { text: `${t("dues", { count: late.length, n: n(late.length), amount: sum })} ${list(names)}.`, open: to("/admin/accounts?state=late") };
    },
    best: () => {
      if (books === null) return failed ? { text: t("unread") } : { text: tPanel("loading") };
      const lines = monthOfServices(books, scope, month).lines.filter((line) => line.key !== "shared" && line.key !== "other");
      const [best] = [...lines].sort((a, b) => b.net - a.net);
      const open = to("/admin/performance");
      if (best === undefined || lines.every((line) => line.income === 0)) return { text: t("noIncome", { month: dayText(today, locale, { month: "long" }) }), open };
      return { text: t("best", { service: tPanel(`scope.${best.key as "quran"}`), amount: egp(best.net) }), open };
    },
    trials: () => {
      if (!known.has("clients")) return waiting;
      const quiet = rows.filter((row) => belongsTo(row.client, scope) && matchesStatus(row, "unstarted"));
      const open = to("/admin/clients?status=unstarted");
      if (quiet.length === 0) return { text: t("noTrials"), open };
      return { text: `${t("trials", { count: quiet.length, n: n(quiet.length) })} ${list(quiet.map((row) => row.client.name))}.`, open };
    },
    tickets: () => {
      if (!known.has("tickets")) return waiting;
      const open = [...work, ...later].filter((item) => item.kind === "ticket");
      if (open.length === 0) return { text: t("noTickets"), open: to("/admin/support") };
      const urgent = open.filter((item) => item.urgent).length;
      return { text: `${t("tickets", { count: open.length, n: n(open.length), urgent: n(urgent) })} ${list(open.map((item) => item.title ?? ""))}.`, open: to("/admin/support") };
    },
    reminders: () => {
      if (!known.has("dues")) return waiting;
      if (late.length === 0) return { text: t("noDues") };
      return {
        text: t("reminders", { count: late.length, n: n(late.length) }),
        open: {
          label: t("showDrafts"),
          go: () =>
            setDrafts(
              draftsOf(
                late.map((row) => ({
                  client: { id: row.id, name: row.name, owner_name: row.client?.owner_name ?? null, owner_phone: row.phone, account: { pay_token: row.payToken } },
                  owed: dueMoney(row.dues),
                  end: null,
                  status: row.client?.status ?? "ACTIVE",
                })),
              ),
            ),
        },
      };
    },
  };
  const answer = answers[asked]();

  return (
    <>
      <div className="pf-explain" role="status" data-testid="assistant-answer">
        {answer.text}
      </div>
      {answer.open !== undefined && (
        <button type="button" className="pf-btn" onClick={answer.open.go} data-testid="assistant-open">
          {answer.open.label}
        </button>
      )}
      {drafts !== null && <DraftsDialog drafts={drafts} onClose={() => setDrafts(null)} />}
    </>
  );
}
