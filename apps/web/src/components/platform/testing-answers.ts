import { vi } from "vitest";
import * as api from "@/lib/api";
import { setLatinDigits } from "@/lib/numerals";
import { getCompany } from "@/lib/company-api";
import { listSalesLeads } from "@/lib/sales-api";
import { getSupportInbox } from "@/lib/support-api";
import { attention, book, company, coursePlatform, detail, dues, health, NOW, withDialogs } from "./testing";

/**
 * What the server answers in the panel's tests before a test says otherwise: a quiet day, and one client in good
 * standing. For a test that has put `offline` in place of the three API modules. Test-only.
 */
export function quietDay() {
  withDialogs();
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  vi.clearAllMocks();
  // AuthProvider does this for the panel in the app.
  setLatinDigits(true);
  localStorage.clear();
  sessionStorage.clear();
  const none = { rows: [], total: 0, page: 1, pageSize: 100 } as never;
  vi.mocked(api.listClients).mockResolvedValue({ clients: [] } as never);
  vi.mocked(api.listDeletedClients).mockResolvedValue({ clients: [] } as never);
  vi.mocked(api.getClientAttention).mockResolvedValue(attention() as never);
  vi.mocked(api.getSystemHealth).mockResolvedValue(health() as never);
  vi.mocked(api.getDues).mockResolvedValue(dues());
  vi.mocked(api.listDemoBookings).mockResolvedValue({ bookings: [] } as never);
  vi.mocked(api.listDemoRequests).mockResolvedValue(none);
  vi.mocked(api.listDemoSlots).mockResolvedValue({ slots: [] });
  vi.mocked(api.getLmsUsage).mockResolvedValue({ academies: [] } as never);
  vi.mocked(api.listFinancePayments).mockResolvedValue(none);
  vi.mocked(api.listFinanceClients).mockResolvedValue(none);
  vi.mocked(api.listFinanceDeals).mockResolvedValue(none);
  vi.mocked(listSalesLeads).mockResolvedValue(none);
  vi.mocked(getSupportInbox).mockResolvedValue(none);
  vi.mocked(getCompany).mockResolvedValue(company());
  vi.mocked(api.getPlatformSettings).mockResolvedValue({ settings: {} } as never);
  vi.mocked(api.getClient).mockResolvedValue(detail());
  vi.mocked(api.getClientAccount).mockResolvedValue(book());
  vi.mocked(api.getLmsAcademy).mockResolvedValue(coursePlatform());
  vi.mocked(api.getAutomationOverview).mockResolvedValue({ academies: [] });
  vi.mocked(api.getClientActivity).mockResolvedValue({ rows: [] });
  vi.mocked(api.getClientDomains).mockResolvedValue({ enabled: true, instructions: { origin_ip: "", cname_target: null }, subdomain: "bright", domains: [] });
  vi.mocked(api.getClientXpay).mockResolvedValue({ xpay: { is_active: false, configured: false, mode: "test" } } as never);
}
