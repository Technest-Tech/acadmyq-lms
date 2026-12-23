"use client";

import { ArrowLeft, FileSpreadsheet, History } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useCallback, useEffect, useRef, useState } from "react";
import { useToast } from "@/components/ui/toast";
import { getAudit, type AuditEntry, type AuditResult } from "@/lib/api";
import { exportRowsToExcel } from "@/lib/export-excel";
import { roleLabel } from "@/lib/roles";
import { formatRelativeTime } from "@/lib/time";
import { momentText } from "../format";
import { PfBadge, PfDetail, PfDialog, PfEmpty, PfPanel, PfSelect } from "../parts";
import { everyPage, usePlatformData } from "../platform-data";
import { PfPaging } from "../table";
import { changesOf, LOG_ACTIONS, LOG_KINDS, subjectOf, verbOf } from "./rules";

const PAGE = 15;
/** The server gives a hundred at a time: a file holds the last three thousand of what was asked for. */
const EXPORT = { size: 100, pages: 30 };

export interface LogAddress {
  kind: string;
  action: string;
  from: string;
  to: string;
  page: string;
}

/** What an action says in the reader's words: its own, or what was done and to what. */
export function useLogWords() {
  const tKnown = useTranslations("platform.activity");
  const t = useTranslations("platform.operations.log");
  return (action: string): string => {
    // A dot in a message's key means nesting, so `client.trashed` is worded under `client_trashed`.
    const key = action.replaceAll(".", "_");
    if (t.has(`action.${key}`)) return t(`action.${key}`);
    if (tKnown.has(key)) return tKnown(key);
    const subject = subjectOf(action);
    return t("did", { verb: t(`verb.${verbOf(action)}`), subject: t.has(`subject.${subject}`) ? t(`subject.${subject}`) : t("subject.other") });
  };
}

/** «سجل العمليات»: who did what, where and when, over the whole platform. Nothing in it can be changed. */
export function LogTab({ address, onAddress }: { address: LogAddress; onAddress: (patch: Partial<LogAddress>) => void }) {
  const t = useTranslations("platform.operations.log");
  const tPanel = useTranslations("platform");
  const tRole = useTranslations("audit.roles");
  const locale = useLocale();
  const toast = useToast();
  const words = useLogWords();
  const { now } = usePlatformData();
  const [result, setResult] = useState<AuditResult | null>(null);
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState<AuditEntry | null>(null);
  const [exporting, setExporting] = useState(false);
  const page = Math.max(1, Number.parseInt(address.page, 10) || 1);
  const { kind, action, from, to } = address;

  const turn = useRef(0);
  const read = useCallback(async () => {
    const mine = ++turn.current;
    try {
      const answer = await getAudit({ entity: kind, action, from, to, page, pageSize: PAGE });
      if (mine !== turn.current) return;
      setResult(answer);
      setFailed(false);
    } catch {
      if (mine === turn.current) setFailed(true);
    }
  }, [kind, action, from, to, page]);
  useEffect(() => {
    void read();
  }, [read, now]);

  const who = (entry: AuditEntry) => entry.actor_name ?? t("system");
  const save = async () => {
    setExporting(true);
    try {
      const rows = await everyPage((one) => getAudit({ entity: kind, action, from, to, page: one, pageSize: EXPORT.size }), EXPORT.pages);
      await exportRowsToExcel({
        fileName: t("file"),
        columns: [
          { header: t("column.at"), value: (entry) => momentText(entry.created_at, locale) },
          { header: t("column.what"), value: (entry) => words(entry.action) },
          { header: t("column.who"), value: who },
          { header: t("column.where"), value: (entry) => entry.academy_name ?? "" },
          { header: t("column.code"), value: (entry) => entry.action },
        ],
        rows,
      });
    } catch {
      toast.error(tPanel("accounts.exportFailed"));
    } finally {
      setExporting(false);
    }
  };

  return (
    <PfPanel
      title={t("title")}
      data-testid="log"
      action={
        <button type="button" className="pf-btn" disabled={exporting || result === null || result.total === 0} onClick={() => void save()} data-testid="log-export">
          <FileSpreadsheet size={17} aria-hidden />
          {tPanel("accounts.export")}
        </button>
      }
    >
      <div className="pf-tools">
        <PfSelect aria-label={t("kind")} value={kind} onChange={(e) => onAddress({ kind: e.target.value, page: "" })} data-testid="log-kind">
          <option value="">{t("allKinds")}</option>
          {LOG_KINDS.map((one) => (
            <option key={one} value={one}>
              {t(`kinds.${one}`)}
            </option>
          ))}
        </PfSelect>
        <PfSelect aria-label={t("column.what")} value={action} onChange={(e) => onAddress({ action: e.target.value, page: "" })} data-testid="log-action">
          <option value="">{t("allActions")}</option>
          {LOG_ACTIONS.map((one) => (
            <option key={one} value={one}>
              {words(one)}
            </option>
          ))}
        </PfSelect>
        <label className="pf-day">
          {t("from")}
          <input type="date" value={from} max={to || undefined} onChange={(e) => onAddress({ from: e.target.value, page: "" })} data-testid="log-from" />
        </label>
        <label className="pf-day">
          {t("to")}
          <input type="date" value={to} min={from || undefined} onChange={(e) => onAddress({ to: e.target.value, page: "" })} data-testid="log-to" />
        </label>
      </div>
      {result === null ? (
        <PfEmpty title={failed ? t("unread") : tPanel("loading")} />
      ) : (
        <>
          {failed && <p className="pf-warn pf-inset">{t("unread")}</p>}
          {result.rows.length === 0 && <PfEmpty title={t("none")} />}
          {result.rows.map((entry) => (
            <button type="button" key={entry.id} className="pf-log" onClick={() => setOpen(entry)} data-testid="log-line" data-action={entry.action}>
              <PfBadge icon={History} tone="gray" size={17} />
              <div>
                <b>{words(entry.action)}</b>
                <small>{[entry.academy_name, who(entry)].filter(Boolean).join(" · ")}</small>
              </div>
              <small title={momentText(entry.created_at, locale)}>{formatRelativeTime(entry.created_at, locale)}</small>
            </button>
          ))}
          <PfPaging page={page - 1} limit={PAGE} total={result.total} onPage={(next) => onAddress({ page: next === 0 ? "" : String(next + 1) })} />
        </>
      )}
      {open !== null && (
        <PfDialog title={words(open.action)} drawer onClose={() => setOpen(null)} data-testid="log-drawer">
          <div className="pf-pad">
            <PfDetail label={t("column.who")} hint={open.actor_role === null ? undefined : roleLabel(tRole, open.actor_role)}>
              {who(open)}
            </PfDetail>
            <PfDetail label={t("column.where")}>{open.academy_name ?? t("platform")}</PfDetail>
            <PfDetail label={t("column.at")}>{momentText(open.created_at, locale)}</PfDetail>
            <PfDetail label={t("column.code")}>
              <span dir="ltr" className="pf-code">
                {open.action}
              </span>
            </PfDetail>
            {open.entity_id !== null && (
              <PfDetail label={t("column.id")}>
                <span dir="ltr" className="pf-code">
                  {open.entity_id}
                </span>
              </PfDetail>
            )}
            <div className="pf-group">{t("changes")}</div>
            <Changes entry={open} />
          </div>
        </PfDialog>
      )}
    </PfPanel>
  );
}

function Changes({ entry }: { entry: AuditEntry }) {
  const t = useTranslations("platform.operations.log");
  const changes = changesOf(entry.before, entry.after);
  if (changes.length === 0) return <p className="pf-explain">{t("noChanges")}</p>;
  return (
    <div data-testid="log-changes">
      {changes.map((change) => (
        <div key={change.field} className="pf-change" data-changed={change.changed || undefined}>
          <code dir="ltr">{change.field}</code>
          <span dir="auto">{change.before}</span>
          <ArrowLeft size={14} className="pf-flip" aria-hidden />
          <span dir="auto">{change.after}</span>
        </div>
      ))}
    </div>
  );
}
