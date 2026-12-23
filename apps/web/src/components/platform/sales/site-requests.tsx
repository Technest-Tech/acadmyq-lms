"use client";

import { Download, MessageCircle } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useToast } from "@/components/ui/toast";
import { DEMO_REQUEST_STATUSES, listDemoRequests, updateDemoRequest, type DemoRequestRow, type DemoRequestStatus } from "@/lib/api";
import { COUNTRIES } from "@/lib/countries";
import { exportRowsToExcel } from "@/lib/export-excel";
import { formatNumber } from "@/lib/money";
import type { SalesLead } from "@/lib/sales-api";
import { momentText } from "../format";
import { PfFormDialog } from "../form-dialog";
import { PfDetail, PfDialog, PfEmpty, PfPanel, PfQuery, PfSelect, PfTag, type Tone } from "../parts";
import { everyPage, usePlatformData } from "../platform-data";
import { PfTable, type PfColumn } from "../table";
import { bookingIn } from "../work";
import { DEMO_PRODUCTS } from "./book-demo";
import { kindOfProduct, whatsappLink } from "./rules";

const TONE: Record<DemoRequestStatus, Tone> = { NEW: "blue", CONTACTED: "orange", QUALIFIED: "violet", WON: "green", LOST: "gray" };
const COUNTRY = new Map(COUNTRIES.map((country) => [country.code, country.name]));
const wantsToSubscribe = (row: DemoRequestRow) => row.source?.endsWith("?intent=subscribe") === true;

/** «طلبات الموقع»: every form sent from acadmyq.com, and what became of it. */
export function SiteRequests({ onLead }: { onLead: (known: Partial<SalesLead>) => void }) {
  const t = useTranslations("platform.sales.site");
  const tRequest = useTranslations("demoRequests");
  const tPanel = useTranslations("platform");
  const tSales = useTranslations("platform.sales");
  const locale = useLocale();
  const toast = useToast();
  const { now, scope } = usePlatformData();
  const [all, setAll] = useState<DemoRequestRow[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const [product, setProduct] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [updating, setUpdating] = useState(false);

  const read = useCallback(async () => {
    try {
      setAll(await everyPage((page) => listDemoRequests({ page, pageSize: 100, sort: "-created_at" })));
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, []);
  useEffect(() => {
    void read();
  }, [read, now]);

  const here = useMemo(() => (all ?? []).filter((row) => bookingIn(row, scope)), [all, scope]);
  const asked = search.trim().toLowerCase();
  const rows = here.filter(
    (row) =>
      (status === "" || row.status === status) &&
      (product === "" || row.product === product) &&
      (asked === "" || [row.name, row.phone, row.email, row.message].some((text) => text?.toLowerCase().includes(asked))),
  );
  const chosen = all?.find((row) => row.id === open);
  const country = (row: DemoRequestRow) => (row.country === null ? "—" : (COUNTRY.get(row.country) ?? row.country));

  const columns: PfColumn<DemoRequestRow>[] = [
    {
      key: "name",
      label: tRequest("columns.name"),
      cell: (row) => (
        <>
          {row.name}
          {row.role && <small>{row.role}</small>}
        </>
      ),
    },
    {
      key: "contact",
      label: tRequest("columns.contact"),
      cell: (row) => (
        <>
          <bdi dir="ltr">{row.phone}</bdi>
          {row.email && (
            <small>
              <bdi dir="ltr">{row.email}</bdi>
            </small>
          )}
        </>
      ),
    },
    {
      key: "product",
      label: tRequest("columns.product"),
      cell: (row) => (
        <>
          {tRequest(`product.${row.product}`)} {wantsToSubscribe(row) && <PfTag tone="violet">{t("subscribe")}</PfTag>}
        </>
      ),
    },
    { key: "created", label: tRequest("columns.created"), cell: (row) => momentText(row.created_at, locale) },
    { key: "status", label: tRequest("columns.status"), cell: (row) => <PfTag tone={TONE[row.status]}>{tRequest(`status.${row.status}`)}</PfTag> },
  ];

  const save = () =>
    exportRowsToExcel({
      fileName: tRequest("export.fileName"),
      sheetName: tRequest("export.sheet"),
      rightToLeft: locale === "ar",
      rows,
      columns: [
        { header: tRequest("columns.created"), value: (row) => row.created_at },
        { header: tRequest("columns.name"), value: (row) => row.name },
        { header: tRequest("columns.contact"), value: (row) => row.phone },
        { header: t("email"), value: (row) => row.email ?? "" },
        { header: tRequest("columns.country"), value: (row) => row.country ?? "" },
        { header: tRequest("columns.product"), value: (row) => tRequest(`product.${row.product}`) },
        { header: tRequest("detail.role"), value: (row) => row.role ?? "" },
        { header: tRequest("detail.message"), value: (row) => row.message ?? "" },
        { header: tRequest("columns.source"), value: (row) => row.source ?? "" },
        { header: tRequest("columns.status"), value: (row) => tRequest(`status.${row.status}`) },
        { header: tRequest("detail.note"), value: (row) => row.note ?? "" },
      ],
    }).catch(() => toast.error(tPanel("accounts.exportFailed")));

  const whatsapp = chosen === undefined ? null : whatsappLink(chosen.phone);
  return (
    <PfPanel title={t("title")} data-testid="site-requests">
      <div className="pf-tools">
        <PfQuery value={search} onChange={setSearch} placeholder={tRequest("searchPlaceholder")} data-testid="site-search" />
        <PfSelect aria-label={t("allStatuses")} value={status} onChange={(e) => setStatus(e.target.value)} data-testid="site-status">
          <option value="">{t("allStatuses")}</option>
          {DEMO_REQUEST_STATUSES.map((key) => (
            <option key={key} value={key}>
              {`${tRequest(`status.${key}`)} (${formatNumber(here.filter((row) => row.status === key).length, locale)})`}
            </option>
          ))}
        </PfSelect>
        {scope === "all" && (
          <PfSelect aria-label={tSales("allProducts")} value={product} onChange={(e) => setProduct(e.target.value)} data-testid="site-product">
            <option value="">{tSales("allProducts")}</option>
            {DEMO_PRODUCTS.map((key) => (
              <option key={key} value={key}>
                {tRequest(`product.${key}`)}
              </option>
            ))}
          </PfSelect>
        )}
        <button type="button" className="pf-btn" disabled={rows.length === 0} onClick={() => void save()} data-testid="site-export">
          <Download size={17} aria-hidden />
          {tPanel("accounts.export")}
        </button>
      </div>
      <PfTable
        columns={columns}
        rows={rows}
        rowKey={(row) => row.id}
        onOpen={(row) => setOpen(row.id)}
        limit={5}
        resetKey={`${scope}|${product}|${status}|${search}`}
        empty={
          <PfEmpty title={all !== null ? t("none") : failed ? t("failed") : tPanel("loading")}>
            {all === null && failed && (
              <button type="button" className="pf-btn" onClick={() => void read()}>
                {tPanel("today.retry")}
              </button>
            )}
          </PfEmpty>
        }
        data-testid="site-requests-table"
      />
      {chosen !== undefined && (
        <PfDialog title={chosen.name} drawer onClose={() => setOpen(null)} data-testid="site-request">
          <div className="pf-pad">
            <PfDetail label={tRequest("columns.status")}>
              <PfTag tone={TONE[chosen.status]}>{tRequest(`status.${chosen.status}`)}</PfTag> {wantsToSubscribe(chosen) && <PfTag tone="violet">{t("subscribe")}</PfTag>}
            </PfDetail>
            <PfDetail label={tRequest("columns.product")}>{tRequest(`product.${chosen.product}`)}</PfDetail>
            <PfDetail
              label={tSales("form.phone")}
              action={
                whatsapp !== null && (
                  <a href={whatsapp} target="_blank" rel="noreferrer" className="pf-btn">
                    <MessageCircle size={16} aria-hidden />
                    {tSales("whatsapp")}
                  </a>
                )
              }
            >
              <bdi dir="ltr">{chosen.phone}</bdi>
            </PfDetail>
            {chosen.email !== null && (
              <PfDetail label={t("email")}>
                <a href={`mailto:${chosen.email}`} dir="ltr">
                  {chosen.email}
                </a>
              </PfDetail>
            )}
            <PfDetail label={tRequest("columns.country")}>{country(chosen)}</PfDetail>
            <PfDetail label={tRequest("detail.role")}>{chosen.role ?? "—"}</PfDetail>
            <PfDetail label={tRequest("detail.source")}>
              <bdi dir="ltr">{chosen.source === "office" ? t("office") : (chosen.source ?? "—")}</bdi>
            </PfDetail>
            <PfDetail label={tRequest("detail.locale")}>{chosen.locale ?? "—"}</PfDetail>
            <PfDetail label={tRequest("detail.received")}>{momentText(chosen.created_at, locale, true)}</PfDetail>
            <div className="pf-group">{tRequest("detail.message")}</div>
            <p className="pf-explain" dir="auto" style={{ whiteSpace: "pre-wrap" }}>
              {chosen.message ?? tRequest("detail.noMessage")}
            </p>
            {chosen.note && (
              <>
                <div className="pf-group">{tRequest("detail.note")}</div>
                <p className="pf-explain" dir="auto" style={{ whiteSpace: "pre-wrap" }}>
                  {chosen.note}
                </p>
              </>
            )}
          </div>
          <div className="pf-foot">
            <button
              type="button"
              className="pf-btn"
              onClick={() => onLead({ name: chosen.name, phone: chosen.phone, kind: kindOfProduct(chosen.product), source: "WEBSITE", note: chosen.message })}
              data-testid="site-to-lead"
            >
              {tSales("booking.toLead")}
            </button>
            <button type="button" className="pf-btn pf-primary" onClick={() => setUpdating(true)} data-testid="site-update">
              {t("update")}
            </button>
          </div>
        </PfDialog>
      )}
      {chosen !== undefined && updating && (
        <PfFormDialog
          title={t("update")}
          explain={chosen.name}
          fields={[
            { name: "status", label: tRequest("columns.status"), type: "select", value: chosen.status, options: DEMO_REQUEST_STATUSES.map((value) => ({ value, label: tRequest(`status.${value}`) })) },
            { name: "note", label: tRequest("detail.note"), type: "area", value: chosen.note ?? "", maxLength: 2000, optional: true, hint: tRequest("detail.notePlaceholder") },
          ]}
          submit={tSales("save")}
          onClose={() => setUpdating(false)}
          onSubmit={async ({ status: next, note }) => {
            const { request } = await updateDemoRequest(chosen.id, { status: next as DemoRequestStatus, note: note || null });
            setAll((list) => list?.map((row) => (row.id === request.id ? request : row)) ?? null);
          }}
          data-testid="site-update-form"
        />
      )}
    </PfPanel>
  );
}
