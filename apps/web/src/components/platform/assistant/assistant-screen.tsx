"use client";

import { Send } from "lucide-react";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { useMemo, useState } from "react";
import { clientTabHref } from "@/components/clients/client-summary";
import { formatNumber } from "@/lib/money";
import { dueMoney, dueRows } from "../accounts/books";
import { clientRows, matchesStatus, owedByClient } from "../clients";
import { DraftsDialog, useDrafts, type Draft } from "../drafts-dialog";
import { dayText, moneyText } from "../format";
import { PageHead } from "../page-head";
import { PfPanel, PfTag } from "../parts";
import { monthOfServices } from "../performance/performance";
import { usePerformance } from "../performance/use-performance";
import { useLastLogin } from "../person";
import { usePlatformData } from "../platform-data";
import { belongsTo } from "../scope";
import type { ClientDirectoryEntry } from "../types";
import { useWorkText } from "../work-row";
import { clientOf, OFFERED, questionOf, type Question } from "./questions";

/** How many names an answer gives before it only counts. */
const NAMED = 3;

type Asked = { kind: Question } | { kind: "client"; client: ClientDirectoryEntry } | { kind: "unknown" };

/** What is said, and where what it is about is opened. */
interface Answer {
  text: string;
  open?: { label: string; go: () => void };
}

/**
 * «المساعد»: a few questions answered from what the panel already read, by the words in them. No model is asked and
 * nothing is sent, and the page says so.
 */
export function AssistantScreen() {
  const t = useTranslations("platform.assistant");
  const tPanel = useTranslations("platform");
  const { sources, scope } = usePlatformData();
  const [typed, setTyped] = useState("");
  const [asked, setAsked] = useState<Asked>({ kind: "priorities" });

  const ask = (question: string) => {
    setTyped(question);
    const about = questionOf(question);
    const client = clientOf(question, sources.clients);
    setAsked(client !== null ? { kind: "client", client } : about !== null ? { kind: about } : { kind: "unknown" });
  };

  return (
    <>
      <PageHead title={tPanel("section.assistant")} sub={tPanel(`scope.${scope}`)} />
      <div className="pf-ui">
        <PfPanel title={t("title")} action={<PfTag tone="violet">{t("fromPanel")}</PfTag>} data-testid="assistant">
          <div className="pf-fields">
            <p>{t("about")}</p>
            <div className="pf-saved">
              {OFFERED.map((key) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => {
                    setTyped(t(`ask.${key}`));
                    setAsked({ kind: key });
                  }}
                  data-testid={`ask-${key}`}
                >
                  {t(`ask.${key}`)}
                </button>
              ))}
            </div>
            <form
              className="pf-askline"
              onSubmit={(e) => {
                e.preventDefault();
                if (typed.trim() !== "") ask(typed);
              }}
            >
              <label className="pf-query">
                <input value={typed} onChange={(e) => setTyped(e.target.value)} placeholder={t("placeholder")} aria-label={t("placeholder")} maxLength={200} data-testid="assistant-input" />
              </label>
              <button type="submit" className="pf-btn pf-primary" data-testid="assistant-send">
                <Send size={17} aria-hidden />
                {t("send")}
              </button>
            </form>
            <Reply asked={asked} />
          </div>
        </PfPanel>
      </div>
    </>
  );
}

function Reply({ asked }: { asked: Asked }) {
  const t = useTranslations("platform.assistant");
  const tPanel = useTranslations("platform");
  const locale = useLocale();
  const router = useRouter();
  const { sources, known, settled, scope, work, later, now } = usePlatformData();
  const workText = useWorkText();
  const lastLogin = useLastLogin();
  const draftsOf = useDrafts();
  const [drafts, setDrafts] = useState<Draft[] | null>(null);
  const money = asked.kind === "best" || asked.kind === "month";
  const { books, month, today, failed } = usePerformance(money);
  const { clients, dues } = sources;
  const n = (value: number) => formatNumber(value, locale);
  const comma = tPanel("task.comma");
  const list = (names: string[]) => names.slice(0, NAMED).join(comma) + (names.length > NAMED ? comma + t("more", { n: n(names.length - NAMED) }) : "");
  const late = useMemo(() => dueRows(dues, clients, { scope, product: null, time: "late", search: "" }), [dues, clients, scope]);
  const rows = useMemo(() => clientRows(clients, sources.attention, sources.lms, dues === null ? null : owedByClient(dues.late, clients, scope)), [clients, sources, dues, scope]);
  const to = (href: string) => ({ label: t("records"), go: () => router.push(href) });
  const egp = (minor: number) => moneyText([{ currency: "EGP", minor }], locale);
  const waiting: Answer = { text: settled ? t("unread") : tPanel("loading") };

  const answers: Record<Asked["kind"], () => Answer> = {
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
    month: () => {
      if (books === null) return failed ? { text: t("unread") } : { text: tPanel("loading") };
      const { total } = monthOfServices(books, scope, month);
      return {
        text: t("month", { month: dayText(today, locale, { month: "long" }), income: egp(total.income ?? 0), costs: egp((total.direct ?? 0) + total.spent), net: egp(total.net) }),
        open: to("/admin/performance"),
      };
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
    client: () => {
      if (asked.kind !== "client") return waiting;
      const row = rows.find((one) => one.client.id === asked.client.id);
      if (row === undefined) return { text: t("unknown") };
      const facts = [
        tPanel(row.trouble === null ? `clients.status.${row.status}` : `clients.health.${row.trouble}`),
        row.owed.length > 0 ? t("clientOwes", { amount: moneyText(row.owed, locale) }) : t("clientClear"),
        ...(row.end === null ? [] : [t("clientEnds", { day: dayText(row.end.slice(0, 10), locale, { day: "numeric", month: "long" }) })]),
        ...(row.client.client_type === "WHATSAPP" ? [] : [t("clientLast", { when: lastLogin(row.client, now) })]),
      ];
      return { text: `${row.client.name}: ${facts.join(comma)}.`, open: { label: t("openClient"), go: () => router.push(clientTabHref(row.client.id, "overview")) } };
    },
    unknown: () => ({ text: t("unknown") }),
  };
  const answer = answers[asked.kind]();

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
