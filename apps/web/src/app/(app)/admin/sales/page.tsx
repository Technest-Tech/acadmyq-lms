import { SalesScreen } from "./screen";

/**
 * Super Admin → Sales: the platform's own prospects, from the first message to a paying client,
 * and the trial account each one is handed. Platform scoped (`platform.manage`); the `sales_leads`
 * RLS policies re-assert SUPER_ADMIN on the database side.
 */
export default function AdminSalesPage() {
  return <SalesScreen />;
}
