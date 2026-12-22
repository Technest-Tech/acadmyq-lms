"use client";

import { MessageCircle, Trash2 } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { fieldClass } from "@/components/admin/field";
import { StatusChip, type ChipTone } from "@/components/admin/status-chip";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { ApiError } from "@/lib/api";
import { numeralLocale } from "@/lib/numerals";
import {
  SALES_STAGES,
  addSalesLeadEvent,
  deleteSalesLead,
  getSalesLead,
  updateSalesLead,
  type SalesCounts,
  type SalesEventKind,
  type SalesLead,
  type SalesLeadEvent,
  type SalesLeadPatch,
  type SalesStage,
} from "@/lib/sales-api";
import { cn } from "@/lib/utils";
import { dateFromToday, whatsappLink } from "./helpers";
import { EMPTY_DRAFT, LeadFields, draftOf, patchOf, type LeadDraft } from "./lead-fields";
import { TrialBlock } from "./trial-block";

/** How often a building trial account is asked about. */
const POLL_MS = 5000;

const EVENT_TONE: Record<SalesEventKind, ChipTone> = {
  NOTE: "neutral",
  CONTACT: "info",
  STAGE: "accent",
  TRIAL: "warn",
};

/**
 * One lead, worked from a single dialog: where they are, when to write to them next, their trial
 * account, everything said so far, and their details.
 *
 * Stage and follow-up date save the moment they change — they are the two things touched after
 * every conversation, and a Save button between a click and the list would only get forgotten. The
 * detail boxes below have their own Save, because half-typed text must not be sent.
 */
export function LeadDetail({
  initial,
  onClose,
  onChanged,
  onDeleted,
}: {
  /** The row that was clicked; null closes the dialog. Shown at once while the full lead loads. */
  initial: SalesLead | null;
  onClose: () => void;
  /** Something about the lead changed on the server: the list and its counts are stale. */
  onChanged: (counts?: SalesCounts) => void;
  onDeleted: () => void;
}) {
  const t = useTranslations("adminSales");
  const locale = useLocale();
  const leadId = initial?.id ?? null;

  const [lead, setLead] = useState<SalesLead | null>(initial);
  const [events, setEvents] = useState<SalesLeadEvent[] | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [draft, setDraft] = useState<LeadDraft>(EMPTY_DRAFT);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [noteBody, setNoteBody] = useState("");
  const [contacted, setContacted] = useState(false);
  const [adding, setAdding] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  // The parent passes a new arrow each render; the poller must not restart because of it.
  const onChangedRef = useRef(onChanged);
  useEffect(() => {
    onChangedRef.current = onChanged;
  });

  const load = useCallback(async (id: string) => {
    const res = await getSalesLead(id);
    setLead(res.lead);
    setEvents(res.events);

    return res.lead;
  }, []);

  // Open on the clicked row at once, then replace it with the full lead and its timeline.
  useEffect(() => {
    setLead(initial);
    setDraft(initial ? draftOf(initial) : EMPTY_DRAFT);
    setEvents(null);
    setLoadError(false);
    setError(null);
    setNoteBody("");
    setContacted(false);
    setConfirmDelete(false);
    if (leadId === null) return;

    let cancelled = false;
    getSalesLead(leadId)
      .then((res) => {
        if (cancelled) return;
        setLead(res.lead);
        setEvents(res.events);
        setDraft(draftOf(res.lead));
      })
      .catch(() => {
        if (!cancelled) setLoadError(true);
      });

    return () => {
      cancelled = true;
    };
    // Keyed on the lead's id: `initial` is a fresh object whenever the list refetches.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [leadId]);

  // A trial account takes a minute or two to build: ask again until it is ready or has failed.
  const building = lead?.trial?.status === "BUILDING";
  useEffect(() => {
    if (!building || leadId === null) return;
    const timer = window.setInterval(() => {
      load(leadId)
        .then((fresh) => {
          if (fresh.trial?.status !== "BUILDING") onChangedRef.current();
        })
        .catch(() => {
          // A missed poll is not an error worth showing: the next one asks again.
        });
    }, POLL_MS);

    return () => window.clearInterval(timer);
  }, [building, leadId, load]);

  const dateTime = useMemo(
    () => new Intl.DateTimeFormat(numeralLocale(locale === "ar" ? "ar-EG" : "en-GB"), { dateStyle: "medium", timeStyle: "short" }),
    [locale],
  );

  if (lead === null) return null;

  const wa = whatsappLink(lead.phone);
  const dirty = JSON.stringify(patchOf(draft)) !== JSON.stringify(patchOf(draftOf(lead)));

  /** Send a change, take the server's lead back, and refresh the timeline it may have added to. */
  async function patch(fields: SalesLeadPatch, resetDraft = false) {
    if (lead === null) return;
    setBusy(true);
    setError(null);
    try {
      const res = await updateSalesLead(lead.id, fields);
      setLead(res.lead);
      if (resetDraft) setDraft(draftOf(res.lead));
      onChanged(res.counts);
      load(lead.id).catch(() => {});
    } catch (e) {
      setError(e instanceof ApiError && e.status === 422 ? e.message : t("detail.error"));
    } finally {
      setBusy(false);
    }
  }

  function saveFields() {
    const fields = patchOf(draft);
    if (fields.name === "") {
      setError(t("form.nameRequired"));

      return;
    }
    void patch(fields, true);
  }

  async function addNote() {
    if (lead === null || noteBody.trim() === "") return;
    setAdding(true);
    setError(null);
    try {
      const res = await addSalesLeadEvent(lead.id, {
        kind: contacted ? "CONTACT" : "NOTE",
        body: noteBody.trim(),
      });
      setLead(res.lead);
      setEvents((prev) => [res.event, ...(prev ?? [])]);
      setNoteBody("");
      setContacted(false);
      onChanged();
    } catch (e) {
      setError(e instanceof ApiError && e.status === 422 ? e.message : t("detail.error"));
    } finally {
      setAdding(false);
    }
  }

  async function remove() {
    if (lead === null) return;
    setBusy(true);
    setError(null);
    try {
      await deleteSalesLead(lead.id);
      onDeleted();
    } catch (e) {
      setConfirmDelete(false);
      setError(e instanceof ApiError && e.status === 422 ? e.message : t("detail.error"));
    } finally {
      setBusy(false);
    }
  }

  const quick: Array<{ key: string; days: number }> = [
    { key: "tomorrow", days: 1 },
    { key: "in3", days: 3 },
    { key: "in7", days: 7 },
  ];

  return (
    <Modal
      open
      onClose={onClose}
      title={lead.name}
      description={lead.academy_name ?? t("detail.title")}
      size="xl"
      closeLabel={t("detail.close")}
      footer={
        <div className="flex flex-wrap items-center gap-2">
          <Button onClick={saveFields} disabled={busy || !dirty} data-testid="lead-save">
            {busy && dirty ? t("form.saving") : t("form.save")}
          </Button>
          <Button variant="outline" onClick={onClose}>
            {t("detail.close")}
          </Button>
          {confirmDelete ? (
            <span className="ms-auto flex flex-wrap items-center gap-2" data-testid="lead-delete-confirm">
              <span className="text-xs">{t("detail.deleteConfirmBody")}</span>
              <Button variant="destructive" size="sm" onClick={remove} disabled={busy} data-testid="lead-delete-yes">
                {t("detail.deleteConfirm")}
              </Button>
              <Button variant="outline" size="sm" onClick={() => setConfirmDelete(false)} disabled={busy}>
                {t("form.cancel")}
              </Button>
            </span>
          ) : (
            <Button
              variant="ghost"
              size="sm"
              className="text-destructive ms-auto"
              onClick={() => setConfirmDelete(true)}
              data-testid="lead-delete"
            >
              <Trash2 aria-hidden />
              {t("detail.delete")}
            </Button>
          )}
          {error ? (
            <span role="alert" className="text-destructive w-full text-xs" data-testid="lead-error">
              {error}
            </span>
          ) : null}
        </div>
      }
    >
      <div className="space-y-5 text-sm" data-testid="lead-detail">
        {/* Where they are, and when to write to them next. */}
        <section className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="block">
            <span className="mb-1.5 block text-xs font-medium">{t("columns.stage")}</span>
            <select
              data-testid="lead-stage"
              className={fieldClass}
              value={lead.stage}
              disabled={busy}
              onChange={(e) => void patch({ stage: e.target.value as SalesStage })}
            >
              {SALES_STAGES.map((stage) => (
                <option key={stage} value={stage}>
                  {t(`stage.${stage}`)}
                </option>
              ))}
            </select>
          </label>
          <div>
            <label className="block">
              <span className="mb-1.5 block text-xs font-medium">
                {t("columns.followUp")}
                {lead.follow_up_due ? (
                  <span className="ms-1.5 font-semibold text-amber-600 dark:text-amber-400">{t("followUp.due")}</span>
                ) : null}
              </span>
              <input
                type="date"
                data-testid="lead-follow-up"
                className={cn(fieldClass, lead.follow_up_due && "border-amber-500/60")}
                value={lead.follow_up_on ?? ""}
                disabled={busy}
                onChange={(e) => void patch({ follow_up_on: e.target.value === "" ? null : e.target.value })}
              />
            </label>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {quick.map((q) => (
                <Button
                  key={q.key}
                  variant="outline"
                  size="xs"
                  disabled={busy}
                  data-testid={`follow-${q.key}`}
                  onClick={() => void patch({ follow_up_on: dateFromToday(q.days) })}
                >
                  {t(`followUp.${q.key}`)}
                </Button>
              ))}
              {lead.follow_up_on ? (
                <Button
                  variant="ghost"
                  size="xs"
                  disabled={busy}
                  data-testid="follow-clear"
                  onClick={() => void patch({ follow_up_on: null })}
                >
                  {t("followUp.clear")}
                </Button>
              ) : null}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 sm:col-span-2">
            {wa ? (
              <a
                href={wa}
                target="_blank"
                rel="noreferrer"
                data-testid="lead-whatsapp"
                className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-emerald-600 px-3 text-sm font-medium text-white hover:bg-emerald-700"
              >
                <MessageCircle className="size-4" aria-hidden />
                {t("detail.whatsapp")}
              </a>
            ) : null}
            {lead.phone ? (
              <span dir="ltr" className="text-muted-foreground">
                {lead.phone}
              </span>
            ) : null}
            {lead.handle ? (
              <span dir="ltr" className="text-muted-foreground">
                {lead.handle}
              </span>
            ) : null}
            <span className="text-muted-foreground text-xs">
              {t("detail.lastContact")}:{" "}
              {lead.last_contact_at ? dateTime.format(new Date(lead.last_contact_at)) : t("detail.never")}
            </span>
          </div>
        </section>

        <TrialBlock
          lead={lead}
          onLead={(next) => {
            setLead(next);
            onChanged();
            load(next.id).catch(() => {});
          }}
        />

        {/* Everything said so far, newest first, and the box that adds to it. */}
        <section className="rounded-xl border p-4" data-testid="lead-timeline">
          <h3 className="mb-2.5 text-sm font-semibold">{t("timeline.title")}</h3>
          <textarea
            data-testid="note-body"
            className={cn(fieldClass, "h-auto py-2 leading-relaxed")}
            rows={2}
            value={noteBody}
            onChange={(e) => setNoteBody(e.target.value)}
            placeholder={t("timeline.placeholder")}
            maxLength={2000}
          />
          <div className="mt-2 flex flex-wrap items-center gap-3">
            <Button
              size="sm"
              onClick={addNote}
              disabled={adding || noteBody.trim() === ""}
              data-testid="note-add"
            >
              {adding ? t("timeline.adding") : t("timeline.add")}
            </Button>
            <label className="inline-flex items-center gap-1.5 text-xs">
              <input
                type="checkbox"
                data-testid="note-contacted"
                checked={contacted}
                onChange={(e) => setContacted(e.target.checked)}
                className="size-4"
              />
              {t("timeline.contacted")}
            </label>
          </div>

          {loadError ? (
            <p role="alert" className="text-destructive mt-3 text-xs">
              {t("detail.loadError")}
            </p>
          ) : events === null ? (
            <div className="bg-muted mt-3 h-10 animate-pulse rounded-lg" aria-hidden />
          ) : events.length === 0 ? (
            <p className="text-muted-foreground mt-3 text-xs">{t("timeline.empty")}</p>
          ) : (
            <ol className="mt-3 space-y-2.5">
              {events.map((event) => (
                <li key={event.id} className="bg-muted/40 rounded-lg p-2.5" data-testid="timeline-event">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <StatusChip tone={EVENT_TONE[event.kind]}>{t(`timeline.kind.${event.kind}`)}</StatusChip>
                    <span className="text-muted-foreground text-xs">{dateTime.format(new Date(event.created_at))}</span>
                    {event.actor_name ? (
                      <span className="text-muted-foreground text-xs">· {event.actor_name}</span>
                    ) : null}
                  </div>
                  <p className="mt-1 leading-relaxed break-words whitespace-pre-wrap" dir="auto">
                    {event.body}
                  </p>
                </li>
              ))}
            </ol>
          )}
        </section>

        <section>
          <h3 className="mb-2.5 text-sm font-semibold">{t("detail.fields")}</h3>
          <LeadFields draft={draft} onChange={setDraft} showLostReason={lead.stage === "LOST"} idPrefix="lead" />
        </section>
      </div>
    </Modal>
  );
}
