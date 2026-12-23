"use client";

import { Download, Plus, RotateCcw, SlidersHorizontal, X } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { useAuth } from "@/components/auth-provider";
import { clientTabHref, cyclesOf, monthlyOf, peopleLimits } from "@/components/clients/client-summary";
import { errorMessage } from "@/components/finance/finance-format";
import { useToast } from "@/components/ui/toast";
import { downloadAccountingSheet } from "@/lib/accounting-export";
import { listDeletedClients, restoreClient } from "@/lib/api";
import { formatNumber } from "@/lib/money";
import {
  clientRows,
  filterRows,
  owedByClient,
  PRODUCTS,
  SORTS,
  STATUS_FILTERS,
  type ClientFilters,
  type ClientRow,
  type Product,
  type Sort,
  type StatusFilter,
} from "./clients";
import { DraftsDialog, useDrafts, type Draft } from "./drafts-dialog";
import { PfFormDialog } from "./form-dialog";
import { longDay, moneyText } from "./format";
import { PageHead } from "./page-head";
import { PfDialog, PfEmpty, PfPanel, PfQuery, PfSelect, PfTabs } from "./parts";
import { HealthTag, PfPerson, useCycleText, useLastLogin, useServicesText } from "./person";
import { usePlatformData } from "./platform-data";
import { homeScope, type Scope } from "./scope";
import { PfTable, type PfColumn } from "./table";
import type { ClientDirectoryEntry } from "./types";
import { keep, readKept, useAddress } from "./use-address";
import { NewTaskDialog } from "./work-dialogs";

/** Every column the list can show. The first five are the design's, and what it opens on. */
const COLUMN_KEYS = [
  "services",
  "health",
  "cycle",
  "end",
  "owed",
  "lastLogin",
  "owner",
  "price",
  "students",
  "teachers",
  "lessons",
  "joined",
] as const;
type ColumnKey = (typeof COLUMN_KEYS)[number];
const FIRST_COLUMNS: ColumnKey[] = ["services", "health", "cycle", "end", "owed"];
const COLUMNS_KEY = "platform.clientColumns";
const LISTS_KEY = "platform.clientLists";

const isColumns = (value: unknown): value is ColumnKey[] =>
  Array.isArray(value) && value.length > 0 && value.every((key) => (COLUMN_KEYS as readonly unknown[]).includes(key));

/** A set of filters kept under a name, in the scope it was made in. */
interface KeptList extends Record<"q" | "product" | "status" | "sort", string> {
  name: string;
  scope: Scope;
}
const isLists = (value: unknown): value is KeptList[] =>
  Array.isArray(value) && value.every((list) => typeof (list as KeptList | null)?.name === "string");

const one = <T extends string>(all: readonly T[], value: string): T | null => all.find((item) => item === value) ?? null;

/**
 * «العملاء»: every client with what it takes, how it is running, when its period ends and what it owes, and
 * beside it the clients that were deleted and can come back. It follows the scope chosen at the top.
 */
export function ClientsScreen({ deleted = false }: { deleted?: boolean }) {
  const t = useTranslations("platform.clients");
  const tScope = useTranslations("platform.scope");
  const tSection = useTranslations("platform.section");
  const { scope } = usePlatformData();

  return (
    <>
      <PageHead title={tSection("clients")} sub={tScope(scope)} newClient />
      <div className="pf-ui pf-pile" data-testid="clients">
        <PfTabs
          label={tSection("clients")}
          current={deleted ? "deleted" : "all"}
          tabs={[
            { key: "all", label: t("tab.all"), href: "/admin/clients" },
            { key: "deleted", label: t("tab.deleted"), href: "/admin/clients/deleted" },
          ]}
        />
        {deleted ? <DeletedClients /> : <Directory />}
      </div>
    </>
  );
}

function Directory() {
  const t = useTranslations("platform.clients");
  const tPanel = useTranslations("platform");
  const toast = useToast();
  const { can } = useAuth();
  const { sources, known, failed, scope, refresh } = usePlatformData();
  const [address, setAddress] = useAddress(["q", "product", "status", "sort", "page"]);
  const [columns, setColumns] = useState<ColumnKey[]>(FIRST_COLUMNS);
  const [lists, setLists] = useState<KeptList[]>([]);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [dialog, setDialog] = useState<"columns" | "keep" | "follow" | { drafts: Draft[] } | null>(null);
  const draftsOf = useDrafts();
  const cells = useCells();

  // Read after mount, never during render: the server has no localStorage to agree with.
  useEffect(() => {
    setColumns(readKept(COLUMNS_KEY, isColumns, FIRST_COLUMNS));
    setLists(readKept(LISTS_KEY, isLists, []));
  }, []);

  const filters = useMemo<ClientFilters>(
    () => ({
      search: address.q,
      // Inside one service the list is that service's already.
      product: scope === "all" ? one<Product>(PRODUCTS, address.product) : null,
      status: one<StatusFilter>(STATUS_FILTERS, address.status),
      sort: one<Sort>(SORTS, address.sort),
    }),
    [address, scope],
  );
  const owed = useMemo(
    () => (sources.dues === null ? null : owedByClient(sources.dues.late, sources.clients, scope)),
    [sources.dues, sources.clients, scope],
  );
  const rows = useMemo(
    () => filterRows(clientRows(sources.clients, sources.attention, sources.lms, owed), scope, filters),
    [sources, owed, scope, filters],
  );
  const chosen = rows.filter((row) => picked.has(row.client.id));
  const asked = [scope, filters.search, filters.product, filters.status, filters.sort].join("|");

  // What was ticked under other filters is not what "these clients" means any more.
  useEffect(() => setPicked(new Set()), [asked]);

  const pick = useCallback(
    (ids: string[], on: boolean) =>
      setPicked((prev) => {
        const next = new Set(prev);
        for (const id of ids) if (on) next.add(id);
        else next.delete(id);
        return next;
      }),
    [],
  );
  const keepLists = (next: KeptList[]) => {
    setLists(next);
    keep(LISTS_KEY, next);
  };
  const exportRows = useExport();
  const mine = lists.filter((list) => list.scope === scope);
  const now = { q: address.q, product: address.product, status: address.status, sort: address.sort };
  const filtered = Object.values(now).some((value) => value !== "");

  return (
    <PfPanel>
      <div className="pf-tools">
        <PfQuery value={address.q} onChange={(q) => setAddress({ q })} placeholder={t("search")} data-testid="clients-search" />
        {scope === "all" && (
          <PfSelect aria-label={t("product.all")} value={filters.product ?? ""} onChange={(e) => setAddress({ product: e.target.value })} data-testid="clients-product">
            <option value="">{t("product.all")}</option>
            {PRODUCTS.map((key) => (
              <option key={key} value={key}>
                {t(`product.${key}`)}
              </option>
            ))}
          </PfSelect>
        )}
        <PfSelect aria-label={t("filter.all")} value={filters.status ?? ""} onChange={(e) => setAddress({ status: e.target.value })} data-testid="clients-status">
          <option value="">{t("filter.all")}</option>
          {STATUS_FILTERS.map((key) => (
            <option key={key} value={key}>
              {t(`filter.${key}`)}
            </option>
          ))}
        </PfSelect>
        <PfSelect aria-label={t("sort.label")} value={filters.sort ?? ""} onChange={(e) => setAddress({ sort: e.target.value })} data-testid="clients-sort">
          <option value="">{t("sort.pressing")}</option>
          {SORTS.map((key) => (
            <option key={key} value={key}>
              {t(`sort.${key}`)}
            </option>
          ))}
        </PfSelect>
        <button type="button" className="pf-ico" aria-label={t("columns.open")} title={t("columns.open")} onClick={() => setDialog("columns")} data-testid="clients-columns">
          <SlidersHorizontal size={20} aria-hidden />
        </button>
        <button type="button" className="pf-ico" aria-label={t("export.open")} title={t("export.open")} disabled={rows.length === 0} onClick={() => exportRows(rows)} data-testid="clients-export">
          <Download size={20} aria-hidden />
        </button>
      </div>

      <div className="pf-saved">
        <button type="button" onClick={() => setDialog("keep")} data-testid="clients-keep">
          <Plus size={14} aria-hidden />
          {t("kept.add")}
        </button>
        {mine.map((list) => (
          <span key={list.name}>
            <button
              type="button"
              aria-pressed={filtered && (Object.keys(now) as (keyof typeof now)[]).every((key) => (list[key] ?? "") === now[key])}
              onClick={() => setAddress({ q: list.q, product: list.product, status: list.status, sort: list.sort })}
            >
              {list.name}
            </button>
            <button type="button" aria-label={t("kept.remove", { name: list.name })} title={t("kept.remove", { name: list.name })} onClick={() => keepLists(lists.filter((l) => l !== list))}>
              <X size={13} aria-hidden />
            </button>
          </span>
        ))}
        <button
          type="button"
          onClick={() => {
            setAddress({ q: "", product: "", status: "", sort: "" });
            setPicked(new Set());
          }}
        >
          {t("clear")}
        </button>
      </div>

      {chosen.length > 0 && (
        <div className="pf-tools" data-testid="clients-picked">
          <b>{t("picked", { count: chosen.length, n: cells.number(chosen.length) })}</b>
          {can("platform.manage") && (
            <button type="button" className="pf-btn" onClick={() => setDialog("follow")} data-testid="clients-follow">
              {t("follow")}
            </button>
          )}
          <button type="button" className="pf-btn" onClick={() => setDialog({ drafts: draftsOf(chosen) })} data-testid="clients-drafts">
            {t("drafts")}
          </button>
          <button type="button" className="pf-btn" onClick={() => setPicked(new Set())}>
            {t("unpick")}
          </button>
        </div>
      )}

      {failed.includes("clients") && (
        <div className="pf-tools">
          <div className="pf-note" role="alert" style={{ flex: 1 }}>
            <span>{t("failed")}</span>
            <button type="button" onClick={refresh}>
              {tPanel("today.retry")}
            </button>
          </div>
        </div>
      )}

      <PfTable
        data-testid="clients-table"
        columns={[cells.person, ...columns.map((key) => cells.of(key))]}
        rows={rows}
        rowKey={(row) => row.client.id}
        href={(row) => clientTabHref(row.client.id, "overview")}
        picks={{ picked, onPick: pick, name: (row) => row.client.name }}
        resetKey={asked}
        page={Number(address.page) || 0}
        onPage={(page) => setAddress({ page: page === 0 ? "" : String(page) })}
        empty={<PfEmpty title={known.has("clients") ? tPanel("none") : failed.includes("clients") ? t("failed") : tPanel("loading")} />}
      />

      {dialog === "columns" && (
        <ColumnsDialog
          columns={columns}
          onClose={() => setDialog(null)}
          onSave={(next) => {
            setColumns(next);
            keep(COLUMNS_KEY, next);
            setDialog(null);
          }}
        />
      )}
      {dialog === "keep" && (
        <PfFormDialog
          title={t("kept.title")}
          fields={[{ name: "name", label: t("kept.name"), maxLength: 40 }]}
          submit={t("kept.save")}
          onClose={() => setDialog(null)}
          onSubmit={async ({ name = "" }) => keepLists([...lists.filter((l) => l.name !== name || l.scope !== scope), { ...now, name, scope }])}
        />
      )}
      {dialog === "follow" && (
        <NewTaskDialog
          clients={chosen.map((row) => row.client)}
          onClose={() => setDialog(null)}
          onAdded={() => {
            toast.success(t("followed", { count: chosen.length, n: cells.number(chosen.length) }));
            setPicked(new Set());
          }}
        />
      )}
      {dialog !== null && typeof dialog === "object" && <DraftsDialog drafts={dialog.drafts} onClose={() => setDialog(null)} />}
    </PfPanel>
  );
}

/** What each column writes, on the page. */
function useCells() {
  const t = useTranslations("platform.clients");
  const tPlan = useTranslations("accounts.agreement.plan");
  const cycleText = useCycleText();
  const locale = useLocale();
  const { now } = usePlatformData();
  const services = useServicesText();
  const lastLogin = useLastLogin();
  const number = (value: number) => formatNumber(value, locale);
  const outOf = (used: number, limit: number | null | undefined) => (limit ? `${number(used)} / ${number(limit)}` : number(used));

  const text: Record<ColumnKey, (row: ClientRow) => ReactNode> = {
    services: (row) => services(row.client, row.home),
    health: (row) => <HealthTag status={row.status} trouble={row.trouble} />,
    cycle: ({ client }) => {
      const { cycle } = cycleText(client.account);
      if (cycle !== null) return cycle;
      if (client.account?.plan) return tPlan(client.account.plan);
      return client.status === "TRIAL" ? "—" : t("noAgreement");
    },
    end: (row) => longDay(row.end, locale),
    owed: (row) => owedText(row, locale),
    lastLogin: (row) => lastLogin(row.client, now),
    owner: ({ client }) => client.owner_name ?? (client.client_type === "WHATSAPP" ? "—" : t("noOwner")),
    price: ({ client }) => cycleText(client.account).price ?? "—",
    students: ({ client }) => outOf(client.student_count, peopleLimits(client.modules)?.students),
    teachers: ({ client }) => outOf(client.teacher_count, peopleLimits(client.modules)?.teachers),
    lessons: ({ client }) => number(client.lessons_this_month),
    joined: ({ client }) => longDay(client.created_at, locale),
  };

  return {
    number,
    person: {
      key: "client",
      label: t("column.client"),
      cell: ({ client, home }: ClientRow) => (
        <PfPerson name={client.name} home={home} subdomain={client.subdomain} owner={client.owner_name} href={clientTabHref(client.id, "overview")} />
      ),
    } satisfies PfColumn<ClientRow>,
    of: (key: ColumnKey): PfColumn<ClientRow> => ({ key, label: t(`column.${key}`), cell: text[key] }),
  };
}

/** What a client owes; nothing owed is a zero in its own currency, and no account at all is a dash. */
export function owedText({ client, owed }: Pick<ClientRow, "client" | "owed">, locale: string): string {
  if (owed.length > 0) return moneyText(owed, locale);
  if (!client.account) return "—";
  return moneyText([{ currency: client.account.recurring?.currency ?? client.account.next_due_currency ?? "EGP", minor: 0 }], locale);
}

/** The list as it is filtered now, as one sheet: everything the columns can say, and the phones. */
function useExport() {
  const t = useTranslations("platform.clients");
  const cycleText = useCycleText();
  const tPanel = useTranslations("platform.form");
  const locale = useLocale();
  const toast = useToast();
  const { now } = usePlatformData();
  const services = useServicesText();
  const lastLogin = useLastLogin();

  return (rows: ClientRow[]) => {
    const status = (row: ClientRow) => t(row.trouble === null ? `status.${row.status}` : `health.${row.trouble}`);
    void downloadAccountingSheet<ClientRow>({
      fileName: t("export.file"),
      sheetName: t("export.sheet"),
      rightToLeft: locale === "ar",
      rows,
      columns: [
        { header: t("column.client"), width: 30, value: (row) => row.client.name },
        { header: t("column.services"), width: 26, value: (row) => services(row.client, row.home) },
        { header: t("column.health"), value: status },
        { header: t("column.owner"), width: 24, value: (row) => row.client.owner_name },
        { header: t("export.phone"), value: (row) => row.client.owner_phone },
        { header: t("export.email"), width: 28, value: (row) => row.client.owner_email },
        { header: t("column.cycle"), value: ({ client }) => cycleText(client.account).cycle },
        // A number to sum, so only what one cell can hold: the month's worth when a client pays on two cycles.
        { header: t("export.perMonth"), kind: "money", value: ({ client }) => (cyclesOf(client.account).length === 0 ? null : Math.round(monthlyOf(client.account))) },
        { header: t("export.currency"), width: 10, value: ({ client }) => cyclesOf(client.account)[0]?.currency },
        { header: t("column.price"), width: 26, value: ({ client }) => cycleText(client.account).price },
        { header: t("column.end"), value: (row) => (row.end === null ? null : longDay(row.end, locale)) },
        { header: t("column.owed"), value: (row) => (row.owed.length > 0 ? moneyText(row.owed, locale) : null) },
        { header: t("column.students"), kind: "number", value: ({ client }) => client.student_count },
        { header: t("column.teachers"), kind: "number", value: ({ client }) => client.teacher_count },
        { header: t("column.lessons"), kind: "number", value: ({ client }) => client.lessons_this_month },
        { header: t("column.lastLogin"), value: ({ client }) => lastLogin(client, now) },
        { header: t("column.joined"), value: ({ client }) => longDay(client.created_at, locale) },
      ],
    }).catch((e: unknown) => toast.error(errorMessage(e, tPanel("failed"))));
  };
}

function ColumnsDialog({ columns, onSave, onClose }: { columns: ColumnKey[]; onSave: (columns: ColumnKey[]) => void; onClose: () => void }) {
  const t = useTranslations("platform.clients");
  const [mine, setMine] = useState(columns);

  return (
    <PfDialog title={t("columns.title")} onClose={onClose} data-testid="columns">
      <div className="pf-pad">
        {[...mine, ...COLUMN_KEYS.filter((key) => !mine.includes(key))].map((key) => (
          <div className="pf-detail" key={key}>
            <label className="pf-check">
              <input
                type="checkbox"
                checked={mine.includes(key)}
                onChange={() => setMine((prev) => (prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]))}
              />
              {t(`column.${key}`)}
            </label>
            {mine.indexOf(key) > 0 && (
              <button type="button" className="pf-btn" onClick={() => setMine((prev) => [key, ...prev.filter((k) => k !== key)])}>
                {t("columns.first")}
              </button>
            )}
          </div>
        ))}
      </div>
      <div className="pf-foot">
        <button type="button" className="pf-btn" onClick={() => setMine(FIRST_COLUMNS)}>
          {t("columns.reset")}
        </button>
        <button type="button" className="pf-btn pf-primary" disabled={mine.length === 0} onClick={() => onSave(mine)} data-testid="columns-save">
          {t("columns.save")}
        </button>
      </div>
    </PfDialog>
  );
}

/** «المحذوفون»: closed, in no other list, and everything of theirs kept until it is brought back. */
function DeletedClients() {
  const t = useTranslations("platform.clients");
  const tTrash = useTranslations("clients.trash");
  const tPanel = useTranslations("platform");
  const locale = useLocale();
  const toast = useToast();
  const { can } = useAuth();
  const { scope, refresh } = usePlatformData();
  const services = useServicesText();
  const [clients, setClients] = useState<ClientDirectoryEntry[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [address, setAddress] = useAddress(["q"]);
  const [asking, setAsking] = useState<ClientDirectoryEntry | null>(null);

  const load = useCallback(async () => {
    try {
      setClients((await listDeletedClients()).clients);
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, []);
  useEffect(() => void load(), [load]);

  const rows = useMemo(() => {
    // The server's own order: the most recently deleted first.
    const kept = new Set(
      filterRows(clientRows(clients ?? [], null, []), scope, { search: address.q, product: null, status: null, sort: null }).map((row) => row.client.id),
    );
    return (clients ?? []).filter((client) => kept.has(client.id));
  }, [clients, scope, address.q]);

  const columns: PfColumn<ClientDirectoryEntry>[] = [
    {
      key: "client",
      label: t("column.client"),
      cell: (c) => <PfPerson name={c.name} home={homeScope(c)} subdomain={c.subdomain} owner={c.owner_name} href={clientTabHref(c.id, "overview")} />,
    },
    { key: "services", label: t("column.services"), cell: (c) => services(c, homeScope(c)) },
    { key: "size", label: t("column.size"), cell: (c) => t("size", { students: formatNumber(c.student_count, locale), teachers: formatNumber(c.teacher_count, locale) }) },
    { key: "deletedOn", label: t("column.deletedOn"), cell: (c) => longDay(c.deleted_at, locale) },
    { key: "deletedBy", label: t("column.deletedBy"), cell: (c) => c.deleted_by_name ?? "—" },
    { key: "was", label: t("column.was"), cell: (c) => (c.status_before_delete ? t(`status.${c.status_before_delete}`) : "—") },
    ...(can("academy.delete")
      ? [
          {
            key: "restore",
            label: t("column.action"),
            cell: (c: ClientDirectoryEntry) => (
              <button type="button" className="pf-btn" onClick={() => setAsking(c)} data-testid={`restore-${c.id}`}>
                <RotateCcw size={15} aria-hidden />
                {t("restore")}
              </button>
            ),
          },
        ]
      : []),
  ];

  return (
    <PfPanel>
      <div className="pf-tools">
        <PfQuery value={address.q} onChange={(q) => setAddress({ q })} placeholder={t("search")} data-testid="clients-search" />
      </div>
      <PfTable
        data-testid="deleted-table"
        columns={columns}
        rows={rows}
        rowKey={(c) => c.id}
        href={(c) => clientTabHref(c.id, "overview")}
        resetKey={`${scope}|${address.q}`}
        empty={
          <PfEmpty title={failed ? t("failed") : clients === null ? tPanel("loading") : clients.length === 0 ? tTrash("empty") : tPanel("none")}>
            {failed && (
              <button type="button" className="pf-btn" onClick={() => void load()}>
                {tPanel("today.retry")}
              </button>
            )}
          </PfEmpty>
        }
      />
      {asking !== null && (
        <PfFormDialog
          title={tTrash("restoreTitle", { name: asking.name })}
          explain={tTrash("restoreBody")}
          submit={t("restore")}
          onClose={() => setAsking(null)}
          onSubmit={async () => {
            await restoreClient(asking.id);
            toast.success(tTrash("restored", { name: asking.name }));
            refresh();
            await load();
          }}
          data-testid="restore-dialog"
        />
      )}
    </PfPanel>
  );
}

