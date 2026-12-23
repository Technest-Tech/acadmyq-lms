"use client";

import { Search } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { clientTabHref } from "@/components/clients/client-summary";
import { accountHref } from "@/components/finance/account-format";
import { listFinancePayments } from "@/lib/api";
import { listSalesLeads } from "@/lib/sales-api";
import { getSupportInbox } from "@/lib/support-api";
import { apart, moneyText } from "./format";
import type { VisibleSection } from "./nav";
import { PfDialog, PfTag } from "./parts";
import { usePlatformData } from "./platform-data";
import { belongsTo, homeScope, LEAD_SCOPE, moneyScope, type Scope } from "./scope";
import type { ClientDirectoryEntry, FinanceLedgerRow, SalesLead, SupportRequestRow } from "./types";

interface Result {
  key: string;
  kind: "client" | "ticket" | "lead" | "payment" | "section";
  title: string;
  sub: string;
  href: string;
}

/** The books' and the desk's own records, asked of the server for the words typed. */
interface Remote {
  query: string;
  tickets: SupportRequestRow[];
  leads: SalesLead[];
  payments: FinanceLedgerRow[];
  failed: boolean;
}

const NOTHING: Remote = { query: "", tickets: [], leads: [], payments: [], failed: false };
const MAX_RESULTS = 10;

const has = (words: Array<string | null | undefined>, q: string) => words.some((w) => w?.toLowerCase().includes(q));

/** ⌘K: a client, a payment, a request, a lead or a section, in the scope being looked at. */
export function Finder({ sections, onClose }: { sections: readonly VisibleSection[]; onClose: () => void }) {
  const t = useTranslations("platform");
  const locale = useLocale();
  const router = useRouter();
  const { sources, scope: chosen, scoped } = usePlatformData();
  const scope: Scope = scoped ? chosen : "all";
  const [text, setText] = useState("");
  const [remote, setRemote] = useState<Remote>(NOTHING);
  const [on, setOn] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  const q = text.trim().replace(/^#/, "").toLowerCase();

  useEffect(() => {
    if (q.length < 2) {
      setRemote(NOTHING);
      return;
    }
    let alive = true;
    const wait = setTimeout(() => {
      void Promise.allSettled([
        getSupportInbox({ status: "ALL", search: q }),
        listSalesLeads({ search: q, pageSize: 10 }),
        listFinancePayments({ search: q, pageSize: 10 }),
      ]).then(([tickets, leads, payments]) => {
        if (!alive) return;
        setRemote({
          query: q,
          tickets: tickets.status === "fulfilled" ? tickets.value.rows : [],
          leads: leads.status === "fulfilled" ? leads.value.rows : [],
          payments: payments.status === "fulfilled" ? payments.value.rows : [],
          failed: [tickets, leads, payments].some((r) => r.status === "rejected"),
        });
      });
    }, 250);
    return () => {
      alive = false;
      clearTimeout(wait);
    };
  }, [q]);

  const results = useMemo<Result[]>(() => {
    const byId = new Map(sources.clients.map((c) => [c.id, c]));
    const byAccount = new Map(sources.clients.flatMap((c) => (c.account ? [[c.account.id, c] as const] : [])));
    const mine = (client: ClientDirectoryEntry | undefined) =>
      scope === "all" || (client !== undefined && homeScope(client) === scope);

    return [
      ...sources.clients
        .filter((c) => belongsTo(c, scope) && has([c.name, c.owner_name, c.owner_email, c.owner_phone, c.subdomain], q))
        .map((c) => ({
          key: `client:${c.id}`,
          kind: "client" as const,
          title: c.name,
          sub: [c.owner_name && apart(c.owner_name), c.owner_phone ?? c.owner_email].filter(Boolean).join(" · "),
          href: clientTabHref(c.id, "overview"),
        })),
      ...remote.tickets
        .filter((r) => mine(r.academy ? byId.get(r.academy.id) : undefined))
        .map((r) => ({
          key: `ticket:${r.id}`,
          kind: "ticket" as const,
          title: r.title,
          sub: [`#${r.number}`, r.academy?.name].filter(Boolean).join(" · "),
          href: `/admin/support?r=${r.id}`,
        })),
      ...remote.leads
        .filter((l) => scope === "all" || LEAD_SCOPE[l.kind] === scope)
        .map((l) => ({
          key: `lead:${l.id}`,
          kind: "lead" as const,
          title: l.academy_name ?? l.name,
          sub: [l.academy_name ? apart(l.name) : null, l.phone ?? l.handle].filter(Boolean).join(" · "),
          href: `/admin/sales?lead=${l.id}`,
        })),
      ...remote.payments
        .filter((p) => scope === "all" || moneyScope(p, byAccount.get(p.client_id)) === scope)
        .map((p) => ({
          key: `payment:${p.id}`,
          kind: "payment" as const,
          title: t("finder.payment", { amount: moneyText([{ currency: p.currency, minor: p.amount_minor }], locale) }),
          sub: [p.client_name && apart(p.client_name), p.reference].filter(Boolean).join(" · "),
          href: accountHref({ id: p.client_id, academy_id: byAccount.get(p.client_id)?.id }),
        })),
      ...sections
        .map((s) => ({ key: `section:${s.key}`, kind: "section" as const, title: t(`section.${s.key}`), sub: "", href: s.href }))
        .filter((s) => has([s.title], q)),
    ].slice(0, MAX_RESULTS);
  }, [sources.clients, remote, scope, q, sections, t, locale]);

  useEffect(() => setOn(0), [q]);
  const active = Math.min(on, Math.max(0, results.length - 1));

  const onKeyDown = (e: KeyboardEvent) => {
    const step = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
    if (step !== 0 && results.length > 0) {
      e.preventDefault();
      const next = (active + step + results.length) % results.length;
      setOn(next);
      list.current?.querySelectorAll("a")[next]?.scrollIntoView({ block: "nearest" });
    } else if (e.key === "Enter" && !e.nativeEvent.isComposing) {
      const pick = results[active];
      if (pick === undefined) return;
      e.preventDefault();
      onClose();
      router.push(pick.href);
    }
  };

  const searching = q.length >= 2 && remote.query !== q;

  return (
    <PfDialog title={t("finder.title")} onClose={onClose} drawer data-testid="platform-finder">
      <div className="pf-fields">
        <label className="pf-query">
          <Search size={17} aria-hidden />
          <input
            type="search"
            autoFocus
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={onKeyDown}
            placeholder={t("finder.placeholder")}
            aria-label={t("finder.placeholder")}
          />
        </label>
        <div className="pf-results" ref={list} aria-live="polite">
          {results.map((r, i) => (
            <Link key={r.key} href={r.href} data-on={i === active} data-result={r.kind} onClick={onClose} onMouseEnter={() => setOn(i)}>
              <span>
                {r.title}
                {r.sub !== "" && <small>{r.sub}</small>}
              </span>
              <PfTag>{t(`finder.kind.${r.kind}`)}</PfTag>
            </Link>
          ))}
          {results.length === 0 && <div className="pf-empty">{t(searching ? "finder.searching" : "finder.none")}</div>}
        </div>
        {remote.failed && !searching && <p className="pf-warn">{t("finder.failed")}</p>}
      </div>
    </PfDialog>
  );
}
