"use client";

import { BellRing, Loader2, MessageCircle, Plus } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useCallback, useEffect, useMemo, useState } from "react";
import { LeadDetail } from "@/components/admin/sales/lead-detail";
import { whatsappLink } from "@/components/admin/sales/helpers";
import { NewLeadModal } from "@/components/admin/sales/new-lead-modal";
import { StatusChip, type ChipTone } from "@/components/admin/status-chip";
import { Button } from "@/components/ui/button";
import { DataTable, type ColumnDef } from "@/components/ui/data-table";
import type { DataTableQuery } from "@/lib/api";
import { numeralLocale } from "@/lib/numerals";
import {
  SALES_KINDS,
  SALES_SOURCES,
  SALES_STAGES,
  getSalesLead,
  listSalesLeads,
  type SalesCounts,
  type SalesLead,
  type SalesStage,
} from "@/lib/sales-api";
import { cn } from "@/lib/utils";

/**
 * Super Admin → Sales: everyone who asked about the system, where each one stands, and who is owed
 * a message today.
 *
 * The page opens on the counts (no banner): one tile per stage and one for follow-ups that are due,
 * and a tile is also the filter for the table under it. The table is the shared server-driven
 * `DataTable`; a row opens the lead's dialog, where the stage, the follow-up date, the timeline and
 * the trial account are worked.
 */

const STAGE_TONE: Record<SalesStage, ChipTone> = {
  NEW: "info",
  QUALIFIED: "accent",
  TRIAL: "warn",
  QUOTED: "accent",
  WON: "good",
  LOST: "neutral",
};

type TileKey = SalesStage | "due";

export function SalesScreen({ openLead = null }: { openLead?: string | null }) {
  const t = useTranslations("adminSales");
  const locale = useLocale();
  const [counts, setCounts] = useState<SalesCounts | null>(null);
  const [selected, setSelected] = useState<SalesLead | null>(null);
  const [creating, setCreating] = useState(false);
  const [refreshToken, setRefreshToken] = useState(0);
  const [activeTile, setActiveTile] = useState<TileKey | null>(null);
  const [preset, setPreset] = useState<{ values: Record<string, string>; token: number }>({ values: {}, token: 0 });

  // Opened on one lead by a link. One that is gone (deleted since) leaves the page as it is.
  useEffect(() => {
    if (openLead === null) return;
    let alive = true;
    getSalesLead(openLead)
      .then(({ lead }) => alive && setSelected(lead))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [openLead]);

  const dateFmt = useMemo(
    () => new Intl.DateTimeFormat(numeralLocale(locale === "ar" ? "ar-EG" : "en-GB"), { day: "numeric", month: "short", timeZone: "UTC" }),
    [locale],
  );
  const dateTimeFmt = useMemo(
    () => new Intl.DateTimeFormat(numeralLocale(locale === "ar" ? "ar-EG" : "en-GB"), { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }),
    [locale],
  );

  // The table owns the query; the whole-list counts ride along with every page, so the tiles stay
  // true without a second request. The tile highlight follows what the table is really filtered by
  // (a filter cleared from the table's own chips must switch the tile off too).
  const fetcher = useCallback(async (q: DataTableQuery) => {
    const result = await listSalesLeads(q);
    setCounts(result.counts);
    const filter = q.filter ?? {};
    setActiveTile(filter.due === "1" ? "due" : ((filter.stage as SalesStage | undefined) ?? null));

    return result;
  }, []);

  /** A tile narrows the table to its leads; the tile already on clears it. */
  function pickTile(key: TileKey) {
    const values: Record<string, string> = activeTile === key ? {} : key === "due" ? { due: "1" } : { stage: key };
    setPreset((prev) => ({ values, token: prev.token + 1 }));
  }

  const refresh = useCallback((nextCounts?: SalesCounts) => {
    if (nextCounts) setCounts(nextCounts);
    setRefreshToken((n) => n + 1);
  }, []);

  const columns: ColumnDef<SalesLead>[] = useMemo(
    () => [
      {
        key: "name",
        header: t("columns.name"),
        sortKey: "name",
        render: (row) => (
          <div className="min-w-0">
            <p className="truncate font-medium">{row.name}</p>
            {row.academy_name ? (
              <p className="text-muted-foreground truncate text-xs">{row.academy_name}</p>
            ) : null}
          </div>
        ),
      },
      {
        key: "kind",
        header: t("columns.kind"),
        render: (row) => <span className="text-sm">{t(`kind.${row.kind}`)}</span>,
      },
      {
        key: "students",
        header: t("columns.students"),
        sortKey: "students_count",
        render: (row) => (
          <span className="text-sm tabular-nums" dir="ltr">
            {row.students_count ?? "—"}
          </span>
        ),
      },
      {
        key: "stage",
        header: t("columns.stage"),
        sortKey: "stage",
        render: (row) => (
          <StatusChip tone={STAGE_TONE[row.stage]} dot>
            {t(`stage.${row.stage}`)}
          </StatusChip>
        ),
      },
      {
        key: "follow_up_on",
        header: t("columns.followUp"),
        sortKey: "follow_up_on",
        render: (row) =>
          row.follow_up_on ? (
            <span
              className={cn(
                "text-sm",
                row.follow_up_due
                  ? "rounded-md bg-amber-100 px-1.5 py-0.5 font-semibold text-amber-800 dark:bg-amber-950/40 dark:text-amber-300"
                  : "text-muted-foreground",
              )}
              data-due={row.follow_up_due ? "true" : undefined}
            >
              {dateFmt.format(new Date(`${row.follow_up_on}T00:00:00Z`))}
            </span>
          ) : (
            <span className="text-muted-foreground text-sm">—</span>
          ),
      },
      {
        key: "last_contact_at",
        header: t("columns.lastContact"),
        sortKey: "last_contact_at",
        hideOnCard: true,
        render: (row) => (
          <span className="text-muted-foreground text-sm">
            {row.last_contact_at ? dateTimeFmt.format(new Date(row.last_contact_at)) : "—"}
          </span>
        ),
      },
      {
        key: "trial",
        header: t("columns.trial"),
        render: (row) => {
          const trial = row.trial;
          if (trial === null) return <span className="text-muted-foreground text-sm">—</span>;
          if (trial.status === "BUILDING") {
            return (
              <StatusChip tone="info">
                <Loader2 className="size-3 animate-spin" aria-hidden />
                {t("trialState.building")}
              </StatusChip>
            );
          }
          if (trial.status === "FAILED") return <StatusChip tone="crit">{t("trialState.failed")}</StatusChip>;

          return (
            <div className="min-w-0">
              <StatusChip tone="good">{t("trialState.ready")}</StatusChip>
              <p
                className={cn(
                  "mt-0.5 truncate text-xs",
                  trial.last_login_at ? "text-muted-foreground" : "text-amber-600 dark:text-amber-400",
                )}
              >
                {trial.last_login_at
                  ? t("trialState.lastLogin", { when: dateTimeFmt.format(new Date(trial.last_login_at)) })
                  : t("trialState.neverOpened")}
              </p>
            </div>
          );
        },
      },
    ],
    [t, dateFmt, dateTimeFmt],
  );

  const tiles: Array<{ key: TileKey; label: string; value: number }> = [
    { key: "due", label: t("tiles.due"), value: counts?.due ?? 0 },
    ...SALES_STAGES.map((stage) => ({ key: stage as TileKey, label: t(`stage.${stage}`), value: counts?.[stage] ?? 0 })),
  ];

  return (
    <div className="space-y-5">
      <h1 className="sr-only">{t("title")}</h1>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 xl:grid-cols-7" data-testid="sales-tiles">
        {tiles.map((tile) => {
          const active = activeTile === tile.key;
          const due = tile.key === "due";

          return (
            <button
              key={tile.key}
              type="button"
              aria-pressed={active}
              data-testid={`sales-tile-${tile.key}`}
              onClick={() => pickTile(tile.key)}
              className={cn(
                "admin-surface admin-stat bg-card ring-foreground/[0.06] block min-w-0 rounded-xl p-4 text-start shadow-sm ring-1 transition-shadow hover:shadow-md",
                active && "ring-primary ring-2",
              )}
            >
              <span className="flex items-center justify-between gap-2">
                <span className="admin-stat__label text-muted-foreground truncate text-xs font-medium">{tile.label}</span>
                {due ? (
                  <span className="admin-stat__icon inline-flex shrink-0">
                    <BellRing className="text-muted-foreground/70 size-4 shrink-0" aria-hidden />
                  </span>
                ) : null}
              </span>
              {counts === null ? (
                <span className="bg-muted mt-2 block h-7 w-12 animate-pulse rounded-md" aria-hidden />
              ) : (
                <span
                  className={cn(
                    "admin-stat__value mt-1.5 block text-xl font-bold tracking-tight tabular-nums sm:text-2xl",
                    due && tile.value > 0 && "text-amber-600 dark:text-amber-400",
                  )}
                  dir="ltr"
                >
                  {tile.value}
                </span>
              )}
            </button>
          );
        })}
      </div>

      <section className="bg-card overflow-hidden rounded-2xl border p-4 shadow-sm">
        <DataTable<SalesLead>
          fetcher={fetcher}
          columns={columns}
          getRowId={(row) => row.id}
          onRowClick={(row) => setSelected(row)}
          searchable
          searchPlaceholder={t("searchPlaceholder")}
          emptyMessage={t("empty")}
          defaultSort="-created_at"
          refreshToken={refreshToken}
          filterPreset={preset}
          testId="sales-table"
          toolbar={
            <Button onClick={() => setCreating(true)} data-testid="new-lead">
              <Plus aria-hidden />
              {t("newLead")}
            </Button>
          }
          rowActions={(row) => {
            const wa = whatsappLink(row.phone);

            return wa ? (
              <a
                href={wa}
                target="_blank"
                rel="noreferrer"
                onClick={(e) => e.stopPropagation()}
                aria-label={t("detail.whatsapp")}
                title={t("detail.whatsapp")}
                className="inline-flex size-8 items-center justify-center rounded-lg text-emerald-600 hover:bg-emerald-50 dark:hover:bg-emerald-950/40"
              >
                <MessageCircle className="size-4" aria-hidden />
              </a>
            ) : null;
          }}
          filters={[
            {
              key: "stage",
              label: t("filters.stage"),
              options: SALES_STAGES.map((stage) => ({ value: stage, label: t(`stage.${stage}`) })),
            },
            {
              key: "kind",
              label: t("filters.kind"),
              options: SALES_KINDS.map((kind) => ({ value: kind, label: t(`kind.${kind}`) })),
            },
            {
              key: "source",
              label: t("filters.source"),
              options: SALES_SOURCES.map((source) => ({ value: source, label: t(`source.${source}`) })),
            },
            // Set only by the "follow-up due" tile; declared so the chip row can name it and offer a ✕.
            {
              key: "due",
              label: t("filters.due"),
              options: [{ value: "1", label: t("filters.dueYes") }],
              hidden: true,
            },
          ]}
          exportConfig={{
            fileName: t("export.fileName"),
            sheetName: t("export.sheet"),
            columns: [
              { header: t("columns.name"), value: (r) => r.name },
              { header: t("form.academyName"), value: (r) => r.academy_name ?? "" },
              { header: t("form.phone"), value: (r) => r.phone ?? "" },
              { header: t("form.handle"), value: (r) => r.handle ?? "" },
              { header: t("columns.kind"), value: (r) => t(`kind.${r.kind}`) },
              { header: t("columns.students"), value: (r) => r.students_count ?? "" },
              { header: t("form.source"), value: (r) => t(`source.${r.source}`) },
              { header: t("columns.stage"), value: (r) => t(`stage.${r.stage}`) },
              { header: t("form.offer"), value: (r) => r.offer ?? "" },
              { header: t("columns.followUp"), value: (r) => r.follow_up_on ?? "" },
              { header: t("columns.lastContact"), value: (r) => r.last_contact_at ?? "" },
              { header: t("form.note"), value: (r) => r.note ?? "" },
            ],
          }}
        />
      </section>

      <NewLeadModal
        open={creating}
        onClose={() => setCreating(false)}
        onCreated={(lead) => {
          setCreating(false);
          refresh();
          // Straight into the new lead: the next thing done is a note, a follow-up date or a trial.
          setSelected(lead);
        }}
      />

      <LeadDetail
        initial={selected}
        onClose={() => setSelected(null)}
        onChanged={refresh}
        onDeleted={() => {
          setSelected(null);
          refresh();
        }}
      />
    </div>
  );
}
