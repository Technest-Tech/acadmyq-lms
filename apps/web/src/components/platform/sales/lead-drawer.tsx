"use client";

import { MessageCircle } from "lucide-react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { useCallback, useEffect, useRef, useState } from "react";
import { errorMessage } from "@/components/finance/finance-format";
import {
  addSalesLeadEvent,
  deleteSalesLead,
  getSalesLead,
  updateSalesLead,
  type SalesEventKind,
  type SalesLead,
  type SalesLeadEvent,
} from "@/lib/sales-api";
import { formatNumber } from "@/lib/money";
import { longDay, momentText } from "../format";
import { PfFormDialog } from "../form-dialog";
import { PfDetail, PfDialog, PfTag, type Tone } from "../parts";
import { deskToday, usePlatformData } from "../platform-data";
import { useTeam } from "../use-team";
import { nextDay } from "../work-dialogs";
import { BookDemoDialog } from "./book-demo";
import { EditLeadDialog, UpdateLeadDialog } from "./lead-form";
import { leadName, newClientHref, stagesIn, STAGE_TONE, whatsappLink } from "./rules";
import { TrialBlock, TrialDialog } from "./trial-block";

/** How often a trial account being built is asked about. */
const POLL_MS = 5000;
const EVENT_TONE: Record<SalesEventKind, Tone> = { NOTE: "gray", CONTACT: "green", STAGE: "violet", TRIAL: "orange" };
const QUICK = [
  { key: "tomorrow", days: 1 },
  { key: "in3", days: 3 },
  { key: "in7", days: 7 },
] as const;

type Step = "update" | "edit" | "delete" | "book" | "trial-open" | "trial-delete" | null;

/** One lead, worked from the side: where it stands, when to write next, its trial account, and what was said. */
export function LeadDrawer({
  id,
  row,
  onClose,
  onSaved,
  onDeleted,
}: {
  id: string;
  /** The lead as the list has it: shown at once while the whole of it is read. */
  row: SalesLead | undefined;
  onClose: () => void;
  onSaved: (lead: SalesLead) => void;
  onDeleted: (id: string) => void;
}) {
  const t = useTranslations("platform.sales");
  const tPanel = useTranslations("platform");
  const locale = useLocale();
  const { sources, now, refresh } = usePlatformData();
  const team = useTeam();
  const [own, setOwn] = useState<SalesLead | null>(null);
  const [events, setEvents] = useState<SalesLeadEvent[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [step, setStep] = useState<Step>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const lead = own ?? row ?? null;

  const saved = useRef(onSaved);
  useEffect(() => {
    saved.current = onSaved;
  });
  const load = useCallback(async () => {
    const answer = await getSalesLead(id);
    setOwn(answer.lead);
    setEvents(answer.events);
    setFailed(false);
    return answer.lead;
  }, [id]);
  useEffect(() => {
    load().catch(() => setFailed(true));
  }, [load]);

  const building = lead?.trial?.status === "BUILDING";
  useEffect(() => {
    if (!building) return;
    const timer = window.setInterval(() => {
      load()
        .then((fresh) => {
          if (fresh.trial?.status !== "BUILDING") saved.current(fresh);
        })
        // A missed round is not worth showing: the next one asks again.
        .catch(() => {});
    }, POLL_MS);
    return () => window.clearInterval(timer);
  }, [building, load]);

  /** Something was changed: the drawer, the table, the history and today's list all follow. */
  const take = (next: SalesLead) => {
    setOwn(next);
    onSaved(next);
    refresh();
    load().catch(() => {});
  };

  if (lead === null) {
    return (
      <PfDialog title={t("lead")} drawer onClose={onClose} data-testid="lead-drawer">
        <div className="pf-pad">{failed ? <p className="pf-warn">{t("leadGone")}</p> : tPanel("loading")}</div>
      </PfDialog>
    );
  }

  const today = deskToday(now);
  const follow = async (day: string | null) => {
    setBusy(true);
    setError(null);
    try {
      take((await updateSalesLead(id, { follow_up_on: day })).lead);
    } catch (e) {
      setError(errorMessage(e, tPanel("form.failed")));
    } finally {
      setBusy(false);
    }
  };
  const whatsapp = whatsappLink(lead.phone);
  const holder = sources.company?.marks.find((mark) => mark.item === `lead:${id}`)?.member_id ?? null;
  const close = () => setStep(null);

  return (
    <>
      <PfDialog title={leadName(lead)} drawer keepOpen={step !== null} onClose={onClose} data-testid="lead-drawer">
        <div className="pf-pad">
          {lead.academy_name !== null && <PfDetail label={t("form.name")}>{lead.name}</PfDetail>}
          <PfDetail label={t("column.stage")}>
            <PfTag tone={STAGE_TONE[lead.stage]}>{t(`stage.${lead.stage}`)}</PfTag>
          </PfDetail>
          {lead.stage === "LOST" && lead.lost_reason !== null && <PfDetail label={t("lostWhy")}>{lead.lost_reason}</PfDetail>}
          <PfDetail label={t("service")}>
            {t(`kind.${lead.kind}`)}
            {lead.students_count !== null && ` · ${t("students", { count: lead.students_count, n: formatNumber(lead.students_count, locale) })}`}
          </PfDetail>
          <PfDetail
            label={t("form.phone")}
            action={
              whatsapp !== null && (
                <a href={whatsapp} target="_blank" rel="noreferrer" className="pf-btn" data-testid="lead-whatsapp">
                  <MessageCircle size={16} aria-hidden />
                  {t("whatsapp")}
                </a>
              )
            }
          >
            <bdi dir="ltr">{[lead.phone, lead.handle].filter(Boolean).join(" · ") || "—"}</bdi>
          </PfDetail>
          <PfDetail label={t("column.follow")} data-testid="lead-follow">
            {lead.follow_up_due ? <PfTag tone="orange">{longDay(lead.follow_up_on, locale)}</PfTag> : longDay(lead.follow_up_on, locale)}
          </PfDetail>
          <div className="pf-acts" style={{ paddingBottom: 10 }}>
            {QUICK.map(({ key, days }) => (
              <button key={key} type="button" className="pf-btn" disabled={busy} onClick={() => void follow(nextDay(today, days))} data-testid={`follow-${key}`}>
                {t(`quick.${key}`)}
              </button>
            ))}
            {lead.follow_up_on !== null && (
              <button type="button" className="pf-link" disabled={busy} onClick={() => void follow(null)} data-testid="follow-clear">
                {t("quick.clear")}
              </button>
            )}
          </div>
          {error !== null && (
            <p className="pf-warn" role="alert">
              {error}
            </p>
          )}
          <PfDetail label={t("column.source")}>{t(`source.${lead.source}`)}</PfDetail>
          {lead.offer !== null && <PfDetail label={t("form.offer")}>{lead.offer}</PfDetail>}
          <PfDetail label={t("lastContact")}>{lead.last_contact_at === null ? t("never") : momentText(lead.last_contact_at, locale)}</PfDetail>
          <PfDetail label={t("column.owner")}>{team.nameOf(holder)}</PfDetail>
          {lead.note !== null && (
            <p className="pf-explain" dir="auto" style={{ whiteSpace: "pre-wrap" }}>
              {lead.note}
            </p>
          )}
          <div className="pf-acts">
            <button type="button" className="pf-btn" onClick={() => setStep("edit")} data-testid="lead-edit">
              {t("editLead")}
            </button>
            <button type="button" className="pf-btn" onClick={() => setStep("book")} data-testid="lead-book">
              {t("bookDemo")}
            </button>
            <button type="button" className="pf-btn pf-danger" onClick={() => setStep("delete")} data-testid="lead-delete">
              {t("deleteLead")}
            </button>
          </div>

          <TrialBlock lead={lead} onLead={take} onStep={(next) => setStep(next === null ? null : `trial-${next}`)} />
          <History events={events} failed={failed} onRead={() => void load().catch(() => setFailed(true))} leadId={id} onLead={take} />
        </div>
        <div className="pf-foot">
          {lead.trial?.academy_id ? (
            <Link href={`/admin/clients/${lead.trial.academy_id}`} className="pf-btn" data-testid="lead-client">
              {t("openClient")}
            </Link>
          ) : (
            <Link href={newClientHref(lead)} className="pf-btn" data-testid="lead-to-client">
              {t("makeClient")}
            </Link>
          )}
          <button type="button" className="pf-btn pf-primary" onClick={() => setStep("update")} data-testid="lead-update">
            {t("update")}
          </button>
        </div>
      </PfDialog>

      {step === "update" && <UpdateLeadDialog lead={lead} onClose={close} onSaved={take} />}
      {step === "edit" && <EditLeadDialog lead={lead} onClose={close} onSaved={take} />}
      {step === "book" && <BookDemoDialog lead={lead} onClose={close} />}
      {step === "trial-open" && <TrialDialog step="open" lead={lead} onLead={take} onClose={close} />}
      {step === "trial-delete" && <TrialDialog step="delete" lead={lead} onLead={take} onClose={close} />}
      {step === "delete" && (
        <PfFormDialog
          title={t("deleteLead")}
          explain={t(lead.trial === null ? "deleteExplain" : "deleteTrialFirst", { name: leadName(lead) })}
          submit={t("deleteDo")}
          danger
          onClose={close}
          onSubmit={async () => {
            if (lead.trial !== null) throw new Error(t("deleteTrialFirst", { name: leadName(lead) }));
            await deleteSalesLead(id);
            onDeleted(id);
            refresh();
          }}
          data-testid="lead-delete-confirm"
        />
      )}
    </>
  );
}

/** Everything said and done so far, the latest first, under the box that adds to it. */
function History({ leadId, events, failed, onRead, onLead }: { leadId: string; events: SalesLeadEvent[] | null; failed: boolean; onRead: () => void; onLead: (lead: SalesLead) => void }) {
  const t = useTranslations("platform.sales");
  const tPanel = useTranslations("platform");
  const locale = useLocale();
  const [body, setBody] = useState("");
  const [contacted, setContacted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const add = async () => {
    setBusy(true);
    setError(null);
    try {
      const { lead } = await addSalesLeadEvent(leadId, { kind: contacted ? "CONTACT" : "NOTE", body: body.trim() });
      setBody("");
      setContacted(false);
      onLead(lead);
    } catch (e) {
      setError(errorMessage(e, tPanel("form.failed")));
    } finally {
      setBusy(false);
    }
  };

  /** The server writes a change of stage by the stages' codes. */
  const words = ({ body: line }: SalesLeadEvent) => {
    const moved = stagesIn(line);
    if (moved === null) return line;
    const to = t(`stage.${moved.to}`);
    return moved.from === null ? t("history.added", { to }) : t("history.moved", { from: t(`stage.${moved.from}`), to });
  };

  return (
    <section data-testid="lead-history">
      <div className="pf-group">{t("history.title")}</div>
      <label className="pf-field">
        {t("history.write")}
        <textarea rows={2} value={body} maxLength={2000} placeholder={t("history.placeholder")} onChange={(e) => setBody(e.target.value)} data-testid="note-body" />
      </label>
      <div className="pf-acts" style={{ paddingBlock: 9 }}>
        <button type="button" className="pf-btn" disabled={busy || body.trim() === ""} onClick={() => void add()} data-testid="note-add">
          {busy ? tPanel("form.saving") : t("history.add")}
        </button>
        <label className="pf-tick">
          <input type="checkbox" checked={contacted} onChange={(e) => setContacted(e.target.checked)} data-testid="note-contacted" />
          {t("history.contacted")}
        </label>
      </div>
      {error !== null && (
        <p className="pf-warn" role="alert">
          {error}
        </p>
      )}
      {events === null ? (
        failed ? (
          <p className="pf-warn">
            {t("history.failed")}{" "}
            <button type="button" className="pf-link" onClick={onRead}>
              {tPanel("today.retry")}
            </button>
          </p>
        ) : (
          <small>{tPanel("loading")}</small>
        )
      ) : events.length === 0 ? (
        <small>{t("history.none")}</small>
      ) : (
        events.map((event) => (
          <div key={event.id} className="pf-log" style={{ paddingInline: 0 }} data-testid="lead-event">
            <div>
              <b dir="auto" style={{ whiteSpace: "pre-wrap" }}>
                {words(event)}
              </b>
              <small>{[momentText(event.created_at, locale), event.actor_name].filter(Boolean).join(" · ")}</small>
            </div>
            <PfTag tone={EVENT_TONE[event.kind]}>{t(`history.kind.${event.kind}`)}</PfTag>
          </div>
        ))
      )}
    </section>
  );
}
