"use client";

import { Download, RefreshCw } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";
import { clientTabHref } from "@/components/clients/client-summary";
import { useToast } from "@/components/ui/toast";
import { getWhatsappActivity, type WhatsAppActivityRow } from "@/lib/api";
import { exportRowsToExcel } from "@/lib/export-excel";
import { formatNumber } from "@/lib/money";
import { momentText } from "../format";
import { PfDetail, PfEmpty, PfPanel, PfSelect, PfTag, type Tone } from "../parts";
import { usePlatformData } from "../platform-data";
import { PfTable, type PfColumn } from "../table";
import { useEnd, useFirstColumns, type ProductTable } from "./products-screen";
import { arrivedShare, ARRIVED_LOW, type LinkState, type ProductRow } from "./rules";

export const LINK_TONE: Record<LinkState, Tone> = { connected: "green", pairing: "orange", down: "red", out: "red", none: "gray" };

/** Whether the service is the whole of what the client bought or goes with something else. */
const kindOf = (row: ProductRow) => (row.home === "whatsapp" ? "alone" : row.home === "courses" ? "withCourses" : "withSchool");

/** «الأرقام»: whose number is linked, what it sent, and whether what it sent arrived. */
export function NumbersTable({ read, ...table }: ProductTable & { read: boolean }) {
  const t = useTranslations("platform.products");
  const tKind = useTranslations("platform.file.whatsapp");
  const tPanel = useTranslations("platform");
  const locale = useLocale();
  const end = useEnd();
  const n = (value: number) => formatNumber(value, locale);
  const columns: PfColumn<ProductRow>[] = [
    ...useFirstColumns(),
    { key: "kind", label: t("column.linkKind"), cell: (row) => tKind(kindOf(row)) },
    {
      key: "link",
      label: t("column.link"),
      cell: ({ link, number }) =>
        !read ? (
          tPanel("loading")
        ) : (
          <>
            <PfTag tone={LINK_TONE[link]}>{t(`link.${link}`)}</PfTag>
            {number !== undefined && (number.type1_billing_enabled || number.type2_lessons_enabled) && (
              <small>{[number.type2_lessons_enabled && t("reminds.lessons"), number.type1_billing_enabled && t("reminds.bills")].filter(Boolean).join(" · ")}</small>
            )}
          </>
        ),
    },
    {
      key: "sent",
      label: t("column.sent"),
      cell: ({ number }) =>
        number === undefined || number.sent_count + number.failed_count === 0 ? (
          "—"
        ) : (
          <>
            {n(number.sent_count)}
            {number.failed_count > 0 && <small>{t("notSent", { n: n(number.failed_count) })}</small>}
          </>
        ),
    },
    {
      key: "arrived",
      label: t("column.arrived"),
      cell: ({ number }) => {
        const share = arrivedShare(number);
        return share === null ? <span title={t("tooFew")}>—</span> : <PfTag tone={share >= 90 ? "green" : share >= ARRIVED_LOW ? "orange" : "red"}>{`${n(share)}%`}</PfTag>;
      },
    },
    { key: "end", label: t("column.end"), cell: (row) => end(row.end) },
  ];
  return <PfTable columns={columns} {...table} rowKey={(row) => row.client.id} href={(row) => clientTabHref(row.client.id, "services")} data-testid="numbers-table" />;
}

/** The numbers as they are filtered, in a sheet. */
NumbersTable.Export = function ExportNumbers({ rows }: { rows: readonly ProductRow[] }) {
  const t = useTranslations("platform.products");
  const tKind = useTranslations("platform.file.whatsapp");
  const tPanel = useTranslations("platform");
  const toast = useToast();
  const locale = useLocale();
  const yes = (on: boolean | undefined) => tKind(on === true ? "on" : "off");
  const save = () =>
    exportRowsToExcel({
      fileName: t("export.file"),
      sheetName: t("tab.whatsapp"),
      rightToLeft: locale === "ar",
      rows: [...rows],
      columns: [
        { header: t("column.client"), value: (row) => row.client.name },
        { header: t("column.linkKind"), value: (row) => tKind(kindOf(row)) },
        { header: t("column.link"), value: (row) => t(`link.${row.link}`) },
        { header: t("reminds.lessons"), value: (row) => yes(row.number?.type2_lessons_enabled) },
        { header: t("reminds.bills"), value: (row) => yes(row.number?.type1_billing_enabled) },
        { header: t("column.sent"), value: (row) => row.number?.sent_count ?? 0, numeric: true },
        { header: t("export.failed"), value: (row) => row.number?.failed_count ?? 0, numeric: true },
        { header: t("export.tracked"), value: (row) => row.number?.tracked_count ?? 0, numeric: true },
        { header: t("export.arrived"), value: (row) => row.number?.delivered_count ?? 0, numeric: true },
      ],
    }).catch(() => toast.error(tPanel("accounts.exportFailed")));
  return (
    <button type="button" className="pf-btn" disabled={rows.length === 0} onClick={() => void save()} data-testid="numbers-export">
      <Download size={17} aria-hidden />
      {tPanel("accounts.export")}
    </button>
  );
};

const KINDS = ["TYPE1_BILLING", "TYPE2_LESSON", "GROUP_ALERT", "GROUP_ABSENCE", "SUBSTITUTE_WEEKLY", "LMS", "API", "MANUAL"] as const;
const STATUSES = ["SENT", "FAILED", "SKIPPED", "QUEUED"] as const;
const STATUS_TONE: Record<WhatsAppActivityRow["status"], Tone> = { SENT: "green", FAILED: "red", SKIPPED: "gray", QUEUED: "orange" };
const LAST = 100;

/** «آخر الرسائل»: the last hundred over every number, whatever each was for. */
export function Messages() {
  const t = useTranslations("platform.products.messages");
  const tPanel = useTranslations("platform");
  const locale = useLocale();
  const { now } = usePlatformData();
  const [rows, setRows] = useState<WhatsAppActivityRow[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [status, setStatus] = useState("");

  const read = useCallback(async () => {
    try {
      setRows((await getWhatsappActivity(LAST)).activity);
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, []);
  useEffect(() => {
    void read();
  }, [read, now]);

  const columns: PfColumn<WhatsAppActivityRow>[] = [
    { key: "client", label: t("client"), cell: (row) => row.academy_name },
    {
      key: "kind",
      label: t("kind"),
      cell: (row) => {
        const kind = KINDS.find((key) => key === row.automation_type);
        return (
          <>
            {kind === undefined ? row.automation_type : t(`kinds.${kind}`)}
            <small>{t(row.transport === "DEEPLINK" ? "byLink" : "byNumber")}</small>
          </>
        );
      },
    },
    { key: "to", label: t("to"), cell: (row) => <bdi dir="ltr">{row.recipient_phone ?? "—"}</bdi> },
    {
      key: "status",
      label: t("status"),
      cell: (row) => (
        <>
          <PfTag tone={STATUS_TONE[row.status]}>{t(`statuses.${row.status}`)}</PfTag>
          {row.error !== null && (
            <small>
              <bdi dir="ltr">{row.error}</bdi>
            </small>
          )}
        </>
      ),
    },
    { key: "at", label: t("at"), cell: (row) => momentText(row.created_at, locale) },
  ];

  return (
    <PfPanel title={t("title")} data-testid="whatsapp-messages">
      <div className="pf-tools">
        <PfSelect aria-label={t("status")} value={status} onChange={(e) => setStatus(e.target.value)} data-testid="messages-status">
          <option value="">{t("all")}</option>
          {STATUSES.map((key) => (
            <option key={key} value={key}>
              {t(`statuses.${key}`)}
            </option>
          ))}
        </PfSelect>
        <button type="button" className="pf-btn" onClick={() => void read()}>
          <RefreshCw size={16} aria-hidden />
          {tPanel("reload")}
        </button>
      </div>
      <PfTable
        columns={columns}
        rows={(rows ?? []).filter((row) => status === "" || row.status === status)}
        rowKey={(row) => row.id}
        href={(row) => clientTabHref(row.academy_id, "services")}
        resetKey={status}
        empty={<PfEmpty title={rows !== null ? t("none") : failed ? t("failed") : tPanel("loading")} />}
        data-testid="messages-table"
      />
    </PfPanel>
  );
}

const STATES: readonly LinkState[] = ["connected", "pairing", "down", "out", "none"];

/** «دليل الربط»: what each state means, how a number is linked, and what a client's own system calls. */
export function LinkGuide() {
  const t = useTranslations("platform.products.guide");
  const tLink = useTranslations("platform.products.link");
  return (
    <div className="pf-two" data-testid="whatsapp-guide">
      <PfPanel title={t("states")}>
        <div className="pf-pad">
          {STATES.map((state) => (
            <PfDetail key={state} label={<PfTag tone={LINK_TONE[state]}>{tLink(state)}</PfTag>}>
              {t(`state.${state}`)}
            </PfDetail>
          ))}
        </div>
      </PfPanel>
      <div className="pf-pile">
        <PfPanel title={t("steps")}>
          <div className="pf-pad">
            <ol className="pf-explain pf-numbered">
              {([1, 2, 3, 4] as const).map((step) => (
                <li key={step}>{t(`step${step}`)}</li>
              ))}
            </ol>
          </div>
        </PfPanel>
        <PfPanel title={t("api")}>
          <div className="pf-pad">
            <p className="pf-explain">{t("apiIntro")}</p>
            <pre className="pf-explain" dir="ltr">
              {["Authorization: Bearer wa_…", "POST /api/wa/v1/messages { to, text }", "POST /api/wa/v1/messages { to, image_url, caption }", "GET  /api/wa/v1/contacts/{phone}", "GET  /api/wa/v1/status"].join("\n")}
            </pre>
          </div>
        </PfPanel>
      </div>
    </div>
  );
}
