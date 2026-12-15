import { render, screen, waitFor } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { beforeEach, describe, expect, it, vi } from "vitest";
import enMessages from "../../../../../messages/en.json";
import type { AutomationOverviewRow } from "@/lib/api";
import { OverviewTab } from "./overview-tab";

const getAutomationOverview = vi.fn();
vi.mock("@/lib/api", async (orig) => ({
  ...(await orig<typeof import("@/lib/api")>()),
  getAutomationOverview: () => getAutomationOverview(),
}));

const row = (id: string, over: Partial<AutomationOverviewRow>): AutomationOverviewRow => ({
  academy_id: id,
  academy_name: `Academy ${id}`,
  academy_status: "ACTIVE",
  type1_billing_enabled: true,
  type2_lessons_enabled: true,
  has_token: true,
  wasender_session_status: "CONNECTED",
  sent_count: 100,
  failed_count: 0,
  skipped_count: 0,
  api_key_count: 0,
  tracked_count: 0,
  delivered_count: 0,
  ...over,
});

function renderTab(rows: AutomationOverviewRow[]) {
  getAutomationOverview.mockResolvedValue({ academies: rows });
  render(
    <NextIntlClientProvider locale="en" messages={enMessages}>
      <OverviewTab />
    </NextIntlClientProvider>,
  );
}

describe("Automation overview — did the messages arrive", () => {
  beforeEach(() => getAutomationOverview.mockReset());

  it("shows the share that arrived, and nothing to judge when there are too few", async () => {
    renderTab([
      row("good", { tracked_count: 50, delivered_count: 48 }),
      row("bad", { tracked_count: 40, delivered_count: 4 }),
      row("new", { tracked_count: 2, delivered_count: 0 }),
    ]);

    await waitFor(() => expect(screen.getByTestId("wa-arrived-good")).toHaveTextContent("96%"));
    expect(screen.getByTestId("wa-arrived-good")).toHaveTextContent("48 / 50");
    expect(screen.getByTestId("wa-arrived-bad")).toHaveTextContent("10%");
    expect(screen.getByTestId("wa-arrived-new")).toHaveTextContent("—");
  });

  it("counts a connected number whose messages do not arrive as needing attention", async () => {
    renderTab([
      row("good", { tracked_count: 50, delivered_count: 48 }),
      row("bad", { tracked_count: 40, delivered_count: 4 }),
    ]);

    await waitFor(() => expect(screen.getByTestId("wa-arrived-bad")).toBeTruthy());
    expect(screen.getByTestId("wa-kpi-attention")).toHaveTextContent("1");
    // The headline is what arrived (52 of 90), not what the gateway accepted (200 of 200).
    expect(screen.getByTestId("wa-kpi-arrived")).toHaveTextContent("58%");
  });
});
