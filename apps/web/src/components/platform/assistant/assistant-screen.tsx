"use client";

import { Send } from "lucide-react";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useMemo, useRef, useState } from "react";
import { ApiError } from "@/lib/api";
import { ASSISTANT_QUESTION_MAX, askPlatformAssistant } from "@/lib/assistant-api";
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
import { QUESTIONS, type Question } from "./questions";

/** How many names an answer gives before it only counts. */
const NAMED = 3;

/** What is said, and where what it is about is opened. */
interface Answer {
  text: string;
  open?: { label: string; go: () => void };
}

/** Why a question has no answer under it. */
type Note = "capped" | "rateLimited" | "refused" | "failed";

interface Turn {
  key: number;
  question: string;
  answer: string | null;
  note: Note | null;
}

/**
 * «المساعد»: a question typed here goes to Claude, which reads this panel's own pages and answers about the company
 * (it changes and sends nothing). The six ready questions are answered on the spot, from what the panel already read.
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
  const thread = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (thread.current !== null) thread.current.scrollTop = thread.current.scrollHeight;
  }, [turns]);

  const send = async (raw: string) => {
    const question = raw.trim();
    if (question.length < 2 || busy) return;
    const key = turns.length;
    const settle = (over: Partial<Turn>) => setTurns((list) => list.map((turn) => (turn.key === key ? { ...turn, ...over } : turn)));
    setBusy(true);
    setTyped("");
    setAsked(null);
    setTurns((list) => [...list, { key, question, answer: null, note: null }]);
    try {
      const said = await askPlatformAssistant(question, conversation);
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
            </div>
            {turns.length > 0 && (
              <div className="pf-messages pf-chat" ref={thread} aria-live="polite" data-testid="assistant-thread">
                {turns.map((turn) => (
                  <div key={turn.key} data-testid="assistant-turn">
                    <b dir="auto">{turn.question}</b>
                    <span dir="auto">{turn.answer ?? t(turn.note === null ? "thinking" : `note.${turn.note}`)}</span>
                    {turn.note === "failed" && (
                      <button type="button" className="pf-btn" disabled={busy} onClick={() => void send(turn.question)} data-testid="assistant-retry">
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
                <input
                  value={typed}
                  onChange={(e) => setTyped(e.target.value)}
                  placeholder={t("placeholder")}
                  aria-label={t("placeholder")}
                  maxLength={ASSISTANT_QUESTION_MAX}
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
