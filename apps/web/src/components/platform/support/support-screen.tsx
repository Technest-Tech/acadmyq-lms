"use client";

import { Plus } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { formatNumber } from "@/lib/money";
import { getSupportInbox, type SupportRequestRow } from "@/lib/support-api";
import { formatRelativeTime } from "@/lib/time";
import { PageHead } from "../page-head";
import { PfEmpty, PfPanel, PfQuery, PfSelect, PfTabs, PfTag } from "../parts";
import { everyPage, usePlatformData } from "../platform-data";
import { PfTable, type PfColumn } from "../table";
import { useAddress } from "../use-address";
import { useTeam } from "../use-team";
import { Guides } from "./guides";
import { HelpVideos } from "./help-videos";
import { NewTicketDialog } from "./new-ticket";
import { TicketDrawer } from "./ticket-drawer";
import { inState, PRIORITY_TONE, TICKET_STATES, TICKET_TONE, ticketsOf } from "./tickets";

const TABS = ["tickets", "help"] as const;
type Tab = (typeof TABS)[number];
const tabHref = (tab: Tab) => (tab === "tickets" ? "/admin/support" : `/admin/support?tab=${tab}`);

/** Every request ever made, however many: the server pages them by fifty. */
const INBOX_PAGES = 60;

/** «الدعم الفني»: what clients ask for, and what they are shown so that they need not ask. */
export function SupportScreen() {
  const t = useTranslations("platform.support");
  const tPanel = useTranslations("platform");
  const { scope, now } = usePlatformData();
  const [address, set] = useAddress(["tab", "q", "state", "kind", "r", "page"]);
  const tab: Tab = TABS.find((key) => key === address.tab) ?? "tickets";
  const [adding, setAdding] = useState(false);
  const [tickets, setTickets] = useState<SupportRequestRow[] | null>(null);
  const [failed, setFailed] = useState(false);
  const round = useRef(0);

  const read = useCallback(async () => {
    const mine = ++round.current;
    try {
      const rows = await everyPage((page) => getSupportInbox({ status: "ALL", page }), INBOX_PAGES);
      if (mine !== round.current) return;
      setTickets(rows);
      setFailed(false);
    } catch {
      if (mine === round.current) setFailed(true);
    }
  }, []);
  useEffect(() => {
    void read();
  }, [read, now]);

  return (
    <>
      <PageHead
        title={tPanel("section.support")}
        sub={tPanel(`scope.${scope}`)}
        action={
          <button type="button" className="pf-btn pf-primary" onClick={() => setAdding(true)} data-testid="ticket-new">
            <Plus size={17} aria-hidden />
            {t("newTicket")}
          </button>
        }
      />
      <div className="pf-ui pf-pile" data-testid="support">
        <PfTabs
          label={tPanel("section.support")}
          current={tab}
          tabs={TABS.map((key) => ({ key, label: t(`tab.${key}`), href: tabHref(key) }))}
          onPick={(key) => set({ tab: key === "tickets" ? "" : key, page: "" })}
          data-testid="support-tabs"
        />
        {tab === "help" ? (
          <>
            <Guides />
            <HelpVideos />
          </>
        ) : (
          <Tickets tickets={tickets} failed={failed} read={() => void read()} address={address} set={set} />
        )}
      </div>
      {address.r !== "" && <TicketDrawer key={address.r} id={address.r} onClose={() => set({ r: "" })} />}
      {adding && (
        <NewTicketDialog
          onClose={() => setAdding(false)}
          onAdded={(id) => {
            void read();
            set({ tab: "", r: id });
          }}
        />
      )}
    </>
  );
}

function Tickets({
  tickets,
  failed,
  read,
  address,
  set,
}: {
  tickets: SupportRequestRow[] | null;
  failed: boolean;
  read: () => void;
  address: Record<"q" | "state" | "kind" | "page", string>;
  set: (patch: Partial<Record<"q" | "state" | "kind" | "page" | "r", string>>) => void;
}) {
  const t = useTranslations("platform.support");
  const tKind = useTranslations("support.kind");
  const tPanel = useTranslations("platform");
  const locale = useLocale();
  const team = useTeam();
  const { sources, scope } = usePlatformData();
  const kind = address.kind === "PROBLEM" || address.kind === "CHANGE" ? address.kind : null;
  const state = TICKET_STATES.find((key) => key === address.state) ?? null;
  const here = useMemo(() => ticketsOf(tickets ?? [], sources.clients, { scope, kind, search: address.q }), [tickets, sources.clients, scope, kind, address.q]);
  const rows = useMemo(() => here.filter((ticket) => inState(ticket, state)), [here, state]);
  const holders = useMemo(() => new Map((sources.company?.marks ?? []).map((mark) => [mark.item, mark.member_id])), [sources.company]);
  const counted = (key: typeof state) => `${t(key === null ? "state.all" : `state.${key}`)} (${formatNumber(here.filter((ticket) => inState(ticket, key)).length, locale)})`;

  const columns: PfColumn<SupportRequestRow>[] = [
    { key: "number", label: t("column.number"), cell: (row) => <bdi>{`#${formatNumber(row.number, locale)}`}</bdi> },
    {
      key: "title",
      label: t("column.subject"),
      cell: (row) => (
        <>
          <b dir="auto">{row.title}</b> {row.unread && <PfTag tone="blue">{t("unread")}</PfTag>}
          <small>{tKind(row.kind)}</small>
        </>
      ),
    },
    { key: "client", label: t("column.client"), cell: (row) => row.academy?.name ?? "—" },
    { key: "priority", label: t("column.priority"), cell: (row) => <PfTag tone={PRIORITY_TONE[row.priority]}>{t(`priority.${row.priority}`)}</PfTag> },
    {
      key: "status",
      label: t("column.status"),
      cell: (row) => (
        <>
          <PfTag tone={TICKET_TONE[row.status]}>{t(`status.${row.status}`)}</PfTag>
          <small>{formatRelativeTime(row.lastActivityAt, locale)}</small>
        </>
      ),
    },
    { key: "owner", label: t("column.owner"), cell: (row) => team.nameOf(holders.get(`ticket:${row.id}`) ?? null) },
  ];

  return (
    <PfPanel data-testid="tickets">
      <div className="pf-tools">
        <PfQuery value={address.q} onChange={(q) => set({ q })} placeholder={t("search")} data-testid="tickets-search" />
        <PfSelect aria-label={t("state.all")} value={state ?? ""} onChange={(e) => set({ state: e.target.value })} data-testid="tickets-state">
          <option value="">{counted(null)}</option>
          {TICKET_STATES.map((key) => (
            <option key={key} value={key}>
              {counted(key)}
            </option>
          ))}
        </PfSelect>
        <PfSelect aria-label={t("allKinds")} value={kind ?? ""} onChange={(e) => set({ kind: e.target.value })} data-testid="tickets-kind">
          <option value="">{t("allKinds")}</option>
          {(["PROBLEM", "CHANGE"] as const).map((key) => (
            <option key={key} value={key}>
              {tKind(key)}
            </option>
          ))}
        </PfSelect>
      </div>
      <PfTable
        columns={columns}
        rows={rows}
        rowKey={(row) => row.id}
        onOpen={(row) => set({ r: row.id })}
        resetKey={`${scope}|${kind}|${state}|${address.q}`}
        page={Number(address.page) || 0}
        onPage={(next) => set({ page: next === 0 ? "" : String(next) })}
        empty={
          <PfEmpty title={tickets !== null ? (tickets.length === 0 ? t("none") : tPanel("none")) : failed ? t("failed") : tPanel("loading")}>
            {tickets === null && failed && (
              <button type="button" className="pf-btn" onClick={read}>
                {tPanel("today.retry")}
              </button>
            )}
          </PfEmpty>
        }
        data-testid="tickets-table"
      />
    </PfPanel>
  );
}
