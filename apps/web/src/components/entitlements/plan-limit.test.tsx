import { render, screen, waitFor } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { beforeEach, describe, expect, it, vi } from "vitest";
import ar from "../../../messages/ar.json";
import { PlanLimitReached, PlanUsageBanner, planUsageState } from "./plan-limit";

const getEntitlements = vi.fn();
let caps: string[] = [];

vi.mock("@/lib/api", () => ({ getEntitlements: () => getEntitlements() }));
vi.mock("@/components/auth-provider", () => ({
  useAuth: () => ({ can: (c: string) => caps.includes(c), session: { academyId: "a1" } }),
}));

function show(ui: React.ReactNode) {
  return render(
    <NextIntlClientProvider locale="ar" messages={ar}>
      {ui}
    </NextIntlClientProvider>,
  );
}

function plan(students: number, maxStudents: number | null, teachers = 1, maxTeachers: number | null = null) {
  getEntitlements.mockResolvedValue({
    plan: null,
    capabilities: [],
    addOns: [],
    limits: { maxStudents, maxTeachers },
    usage: { students, teachers },
  });
}

beforeEach(() => {
  window.localStorage.clear();
  getEntitlements.mockReset();
  caps = ["student.create", "teacher.create", "support.manage"];
});

describe("planUsageState", () => {
  it("warns from 90% and is full at the cap; no cap never warns", () => {
    expect(planUsageState(359, 400)).toBe("ok");
    expect(planUsageState(360, 400)).toBe("near");
    expect(planUsageState(400, 400)).toBe("full");
    expect(planUsageState(4, 5)).toBe("ok");
    expect(planUsageState(9999, null)).toBe("ok");
  });
});

describe("PlanUsageBanner", () => {
  it("says nothing while there is room", async () => {
    plan(100, 400);
    show(<PlanUsageBanner />);
    await waitFor(() => expect(getEntitlements).toHaveBeenCalled());
    expect(screen.queryByTestId("plan-usage-banner")).toBeNull();
  });

  it("warns near the cap with the places left and the way to ask for more", async () => {
    plan(397, 400);
    show(<PlanUsageBanner />);
    const box = await screen.findByTestId("plan-limit-students");
    expect(box.dataset.state).toBe("near");
    expect(box.textContent).toContain("3 أماكن");
    expect(screen.getByTestId("plan-limit-cta").getAttribute("href")).toBe("/support");
  });

  it("stays up once full, and names the teachers' cap too", async () => {
    plan(400, 400, 37, 37);
    show(<PlanUsageBanner />);
    expect((await screen.findByTestId("plan-limit-students")).dataset.state).toBe("full");
    expect(screen.getByTestId("plan-limit-teachers").dataset.state).toBe("full");
    expect(screen.queryByLabelText("إخفاء")).toBeNull();
  });

  it("is not shown to someone who cannot add that kind of person", async () => {
    caps = ["teacher.create"];
    plan(400, 400);
    show(<PlanUsageBanner />);
    await waitFor(() => expect(getEntitlements).toHaveBeenCalled());
    expect(screen.queryByTestId("plan-limit-students")).toBeNull();
  });
});

describe("PlanLimitReached", () => {
  it("turns the server's refusal into the same notice, with no raw payload", () => {
    show(
      <PlanLimitReached
        payload={{ error: "plan_limit_reached", resource: "teachers", limit: 37, current: 37, plan: null, message_en: "", message_ar: "" }}
      />,
    );
    const box = screen.getByTestId("plan-limit-teachers");
    expect(box.textContent).toContain("اكتمل عدد المعلمين");
    expect(box.textContent).not.toContain("plan_limit_reached");
  });
});
