"use client";

import { Banknote, Check, Eye, Loader2, MessageCircle, TriangleAlert } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useMemo, useState } from "react";
import { useDeskError, useSince } from "@/components/whatsapp/desks/shared";
import { formatMoney } from "@/lib/money";
import {
  decideAgentProposal,
  decideFinding,
  DESKS,
  dismissClaim,
  fetchClaimProofUrl,
  getChatLines,
  recordClaim,
  reopenChat,
  reopenClaim,
  settleChat,
  type AgentAction,
  type ChatLine,
  type Desk,
  type DeskWaiting,
  type PaymentClaim,
  type WatchFinding,
} from "@/lib/whatsapp-desks-api";
import { cn } from "@/lib/utils";
import css from "./hub.module.css";
import { ownLinked, Tag, useDateLocale, useWhen, type HubData } from "./pieces";

type Kind = "reply" | "pay" | "note" | "ok";
const KINDS: Kind[] = ["reply", "pay", "note", "ok"];

export type Item =
  | { k: "note"; id: string; bad: boolean; at: string | null; finding: WatchFinding }
  | { k: "reply"; id: string; bad: boolean; at: string | null; desk: Desk; waiting: DeskWaiting }
  | { k: "pay"; id: string; bad: false; at: string | null; claim: PaymentClaim }
  | { k: "ok"; id: string; bad: false; at: string | null; action: AgentAction };

/** What comes first: what is late or serious, then money, then the rest. */
const rank = (i: Item): number => (i.bad ? 0 : i.k === "pay" ? 1 : i.k === "note" ? 2 : i.k === "ok" ? 3 : 4);

const ICON = { reply: MessageCircle, pay: Banknote, note: Eye, ok: Check };

/** Everything on the page that waits for the owner, from the three desks, as one list. */
export function useQueue(data: Pick<HubData, "home" | "hub" | "watch">): Item[] {
  const { home, hub, watch } = data;
  return useMemo(() => {
    const now = Date.now();
    const items: Item[] = [];
    for (const f of watch?.open ?? []) items.push({ k: "note", id: `note-${f.id}`, bad: f.severity === "HIGH", at: f.at, finding: f });
    for (const desk of home.desks) {
      const late = hub.jobs[desk.desk]?.late?.escalate_minutes ?? 45;
      for (const w of desk.waiting) {
        const minutes = (now - new Date(w.waiting_since).getTime()) / 60000;
        items.push({ k: "reply", id: `reply-${w.id}`, bad: minutes >= late, at: w.waiting_since, desk: desk.desk, waiting: w });
      }
      for (const a of desk.agent?.proposals ?? []) items.push({ k: "ok", id: `ok-${a.id}`, bad: false, at: a.at, action: a });
    }
    for (const c of home.claims) if (c.status === "REVIEW") items.push({ k: "pay", id: `pay-${c.id}`, bad: false, at: c.at, claim: c });
    // Inside one rank: whoever has waited longest first, and the newest of everything else.
    const time = (i: Item) => (i.at ? new Date(i.at).getTime() : 0);
    return items.sort((a, b) => rank(a) - rank(b) || (a.k === "reply" && b.k === "reply" ? time(a) - time(b) : time(b) - time(a)));
  }, [home, hub, watch]);
}

export function TodayTab({ data, queue }: { data: HubData; queue: Item[] }) {
  const t = useTranslations("whatsappHub");
  const d = useTranslations("whatsappDesks");
  const since = useSince();
  const { home, hub, watch, load } = data;
  const [filter, setFilter] = useState<"all" | Kind>("all");
  const [open, setOpen] = useState<string | null>(null);

  const linked = ownLinked(home);
  const readers = home.numbers.filter((n) => n.kind === "READ");
  const steps = {
    link: linked,
    read: readers.length > 0,
    to: DESKS.every((desk) => home.desks.find((x) => x.desk === desk)?.targets.some((x) => x.type === "group" && x.is_active)),
    go:
      home.desks.some((x) => x.watch.enabled || x.agent?.enabled || x.trial?.enabled) ||
      DESKS.some((desk) => Object.values(hub.jobs[desk] ?? {}).some((j) => j?.on)) ||
      data.reminders?.settings.live === true,
  };
  const order = ["link", "read", "to", "go"] as const;
  const next = order.find((s) => !steps[s]);
  const firstDay = !linked && readers.length === 0;

  const stepAction = (s: (typeof order)[number]) => {
    if (s === "link") return data.link({ own: true, name: d("numbers.own") });
    if (s === "read") return data.addNumber("READ");
    if (s === "to") {
      const without = home.desks.find((x) => !x.targets.some((y) => y.type === "group" && y.is_active)) ?? home.desks[0];
      if (without) data.destinations(without.desk);
      return;
    }
    data.goTo("SALES");
  };

  const setup = next !== undefined && (
    <section className={cn(css.card, css.steps, css.gap)} data-testid="hub-setup">
      <div className={css.head}>
        <h2>{t("setup.title")}</h2>
        <p>{t("setup.progress", { n: order.filter((s) => steps[s]).length })}</p>
      </div>
      <ul>
        {order.map((s, i) => (
          <li key={s} className={steps[s] ? css.done : undefined}>
            <span className={cn(css.num, css.n)}>{steps[s] ? <Check className={css.ico} aria-hidden /> : i + 1}</span>
            <div>
              <h3>{t(`setup.${s}.title`)}</h3>
              <p>{t(`setup.${s}.body`)}</p>
            </div>
            {steps[s] ? (
              <Tag tone="ok">{t("setup.done")}</Tag>
            ) : (
              <button type="button" className={cn(css.btn, s === next && css.main)} onClick={() => stepAction(s)} data-testid={`hub-step-${s}`}>
                {t(`setup.${s}.action`)}
              </button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );

  const alarms = (
    <>
      {!linked && (
        <div className={css.alarm} data-testid="hub-own-down">
          <TriangleAlert className={css.ico} aria-hidden />
          <p>
            <b>{t("alarm.ownTitle")}</b> {t("alarm.ownBody")}
          </p>
          {!firstDay && (
            <button type="button" className={css.btn} onClick={() => data.link({ own: true, name: d("numbers.own") })}>
              {d("numbers.reconnect")}
            </button>
          )}
        </div>
      )}
      {home.numbers
        .filter((n) => n.status === "DISCONNECTED" || n.status === "LOGGED_OUT")
        .map((n) => (
          <div key={n.id} className={css.alarm} data-testid={`hub-down-${n.id}`}>
            <TriangleAlert className={css.ico} aria-hidden />
            <p>
              <b>{n.down_since ? t("alarm.downSince", { name: n.name, time: since(n.down_since) }) : t("alarm.down", { name: n.name })}</b>{" "}
              {t(n.kind === "READ" ? "alarm.readBody" : "alarm.sendBody")}
            </p>
            <button type="button" className={css.btn} onClick={() => data.link({ own: false, kind: n.kind, id: n.id, name: n.name })}>
              {d("numbers.reconnect")}
            </button>
          </div>
        ))}
      {hub.claude.ready && hub.claude.state === "capped" && (
        <div className={cn(css.alarm, css.calm)} data-testid="hub-claude-capped">
          <TriangleAlert className={css.ico} aria-hidden />
          <p>
            <b>{t("alarm.cappedTitle")}</b> {t("alarm.cappedBody")}
          </p>
        </div>
      )}
    </>
  );

  if (firstDay) {
    return (
      <>
        {alarms}
        {setup}
      </>
    );
  }

  const by = (k: Kind) => queue.filter((i) => i.k === k);
  const shown = filter === "all" ? queue : by(filter);
  const longest = by("reply")[0];
  const dayOf = (at: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: hub.timezone }).format(at);
  const recordedToday = home.claims.filter((c) => c.status === "RECORDED" && c.resolved_at !== null && dayOf(new Date(c.resolved_at)) === dayOf(new Date())).length;
  const sub: Record<Kind, string> = {
    reply: longest?.at ? t("stats.replySub", { time: since(longest.at) }) : t("stats.replyNone"),
    pay: by("pay").length > 0 ? (recordedToday > 0 ? t("stats.payAuto", { n: recordedToday }) : t("stats.payWaiting")) : recordedToday > 0 ? t("stats.payAll") : t("stats.payNone"),
    note: by("note").length > 0 ? t("stats.noteSub", { n: by("note").filter((i) => i.bad).length }) : t("stats.noteNone"),
    ok: by("ok").length > 0 ? t("stats.okSub") : t("stats.okNone"),
  };

  const speed = [...(watch?.numbers ?? [])].sort((a, b) => (b.avg_minutes ?? -1) - (a.avg_minutes ?? -1));
  const senders = [
    ...(linked ? [{ id: "own", name: d("numbers.own"), sent: load?.own.load ?? null }] : []),
    ...home.numbers.filter((n) => n.kind === "SEND" && n.status === "CONNECTED").map((n) => ({ id: n.id, name: n.name, sent: load?.lines[n.id] ?? null })),
  ];
  const total = senders.reduce((sum, s) => sum + (s.sent?.sent_today ?? 0), 0);

  return (
    <>
      {alarms}
      {setup}
      <div className={css.stats} role="group" aria-label={t("stats.label")}>
        <button type="button" className={css.stat} aria-pressed={filter === "all"} onClick={() => setFilter("all")} data-testid="hub-stat-all">
          <b className={css.n}>{queue.length}</b>
          <span>{t("stats.all")}</span>
          <small>{t("stats.allSub")}</small>
        </button>
        {KINDS.map((k) => (
          <button key={k} type="button" className={css.stat} aria-pressed={filter === k} onClick={() => setFilter(filter === k ? "all" : k)} data-testid={`hub-stat-${k}`}>
            <b className={css.n}>{by(k).length}</b>
            <span>{t(`stats.${k}`)}</span>
            <small>{sub[k]}</small>
          </button>
        ))}
      </div>

      <div className={css.two}>
        <section className={css.card} aria-label={t(filter === "all" ? "stats.all" : `stats.${filter}`)}>
          <div className={css.head}>
            <h2>{t(filter === "all" ? "stats.all" : `stats.${filter}`)}</h2>
            {watch !== null && watch.open_total > watch.open.length && (filter === "all" || filter === "note") && (
              <p>{d("eye.more", { shown: watch.open.length, total: watch.open_total })}</p>
            )}
          </div>
          {shown.length > 0 ? (
            <ul className={css.q} data-testid="hub-queue">
              {shown.map((item) => (
                <QueueItem key={item.id} item={item} open={open === item.id} onToggle={() => setOpen(open === item.id ? null : item.id)} data={data} />
              ))}
            </ul>
          ) : (
            <div className={css.empty} data-testid="hub-queue-empty">
              <b>{t("queue.emptyTitle")}</b>
              {t("queue.emptyBody")}
            </div>
          )}
        </section>

        <div className={css.side}>
          <section className={css.card} aria-label={t("speed.title")}>
            <div className={css.head}>
              <h2>{t("speed.title")}</h2>
            </div>
            <div className={css.speed}>
              {speed.length === 0 && <p className={css.hint}>{readers.length === 0 ? t("speed.noReaders") : t("speed.none")}</p>}
              {speed.map((x) => (
                <div key={x.line_id}>
                  <div className={css.top}>
                    <span>{x.name}</span>
                    <span className={css.n}>{x.avg_minutes === null ? "—" : t("speed.minutes", { n: x.avg_minutes })}</span>
                  </div>
                  <div className={css.bar}>
                    <i className={(x.avg_minutes ?? 0) > 20 ? css.slow : undefined} style={{ width: `${Math.min(100, Math.round(((x.avg_minutes ?? 0) / 30) * 100))}%` }} />
                  </div>
                  <p className={css.hint}>
                    {d(`desk.${x.desk}.title`)} · {t("speed.answered", { answered: x.answered, asks: x.asks })}
                    {x.worst_minutes !== null && ` · ${t("speed.worst", { n: x.worst_minutes })}`}
                  </p>
                </div>
              ))}
              {speed.length > 0 && <p className={css.hint}>{t("speed.hint")}</p>}
            </div>
          </section>

          <section className={css.card} aria-label={t("sent.title")}>
            <div className={css.head}>
              <h2>{t("sent.title")}</h2>
              {load !== null && senders.length > 0 && <p>{t("sent.total", { n: total })}</p>}
            </div>
            <div className={css.speed}>
              {senders.length === 0 && <p className={css.hint}>{t("sent.none")}</p>}
              {senders.map((s) => (
                <div key={s.id}>
                  <div className={css.top}>
                    <span>{s.name}</span>
                    <span className={css.n}>{load === null ? "…" : (s.sent?.sent_today ?? "—")}</span>
                  </div>
                  {s.sent?.daily_cap != null && <p className={css.hint}>{t("sent.cap", { n: s.sent.daily_cap })}</p>}
                </div>
              ))}
            </div>
          </section>
        </div>
      </div>
    </>
  );
}

function QueueItem({ item, open, onToggle, data }: { item: Item; open: boolean; onToggle: () => void; data: HubData }) {
  const t = useTranslations("whatsappHub");
  const d = useTranslations("whatsappDesks");
  const locale = useDateLocale();
  const since = useSince();
  const when = useWhen();
  const errorText = useDeskError();
  const [busy, setBusy] = useState(false);
  const Icon = ICON[item.k];
  const tone: "bad" | "gold" | undefined = item.bad ? "bad" : item.k === "pay" ? "gold" : undefined;

  /** Do it, reload the page's lists, and say so; a refusal is said the same way. */
  async function act(work: () => Promise<void>, text: string, undo?: () => Promise<void>) {
    setBusy(true);
    try {
      await work();
      await data.refresh();
      data.say(
        text,
        undo &&
          (async () => {
            await undo();
            await data.refresh();
          }),
      );
    } catch (err) {
      data.say(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  const money = (minor: number, currency: string | null) =>
    currency ? formatMoney({ amount: minor, currency }, locale, { trimZeroDecimals: true }) : String(minor / 100);

  let title: string;
  let tags: { text: string; tone?: "bad" | "gold" }[];
  let actions: React.ReactNode;

  if (item.k === "note") {
    const f = item.finding;
    title = f.title;
    tags = [
      { text: f.severity === "HIGH" ? d("eye.severity.HIGH") : d(`eye.kind.${f.kind}`), tone },
      { text: d(`desk.${f.desk}.title`) },
      { text: f.source === "GROUP" ? t("queue.onGroup", { name: f.contact }) : (f.line_name ?? f.contact) },
      ...(f.at ? [{ text: when(f.at) }] : []),
    ];
    actions = (
      <>
        <button
          type="button"
          className={css.btn}
          disabled={busy}
          onClick={() => void act(async () => void (await decideFinding(f.id, "WRONG")), d("eye.markedWrong"), async () => void (await decideFinding(f.id, "OPEN")))}
          data-testid={`hub-wrong-${f.id}`}
        >
          {d("eye.wrong")}
        </button>
        <button
          type="button"
          className={cn(css.btn, css.main)}
          disabled={busy}
          onClick={() => void act(async () => void (await decideFinding(f.id, "DONE")), d("eye.markedDone"), async () => void (await decideFinding(f.id, "OPEN")))}
          data-testid={`hub-done-${f.id}`}
        >
          {d("eye.done")}
        </button>
      </>
    );
  } else if (item.k === "reply") {
    const w = item.waiting;
    const name = w.name ?? w.phone ?? "";
    title = t("queue.waits", { name });
    tags = [
      { text: d("waiting.since", { time: since(w.waiting_since) }), tone },
      { text: d(`desk.${item.desk}.title`) },
      { text: w.line_name },
      ...(w.known_as ? [{ text: d(`waiting.knownAs.${w.known_as}`) }] : []),
    ];
    actions = (
      <button
        type="button"
        className={cn(css.btn, css.main)}
        disabled={busy}
        onClick={() => {
          let before: string | null = null;
          void act(
            async () => {
              before = (await settleChat(w.id)).before;
            },
            t("queue.removed"),
            async () => void (await reopenChat(w.id, before)),
          );
        }}
        data-testid={`hub-answered-${w.id}`}
      >
        {t("queue.answered")}
      </button>
    );
  } else if (item.k === "pay") {
    const c = item.claim;
    const name = c.payer_name ?? c.name ?? (c.phone ? c.phone : d("payments.payer.unknown"));
    title = c.amount_minor !== null ? t("queue.transfer", { amount: money(c.amount_minor, c.currency), name }) : t("queue.transferUnread", { name });
    tags = [
      ...(c.method && c.method !== "UNKNOWN" ? [{ text: d(`payments.method.${c.method}`), tone }] : [{ text: d("payments.title"), tone }]),
      { text: d(`desk.${c.desk}.title`) },
      ...(c.line_name ? [{ text: c.line_name }] : []),
      ...(c.at ? [{ text: when(c.at) }] : []),
    ];
    actions = (
      <button
        type="button"
        className={css.btn}
        disabled={busy}
        onClick={() => void act(async () => void (await dismissClaim(c.id, false)), t("queue.removed"), async () => void (await reopenClaim(c.id)))}
        data-testid={`hub-not-payment-${c.id}`}
      >
        {d("payments.notPayment")}
      </button>
    );
  } else {
    const a = item.action;
    const names = a.leads.map((l) => l.name ?? d("agent.unnamed")).join("، ");
    title = t("queue.proposes", { what: a.proposal ? t(`queue.proposal.${a.proposal}`) : d("agent.kind.PROPOSE"), names });
    tags = [{ text: t("queue.waitsYes") }, { text: d("desk.SALES.title") }, ...(a.at ? [{ text: when(a.at) }] : [])];
    actions = (
      <>
        <button
          type="button"
          className={css.btn}
          disabled={busy}
          onClick={() => void act(async () => void (await decideAgentProposal(a.id, false)), d("agent.declined"))}
          data-testid={`hub-decline-${a.id}`}
        >
          {d("agent.decline")}
        </button>
        {(a.ready ?? a.proposal !== "TRIAL") && (
          <button
            type="button"
            className={cn(css.btn, css.main)}
            disabled={busy}
            onClick={() => void act(async () => void (await decideAgentProposal(a.id, true)), d("agent.approved"))}
            data-testid={`hub-approve-${a.id}`}
          >
            {d("agent.approve")}
          </button>
        )}
      </>
    );
  }

  return (
    <li data-testid={`hub-item-${item.id}`}>
      <div className={css.row}>
        <span className={cn(css.tile, tone && css[tone])}>
          <Icon className={css.ico} aria-hidden />
        </span>
        <div>
          <h3>{title}</h3>
          <div className={css.meta}>
            {tags.map((tag, i) => (
              <Tag key={i} tone={tag.tone}>
                {tag.text}
              </Tag>
            ))}
          </div>
        </div>
        <div className={css.acts}>
          <button type="button" className={cn(css.btn, css.plain)} aria-expanded={open} onClick={onToggle} data-testid={`hub-open-${item.id}`}>
            {open ? t("queue.hide") : t("queue.details")}
          </button>
          {actions}
        </div>
      </div>
      {open && (
        <div className={css.more}>
          {item.k === "note" && (
            <>
              <p className={css.quote}>{item.finding.evidence}</p>
              {item.finding.detail && <p>{item.finding.detail}</p>}
              {item.finding.advice && <p>{d("eye.advice", { text: item.finding.advice })}</p>}
              {item.finding.user_name && <p className={css.hint}>{d("eye.owner", { name: item.finding.user_name })}</p>}
            </>
          )}
          {item.k === "reply" && <ChatLines chatId={item.waiting.id} name={item.waiting.name ?? item.waiting.phone ?? ""} />}
          {item.k === "pay" && <ClaimDetail claim={item.claim} busy={busy} act={act} money={money} />}
          {item.k === "ok" && (
            <>
              {item.action.text && <p>{item.action.text}</p>}
              {item.action.reason && <p>{d("agent.why", { reason: item.action.reason })}</p>}
              {!(item.action.ready ?? item.action.proposal !== "TRIAL") && <p className={css.hint}>{d("agent.trialFromPage")}</p>}
            </>
          )}
        </div>
      )}
    </li>
  );
}

/** The last words of a conversation that waits for an answer, read when the row is opened. */
function ChatLines({ chatId, name }: { chatId: string; name: string }) {
  const t = useTranslations("whatsappHub");
  const when = useWhen();
  const [lines, setLines] = useState<ChatLine[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let live = true;
    void getChatLines(chatId)
      .then((r) => {
        if (live) setLines(r.messages);
      })
      .catch(() => {
        if (live) setFailed(true);
      });
    return () => {
      live = false;
    };
  }, [chatId]);

  if (failed) return <p className={css.hint}>{t("queue.chatFailed")}</p>;
  if (lines === null) return <Loader2 className="text-primary size-5 animate-spin" aria-hidden />;
  if (lines.length === 0) return <p className={css.hint}>{t("queue.chatEmpty")}</p>;
  return (
    <div className={css.chat} data-testid="hub-chat">
      {lines.map((m) => (
        <p key={m.id} className={m.from_me ? css.us : undefined}>
          <small>
            {m.from_me ? t("queue.us") : name} · {when(m.sent_at)}
          </small>
          {m.body && m.body.trim() !== "" ? m.body : t(m.kind === "image" ? "queue.picture" : "queue.attachment")}
        </p>
      ))}
    </div>
  );
}

/** Why a transfer waits, its receipt, and the payer's open bills to put it on. */
function ClaimDetail({
  claim,
  busy,
  act,
  money,
}: {
  claim: PaymentClaim;
  busy: boolean;
  act: (work: () => Promise<void>, text: string, undo?: () => Promise<void>) => Promise<void>;
  money: (minor: number, currency: string | null) => string;
}) {
  const t = useTranslations("whatsappHub");
  const d = useTranslations("whatsappDesks");
  // The bill the receipt's amount fits is offered first.
  const first = claim.bills.find((b) => b.remaining_minor === claim.amount_minor && b.currency === claim.currency) ?? claim.bills[0];
  const amountFor = (billId: string) => {
    const bill = claim.bills.find((b) => b.id === billId);
    return bill ? String(Math.min(claim.amount_minor ?? bill.remaining_minor, bill.remaining_minor) / 100) : "";
  };
  const [billId, setBillId] = useState(first?.id ?? "");
  const [amount, setAmount] = useState(() => (first ? amountFor(first.id) : ""));
  const bill = claim.bills.find((b) => b.id === billId);
  const minor = Math.round(Number(amount) * 100);
  const over = bill !== undefined && minor > bill.remaining_minor;
  const valid = bill !== undefined && Number.isFinite(minor) && minor > 0 && !over;

  return (
    <>
      {claim.reason && <p>{d(`payments.reason.${claim.reason}`)}</p>}
      {claim.note && <p className={css.hint}>{claim.note}</p>}
      {claim.reference && (
        <p className={css.hint}>
          {d("payments.reference")}: <bdi dir="ltr">{claim.reference}</bdi>
        </p>
      )}
      {claim.has_proof && (
        <div>
          <button
            type="button"
            className={css.btn}
            onClick={() =>
              void fetchClaimProofUrl(claim.id)
                .then((url) => window.open(url, "_blank", "noopener"))
                .catch(() => {})
            }
            data-testid={`hub-receipt-${claim.id}`}
          >
            {d("payments.viewReceipt")}
          </button>
        </div>
      )}
      {claim.bills.length === 0 ? (
        <>
          <p className={css.hint}>{d("payments.noBills")}</p>
          <div>
            <button type="button" className={css.btn} disabled={busy} onClick={() => void act(async () => void (await dismissClaim(claim.id, true)), t("queue.removed"), async () => void (await reopenClaim(claim.id)))}>
              {d("payments.done")}
            </button>
          </div>
        </>
      ) : (
        <div className={css.bills}>
          {claim.bills.map((b) => (
            <label key={b.id}>
              <input
                type="radio"
                className={css.box}
                name={`bill-${claim.id}`}
                checked={billId === b.id}
                onChange={() => {
                  setBillId(b.id);
                  setAmount(amountFor(b.id));
                }}
              />
              {d("payments.billOption", { name: b.payer_name ?? claim.payer_name ?? claim.name ?? "", period: b.period, amount: money(b.remaining_minor, b.currency) })}
            </label>
          ))}
          {bill && claim.currency !== null && claim.currency !== bill.currency && <p className={css.hint}>{d("payments.otherCurrency", { paid: claim.currency, bill: bill.currency })}</p>}
          {over && bill && <p className={css.err}>{d("payments.amountOver", { amount: money(bill.remaining_minor, bill.currency) })}</p>}
          <div className={css.billsEnd}>
            <input
              type="number"
              inputMode="decimal"
              dir="ltr"
              min={0}
              step="0.01"
              className={cn(css.inp, css.amount)}
              value={amount}
              aria-label={bill ? d("payments.amount", { currency: bill.currency }) : ""}
              onChange={(e) => setAmount(e.target.value)}
              data-testid={`hub-amount-${claim.id}`}
            />
            <button
              type="button"
              className={cn(css.btn, css.main)}
              disabled={busy || !valid}
              onClick={() => void act(async () => void (await recordClaim(claim.id, billId, minor)), d("payments.recorded"))}
              data-testid={`hub-record-${claim.id}`}
            >
              {d("payments.confirmRecord")}
            </button>
          </div>
        </div>
      )}
    </>
  );
}
