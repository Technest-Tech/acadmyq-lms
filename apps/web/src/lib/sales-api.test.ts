import { beforeEach, describe, expect, it, vi } from "vitest";

// The screen's tests mock this module, so nothing there would notice a wrong path. These pin the
// real URLs: `apiFetch` prepends only the API ORIGIN, so every path must carry `/api` itself.

vi.mock("@/lib/api", async (importActual) => ({
  ...(await importActual<typeof import("@/lib/api")>()),
  apiFetch: vi.fn().mockResolvedValue({}),
}));

import { apiFetch } from "@/lib/api";
import * as sales from "./sales-api";

const calls = () =>
  vi.mocked(apiFetch).mock.calls.map(([path, init]) => `${init?.method ?? "GET"} ${path as string}`);

describe("sales-api paths", () => {
  beforeEach(() => vi.mocked(apiFetch).mockClear());

  it("sends every call under /api/admin/sales/leads", async () => {
    await sales.listSalesLeads({ search: "noor", filter: { stage: "TRIAL", due: "1" }, sort: "-created_at" });
    await sales.createSalesLead({ name: "Omar" });
    await sales.getSalesLead("l1");
    await sales.updateSalesLead("l1", { stage: "QUOTED" });
    await sales.deleteSalesLead("l1");
    await sales.addSalesLeadEvent("l1", { kind: "CONTACT", body: "called" });
    await sales.openSalesTrial("l1", { kind: "quran", academy_name: "Noor" });
    await sales.deleteSalesTrial("l1");

    expect(calls()).toEqual([
      "GET /api/admin/sales/leads?search=noor&sort=-created_at&filter%5Bstage%5D=TRIAL&filter%5Bdue%5D=1",
      "POST /api/admin/sales/leads",
      "GET /api/admin/sales/leads/l1",
      "PATCH /api/admin/sales/leads/l1",
      "DELETE /api/admin/sales/leads/l1",
      "POST /api/admin/sales/leads/l1/events",
      "POST /api/admin/sales/leads/l1/trial",
      "DELETE /api/admin/sales/leads/l1/trial",
    ]);
    for (const [path] of vi.mocked(apiFetch).mock.calls) {
      expect((path as string).startsWith("/api/")).toBe(true);
    }
  });

  it("sends the bodies the API reads", async () => {
    await sales.openSalesTrial("l1", { kind: "centre", academy_name: "مركز النور" });
    await sales.addSalesLeadEvent("l1", { kind: "NOTE", body: "asked for the price" });

    const bodies = vi.mocked(apiFetch).mock.calls.map(([, init]) => JSON.parse(init?.body as string));
    expect(bodies).toEqual([
      { kind: "centre", academy_name: "مركز النور" },
      { kind: "NOTE", body: "asked for the price" },
    ]);
  });
});
