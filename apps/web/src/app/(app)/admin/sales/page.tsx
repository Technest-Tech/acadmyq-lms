import { SalesScreen } from "./screen";

/**
 * Super Admin → Sales: the platform's own prospects, from the first message to a paying client,
 * and the trial account each one is handed. Platform scoped (`platform.manage`); the `sales_leads`
 * RLS policies re-assert SUPER_ADMIN on the database side. `?lead=<id>` opens on that lead: the
 * panel's work list and its search link here.
 */
export default async function AdminSalesPage({ searchParams }: { searchParams: Promise<{ lead?: string | string[] }> }) {
  const { lead } = await searchParams;

  return <SalesScreen openLead={typeof lead === "string" ? lead : null} />;
}
