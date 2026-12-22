import { render, screen, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { describe, expect, it, vi } from "vitest";
import { AuthContext } from "@/components/auth-provider";
import { ThemeProvider } from "@/components/theme-provider";
import type { LmsDashboard } from "@/lib/api";
import { authValue, makeSession } from "@/test/auth";
import enMessages from "../../../messages/en.json";
import { StudioPlanScreen } from "./plan-screen";
import { StudioDataContext } from "./studio-data";
import { dashboardFixture, STUDIO_CAPABILITIES, TRAINER_PERMISSIONS } from "./testing";

// "Plan and usage": the old dashboard's plan card on a page of its own. Only this account's own
// record; a price only when the server sent this client's agreed one.

vi.mock("next/link", () => ({
  default: ({ children, href, ...rest }: { children: React.ReactNode; href: string }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

const P = enMessages.studio.plan;

function renderPlan(dashboard: LmsDashboard | null, { settled = true, permissions = TRAINER_PERMISSIONS } = {}) {
  const session = makeSession("ACADEMY_OWNER", { permissions, capabilities: STUDIO_CAPABILITIES });
  return render(
    <ThemeProvider>
      <NextIntlClientProvider locale="en" messages={enMessages}>
        <AuthContext.Provider value={authValue(session)}>
          <StudioDataContext.Provider
            value={{ dashboard, dashboardSettled: settled, pendingReceipts: 0, newBookings: 0, papersWaiting: 0, seesOrders: true, seesBookings: true, refresh: () => {} }}
          >
            <StudioPlanScreen />
          </StudioDataContext.Provider>
        </AuthContext.Provider>
      </NextIntlClientProvider>
    </ThemeProvider>,
  );
}

describe("the studio's plan page", () => {
  it("says where the plan stands and what is used against each limit", () => {
    renderPlan(dashboardFixture());

    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(P.title);
    expect(screen.getByTestId("plan-standing")).toHaveTextContent("Paid until");
    expect(screen.getByTestId("plan-usage-courses")).toHaveTextContent("1 of 5");
    expect(within(screen.getByTestId("plan-usage-courses")).getByRole("progressbar")).toHaveAttribute("aria-valuenow", "20");
    expect(screen.getByTestId("plan-usage-storage")).toHaveTextContent("2 GB of 10 GB");
  });

  it("calls a limit nobody set what it is, and draws no bar for it", () => {
    renderPlan(dashboardFixture());

    const learners = screen.getByTestId("plan-usage-learners");
    expect(learners).toHaveTextContent("no limit set");
    expect(within(learners).queryByRole("progressbar")).toBeNull();
  });

  it("shows no price unless the server sent this client's own, and then the way to pay", () => {
    const without = renderPlan(dashboardFixture());
    expect(screen.queryByTestId("plan-price")).toBeNull();
    expect(screen.queryByTestId("plan-pay")).toBeNull();
    expect(screen.getByTestId("plan-contact")).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent("EGP");
    without.unmount();

    const base = dashboardFixture();
    renderPlan(
      dashboardFixture({
        plan: { ...base.plan!, price: { amount_minor: 69_900, currency: "EGP", interval: "MONTHLY" }, pay_url: "https://pay.example/x" },
      }),
    );
    expect(screen.getByTestId("plan-price")).toHaveTextContent("EGP 699");
    expect(screen.getByTestId("plan-pay")).toHaveAttribute("href", "https://pay.example/x");
  });

  it("says so when no plan is recorded, and still shows the storage used", () => {
    renderPlan(dashboardFixture({ plan: null }));

    expect(screen.getByTestId("plan-none")).toHaveTextContent(P.none);
    expect(screen.queryByTestId("plan-usage-courses")).toBeNull();
    expect(screen.getByTestId("plan-usage-storage")).toBeInTheDocument();
  });

  it("waits, then says the read failed, rather than showing an empty plan", () => {
    const waiting = renderPlan(null, { settled: false });
    expect(screen.getByTestId("studio-plan-loading")).toBeInTheDocument();
    waiting.unmount();

    renderPlan(null);
    expect(screen.getByText(P.failed)).toBeInTheDocument();
  });

  it("is closed to a login that may not see the courses", () => {
    renderPlan(dashboardFixture(), { permissions: ["learner.read"] });

    expect(screen.getByText(P.noAccess)).toBeInTheDocument();
    expect(screen.queryByTestId("plan-card")).toBeNull();
  });
});
