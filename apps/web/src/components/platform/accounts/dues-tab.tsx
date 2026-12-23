"use client";

import { MessageCircle } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useMemo, useState } from "react";
import { accountHref, payUrlFor, waLink } from "@/components/finance/account-format";
import { ClientPaymentModal, type PayerFacts } from "@/components/finance/client-payment-modal";
import { formatNumber } from "@/lib/money";
import { moneyText } from "../format";
import { PfPanel, PfSelect, PfTag } from "../parts";
import { PfPerson } from "../person";
import { usePlatformData } from "../platform-data";
import { ProofReview } from "../proof-review";
import { homeScope } from "../scope";
import { PfTable, type PfColumn } from "../table";
import { payerOf } from "../work";
import { MoneyEmpty, MoneyTools, type MoneyTabProps } from "./accounts-screen";
import { DUE_TIMES, dueMoney, dueRows, type DueRow } from "./books";
import { useReminder } from "./reminder";

/** «المستحقات»: who owes what, the longest late first, with what is done about it on the row. */
export function DuesTab({ search, product, state, page, set, go, reload }: MoneyTabProps) {
  const t = useTranslations("platform.accounts");
  const tClients = useTranslations("platform.clients");
  const tService = useTranslations("finance.service");
  const locale = useLocale();
  const { sources, failed, scope } = usePlatformData();
  const reminder = useReminder();
  const [reviewing, setReviewing] = useState<DueRow | null>(null);
  const [paying, setPaying] = useState<PayerFacts | null>(null);
  const { dues, clients } = sources;
  const time = DUE_TIMES.find((key) => key === state) ?? null;
  const rows = useMemo(() => dueRows(dues, clients, { scope, product, time, search }), [dues, clients, scope, product, time, search]);
  const n = (value: number) => formatNumber(value, locale);
  const money = (lines: Parameters<typeof moneyText>[0]) => moneyText(lines.length === 0 ? [{ currency: "EGP", minor: 0 }] : lines, locale);
  const unagreed = useMemo(() => {
    const home = new Map(clients.map((client) => [client.id, homeScope(client)]));
    return (dues?.unagreed ?? []).filter((row) => scope === "all" || home.get(row.academy_id) === scope).length;
  }, [dues, clients, scope]);

  const columns: PfColumn<DueRow>[] = [
    {
      key: "client",
      label: tClients("column.client"),
      cell: (row) => (
        <PfPerson
          name={row.name}
          home={row.client === undefined ? null : homeScope(row.client)}
          subdomain={row.client?.subdomain ?? null}
          owner={row.client?.owner_name ?? (row.academyId === null ? t("external") : null)}
          href={accountHref({ id: row.id, academy_id: row.academyId })}
        />
      ),
    },
    { key: "service", label: t("column.service"), cell: (row) => [...new Set(row.dues.map((due) => tService(due.service)))].join(" + ") },
    {
      key: "owed",
      label: tClients("column.owed"),
      cell: (row) => {
        const shown = money(dueMoney(row.dues));
        const whole = money(dueMoney(row.all));
        // The payment and the review are of the whole account, so the row says when it shows only a part of it.
        return (
          <>
            {shown}
            {whole !== shown && <small>{t("ofAccount", { amount: whole })}</small>}
          </>
        );
      },
    },
    {
      key: "status",
      label: t("column.status"),
      cell: (row) =>
        row.proof !== null ? (
          <PfTag tone="orange">{t("reviewing")}</PfTag>
        ) : row.daysLate > 0 ? (
          <PfTag tone="red">{t("late", { count: row.daysLate, n: n(row.daysLate) })}</PfTag>
        ) : (
          <PfTag tone={row.daysLate === 0 ? "orange" : "gray"}>{t("comes", { count: -row.daysLate, n: n(-row.daysLate) })}</PfTag>
        ),
    },
    {
      key: "action",
      label: tClients("column.action"),
      cell: (row) => (
        <span className="pf-acts">
          <button
            type="button"
            className="pf-btn"
            onClick={() => (row.proof !== null ? setReviewing(row) : setPaying(payerOf(row.all)))}
            data-testid={`collect-${row.id}`}
          >
            {t(row.proof !== null ? "review" : "collect")}
          </button>
          {row.phone && row.proof === null && (
            <a
              href={waLink(row.phone, reminder(row.name, row.dues, payUrlFor(row.payToken)))}
              target="_blank"
              rel="noopener noreferrer"
              className="pf-btn pf-square"
              aria-label={t("remind", { name: row.name })}
              title={t("remindShort")}
              data-testid={`remind-${row.id}`}
            >
              <MessageCircle size={16} aria-hidden />
            </a>
          )}
        </span>
      ),
    },
  ];

  const late = rows.flatMap((row) => row.dues.filter((due) => due.days_late > 0));
  const coming = rows.flatMap((row) => row.dues.filter((due) => due.days_late <= 0));

  return (
    <>
      {dues !== null && !dues.reminders.ready && (
        <div className="pf-note" data-testid="reminders-off">
          <span>{t("remindersOff")}</span>
          <button type="button" onClick={() => go("settings")}>
            {t("tab.settings")}
          </button>
        </div>
      )}
      {unagreed > 0 && (
        <div className="pf-note" data-testid="dues-unagreed">
          <span>{t("unagreedNote", { count: unagreed, n: n(unagreed) })}</span>
          <button type="button" onClick={() => go("contracts", "unagreed")}>
            {t("showThem")}
          </button>
        </div>
      )}
      <PfPanel data-testid="dues">
        <MoneyTools search={search} product={product} set={set}>
          <PfSelect aria-label={t("time.all")} value={time ?? ""} onChange={(e) => set({ state: e.target.value })} data-testid="dues-time">
            <option value="">{t("time.all")}</option>
            {DUE_TIMES.map((key) => (
              <option key={key} value={key}>
                {t(`time.${key}`)}
              </option>
            ))}
          </PfSelect>
        </MoneyTools>
        <PfTable
          data-testid="dues-table"
          columns={columns}
          rows={rows}
          rowKey={(row) => row.id}
          href={(row) => accountHref({ id: row.id, academy_id: row.academyId })}
          resetKey={`${scope}|${product}|${time}|${search}`}
          page={page}
          onPage={(next) => set({ page: next === 0 ? "" : String(next) })}
          empty={<MoneyEmpty known={dues !== null} failed={failed.includes("dues")} none={t("noDues")} retry={reload} />}
        />
        {rows.length > 0 && (
          <div className="pf-pad" data-testid="dues-total">
            {[...(time === null || time === "late" ? [t("totalLate", { amount: money(dueMoney(late)) })] : []), ...(time !== "late" ? [t("totalComing", { amount: money(dueMoney(coming)) })] : [])].join(" · ")}
          </div>
        )}
      </PfPanel>
      {reviewing?.proof && (
        <ProofReview
          proof={reviewing.proof}
          dues={reviewing.all}
          onClose={() => setReviewing(null)}
          onDone={() => {
            setReviewing(null);
            reload();
          }}
        />
      )}
      <ClientPaymentModal
        open={paying !== null}
        account={paying}
        onClose={() => setPaying(null)}
        onSaved={() => {
          setPaying(null);
          reload();
        }}
      />
    </>
  );
}
