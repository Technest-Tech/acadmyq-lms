"use client";

import { useLocale, useTranslations } from "next-intl";
import { useMemo, useState } from "react";
import { accountHref } from "@/components/finance/account-format";
import { longDay, moneyText } from "../format";
import { PfPanel, PfTag } from "../parts";
import { PfPerson } from "../person";
import { usePlatformData } from "../platform-data";
import { ProofReview } from "../proof-review";
import { homeScope } from "../scope";
import { PfTable, type PfColumn } from "../table";
import { MoneyEmpty, MoneyTools, type MoneyTabProps } from "./accounts-screen";
import { dueMoney, proofRows, type ProofRow } from "./books";

/** «إثباتات الدفع»: transfers the clients say they made, waiting for a yes or a no. */
export function ProofsTab({ search, product, page, set, reload }: MoneyTabProps) {
  const t = useTranslations("platform.accounts");
  const tClients = useTranslations("platform.clients");
  const tMethod = useTranslations("finance.method");
  const tService = useTranslations("finance.service");
  const locale = useLocale();
  const { sources, failed, scope } = usePlatformData();
  const [open, setOpen] = useState<ProofRow | null>(null);
  const { dues, clients } = sources;
  const rows = useMemo(() => proofRows(dues, clients, { scope, product, search }), [dues, clients, scope, product, search]);

  const columns: PfColumn<ProofRow>[] = [
    {
      key: "client",
      label: tClients("column.client"),
      cell: (row) => (
        <PfPerson
          name={row.name}
          home={row.client === undefined ? null : homeScope(row.client)}
          subdomain={row.client?.subdomain ?? null}
          owner={row.client?.owner_name ?? (row.proof.academy_id === null ? t("external") : null)}
          href={accountHref({ id: row.proof.client_id, academy_id: row.proof.academy_id })}
        />
      ),
    },
    { key: "service", label: t("column.service"), cell: (row) => [...new Set(row.dues.map((due) => tService(due.service)))].join(" + ") || "—" },
    // The same total the review is decided against, and beside it what the client says it sent.
    {
      key: "owed",
      label: tClients("column.owed"),
      cell: ({ proof, dues }) => (
        <>
          {dues.length === 0 ? "—" : moneyText(dueMoney(dues), locale)}
          {proof.amount_minor !== null && <small>{t("sent", { amount: moneyText([{ currency: proof.currency, minor: proof.amount_minor }], locale), method: tMethod(proof.method) })}</small>}
        </>
      ),
    },
    {
      key: "status",
      label: t("column.status"),
      cell: ({ proof }) => (
        <>
          <PfTag tone="orange">{t("reviewing")}</PfTag>
          <small>{longDay(proof.created_at, locale)}</small>
        </>
      ),
    },
    {
      key: "action",
      label: tClients("column.action"),
      cell: (row) => (
        <button type="button" className="pf-btn" onClick={() => setOpen(row)} data-testid={`review-${row.id}`}>
          {t("review")}
        </button>
      ),
    },
  ];

  return (
    <PfPanel data-testid="proofs">
      <MoneyTools search={search} product={product} set={set} />
      <PfTable
        data-testid="proofs-table"
        columns={columns}
        rows={rows}
        rowKey={(row) => row.id}
        href={(row) => accountHref({ id: row.proof.client_id, academy_id: row.proof.academy_id })}
        resetKey={`${scope}|${product}|${search}`}
        page={page}
        onPage={(next) => set({ page: next === 0 ? "" : String(next) })}
        empty={<MoneyEmpty known={dues !== null} failed={failed.includes("dues")} none={t("noProofs")} retry={reload} />}
      />
      {open !== null && (
        <ProofReview
          proof={open.proof}
          dues={open.dues}
          onClose={() => setOpen(null)}
          onDone={() => {
            setOpen(null);
            reload();
          }}
        />
      )}
    </PfPanel>
  );
}
