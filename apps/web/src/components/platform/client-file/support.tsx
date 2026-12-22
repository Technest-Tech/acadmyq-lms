"use client";

import { History, Plus } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useMemo, useState } from "react";
import { clientTabHref } from "@/components/clients/client-summary";
import { AdminRequestView, LogRequestModal } from "@/components/support/support-inbox";
import { getClientActivity, type ClientActivityRow } from "@/lib/api";
import { formatNumber } from "@/lib/money";
import { SUPPORT_OPEN, type SupportStatus } from "@/lib/support-api";
import { formatRelativeTime } from "@/lib/time";
import { longDay, moneyText } from "../format";
import { PfBadge, PfEmpty, PfPanel, PfTag, type Tone } from "../parts";
import { usePlatformData } from "../platform-data";
import { PfTable, type PfColumn } from "../table";
import type { SupportRequestRow } from "../types";
import { useClientFile } from "./context";

const TICKET_TONE: Record<SupportStatus, Tone> = { NEW: "blue", IN_PROGRESS: "orange", WAITING: "violet", DONE: "green", REJECTED: "gray", CANCELLED: "gray" };

/** «الدعم والنشاط»: what the client asked for, and what we did to its account. */
export function SupportTab({ open }: { open: string | null }) {
  const router = useRouter();
  const { id } = useClientFile();
  const [logging, setLogging] = useState(false);
  const here = clientTabHref(id, "support");

  if (open !== null) {
    return (
      <div data-testid="client-ticket">
        <AdminRequestView id={open} inClientPage onBack={() => router.push(here, { scroll: false })} />
      </div>
    );
  }
  return (
    <div className="pf-pile" data-testid="client-support">
      <Tickets onNew={() => setLogging(true)} />
      <Activity />
      <LogDialog open={logging} onClose={() => setLogging(false)} />
    </div>
  );
}

function LogDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { id, data, reload } = useClientFile();
  return (
    <LogRequestModal
      open={open}
      academyId={id}
      academyName={data.client.name}
      onClose={onClose}
      onLogged={() => {
        onClose();
        reload();
      }}
    />
  );
}

const waiting = (ticket: SupportRequestRow) => SUPPORT_OPEN.includes(ticket.status);

function Tickets({ onNew }: { onNew: () => void }) {
  const t = useTranslations("platform.file.support");
  const tFile = useTranslations("platform.file");
  const tKind = useTranslations("support.kind");
  const tStatus = useTranslations("adminSupport.status");
  const locale = useLocale();
  const { id, tickets } = useClientFile();
  // What is still waiting first, then the latest to move.
  const rows = useMemo(
    () => [...(tickets ?? [])].sort((a, b) => Number(waiting(b)) - Number(waiting(a)) || b.lastActivityAt.localeCompare(a.lastActivityAt)),
    [tickets],
  );
  const ticketHref = (row: SupportRequestRow) => `${clientTabHref(id, "support")}&r=${row.id}`;
  const columns: PfColumn<SupportRequestRow>[] = [
    { key: "number", label: t("number"), cell: (row) => `#${formatNumber(row.number, locale)}` },
    {
      key: "title",
      label: t("subject"),
      cell: (row) => (
        <>
          <Link href={ticketHref(row)}>{row.title}</Link>
          {row.unread && (
            <>
              {" "}
              <PfTag tone="blue">{t("unread")}</PfTag>
            </>
          )}
        </>
      ),
    },
    { key: "kind", label: t("kind"), cell: (row) => tKind(row.kind) },
    { key: "priority", label: t("priority"), cell: (row) => <PfTag tone={row.priority === "URGENT" ? "red" : "gray"}>{t(`priorities.${row.priority}`)}</PfTag> },
    { key: "status", label: t("status"), cell: (row) => <PfTag tone={TICKET_TONE[row.status]}>{tStatus(row.status)}</PfTag> },
    { key: "moved", label: t("moved"), cell: (row) => formatRelativeTime(row.lastActivityAt, locale) },
  ];
  return (
    <PfPanel
      title={t("tickets")}
      action={
        <button type="button" className="pf-btn" onClick={onNew} data-testid="support-log">
          <Plus size={17} aria-hidden />
          {t("add")}
        </button>
      }
      data-testid="client-tickets"
    >
      <PfTable
        columns={columns}
        rows={rows}
        rowKey={(row) => row.id}
        href={ticketHref}
        empty={<PfEmpty title={tickets === undefined ? tFile("unread") : t("none")} />}
      />
    </PfPanel>
  );
}

interface Line {
  id: string;
  at: string;
  text: string;
  by: string;
}

const FIRST = 10;

/** What we did to the account, the payments we wrote down, and the day it was opened: one list, the latest first. */
function Activity() {
  const t = useTranslations("platform.file.support");
  const tAction = useTranslations("platform.activity");
  const tService = useTranslations("platform.clients.service");
  const tMethod = useTranslations("finance.method");
  const locale = useLocale();
  const { now } = usePlatformData();
  const { id, data, account } = useClientFile();
  const [rows, setRows] = useState<ClientActivityRow[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [all, setAll] = useState(false);

  useEffect(() => {
    let alive = true;
    getClientActivity(id)
      .then((r) => {
        if (!alive) return;
        setRows(r.rows);
        setFailed(false);
      })
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
    };
  }, [id, now]);

  const lines = useMemo<Line[]>(() => {
    if (rows === null) return [];
    // A dot in a message's key means nesting, so `client.trashed` is worded under `client_trashed`.
    const words = (row: ClientActivityRow) => {
      const key = row.action.replaceAll(".", "_");
      const text = tAction.has(key) ? tAction(key) : tAction("other");
      return [row.module === null ? text : `${text} (${tService(row.module)})`, row.reason].filter(Boolean).join(" · ");
    };
    const opened = rows.some((row) => row.action === "academy.create" || row.action === "client.whatsapp_only_created");
    return [
      ...rows.map((row) => ({ id: row.id, at: row.created_at, text: words(row), by: row.actor ?? t("system") })),
      ...(account?.payments ?? []).map((payment) => ({
        id: payment.id,
        at: payment.created_at,
        text: t("paid", { amount: moneyText([{ currency: payment.currency, minor: payment.amount_minor }], locale) }),
        by: tMethod(payment.method),
      })),
      ...(opened ? [] : [{ id: "opened", at: data.client.created_at, text: tAction("academy_create"), by: "" }]),
    ].sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  }, [rows, account, data.client.created_at, t, tAction, tService, tMethod, locale]);

  return (
    <PfPanel title={t("activity")} data-testid="client-activity">
      {rows === null && <PfEmpty title={t(failed ? "activityFailed" : "activityLoading")} />}
      {(all ? lines : lines.slice(0, FIRST)).map((line) => (
        <div className="pf-log" key={line.id} data-testid="activity-line">
          <PfBadge icon={History} tone="gray" size={17} />
          <div>
            <b>{line.text}</b>
            <small>{[data.client.name, line.by].filter(Boolean).join(" · ")}</small>
          </div>
          <small title={longDay(line.at, locale)}>{formatRelativeTime(line.at, locale)}</small>
        </div>
      ))}
      {!all && lines.length > FIRST && (
        <div className="pf-more-row">
          <button type="button" className="pf-link" onClick={() => setAll(true)} data-testid="activity-all">
            {t("showAll", { n: formatNumber(lines.length, locale) })}
          </button>
        </div>
      )}
    </PfPanel>
  );
}
