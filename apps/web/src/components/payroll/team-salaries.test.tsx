import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { StaffSalaryRow } from "@/lib/api";
import { makeSession, withAuth } from "@/test/auth";
import { TeamSalaries } from "./team-salaries";

const listStaffSalaries = vi.fn();
const setStaffSalaryTransferred = vi.fn();
vi.mock("@/lib/api", async (importActual) => ({
  ...(await importActual<typeof import("@/lib/api")>()),
  listStaffSalaries: (y: number, m: number) => listStaffSalaries(y, m),
  setStaffSalaryTransferred: (id: string, input: unknown) => setStaffSalaryTransferred(id, input),
}));

function member(over: Partial<StaffSalaryRow>): StaffSalaryRow {
  return {
    id: "s1", full_name: "Mona", login_role: null, salary_minor: 400000, currency: "EGP",
    payout_method: "WALLET", payout_handle: "01012345678",
    transferred_at: null, transferred_minor: null, transferred_by_name: null,
    rewards_minor: 0, deductions_minor: 0, net_minor: over.salary_minor ?? 400000, adjustments: [], ...over,
  };
}

const NOV = { year: 2026, month: 11 };
const owner = makeSession("ACADEMY_OWNER", {
  capabilities: ["staff", "payroll"],
  permissions: ["staff.read", "staff.set_salary", "payout.read", "payout.adjust"],
});

describe("TeamSalaries (Ahmed 2026-11-30)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    listStaffSalaries.mockResolvedValue({
      year: 2026, month: 11,
      rows: [
        member({}),
        member({
          id: "s2", full_name: "Karim", salary_minor: 350000, payout_method: "INSTAPAY", payout_handle: "karim@instapay",
          transferred_at: "2026-11-21T10:00:00Z", transferred_minor: 300000, transferred_by_name: "Shaimaa",
        }),
      ],
    });
    setStaffSalaryTransferred.mockResolvedValue({ ok: true, transferred: true });
  });

  it("lists each employee with the number to copy, the month's total and who was transferred", async () => {
    const user = userEvent.setup();
    const writeText = vi.spyOn(navigator.clipboard, "writeText");
    render(withAuth(owner, <TeamSalaries period={NOV} />));

    expect(await screen.findByTestId("team-salary-s1")).toHaveTextContent("01012345678");
    expect(listStaffSalaries).toHaveBeenCalledWith(2026, 11);
    expect(screen.getByTestId("team-salary-s2")).toHaveTextContent("karim@instapay");
    expect(screen.getByTestId("team-salaries-total").textContent).toContain("٧٬٥٠٠");
    // Ticked at 3,000 before a raise to 3,500: the difference shows.
    expect(screen.getByTestId("staff-transfer-differs-s2")).toBeInTheDocument();

    await user.click(screen.getAllByTestId("copy-payout")[0]!);
    expect(writeText).toHaveBeenCalledWith("01012345678");

    await user.click(screen.getByTestId("staff-transfer-s1"));
    await waitFor(() => expect(setStaffSalaryTransferred).toHaveBeenCalledWith("s1", { year: 2026, month: 11, transferred: true }));
    await waitFor(() => expect(listStaffSalaries).toHaveBeenCalledTimes(2));
  });

  it("shows the tick but not the switch to whoever may not adjust pay", async () => {
    render(withAuth(makeSession("ACADEMY_OWNER", { capabilities: ["staff"], permissions: ["staff.read", "staff.set_salary", "payout.read"] }), <TeamSalaries period={NOV} />));
    expect(await screen.findByTestId("staff-transfer-s1")).toBeDisabled();
  });

  it("is not there for whoever may not see what employees are paid", () => {
    render(withAuth(makeSession("ACADEMY_OWNER", { capabilities: ["staff"], permissions: ["staff.read", "payout.read"] }), <TeamSalaries period={NOV} />));
    expect(screen.queryByTestId("team-salaries")).not.toBeInTheDocument();
    expect(listStaffSalaries).not.toHaveBeenCalled();
  });
});
