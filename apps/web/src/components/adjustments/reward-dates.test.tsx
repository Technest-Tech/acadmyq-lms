import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AdjustmentFormModal } from "@/components/payroll/adjustment-form-modal";
import { ApiError, type TeacherAdjustmentRow } from "@/lib/api";
import { makeSession, withAuth } from "@/test/auth";
import { AdjustmentsManager } from "./adjustments-manager";

const api = vi.hoisted(() => ({
  listTeacherAdjustments: vi.fn(),
  addTeacherAdjustment: vi.fn(),
  addPayoutAdjustment: vi.fn(),
  redateTeacherAdjustment: vi.fn(),
}));
vi.mock("@/lib/api", async (importActual) => ({
  ...(await importActual<typeof import("@/lib/api")>()),
  ...api,
  listTeachers: vi.fn().mockResolvedValue({ rows: [{ id: "t1", full_name: "Aya", currency: "EGP", is_active: true }], total: 1, page: 1, pageSize: 100 }),
  getAdjustmentSummary: vi.fn().mockResolvedValue({ year: 2026, month: 11, totals: [], reward_count: 0, deduction_count: 0, auto_count: 0 }),
  getQualitySettings: vi.fn().mockResolvedValue({ settings: null }),
}));

const row = (over: Partial<TeacherAdjustmentRow>): TeacherAdjustmentRow => ({
  id: "a1", payout_id: "p1", teacher_id: "t1", teacher_name: "Aya", type: "REWARD", source: "MANUAL", amount_minor: 30000,
  currency: "EGP", reason: "Bonus", details: null, session_id: null, quality_report_id: null, session_local: null, author_name: null,
  period_year: 2026, period_month: 11, finalized: false, created_at: "2026-11-30T10:00:00Z", counts_on: "2026-11-30", datable: true, ...over,
});
const session = (capabilities: string[]) => makeSession("ACADEMY_OWNER", { capabilities, permissions: ["payout.read", "payout.adjust"] });
const page = (capabilities: string[], rows: TeacherAdjustmentRow[]) => {
  api.listTeacherAdjustments.mockResolvedValue({ rows, total: rows.length, page: 1, pageSize: 25 });
  render(withAuth(session(capabilities), <AdjustmentsManager />));
};

describe("rewards by date (`salary_rewards`, 2026-12-26)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.addTeacherAdjustment.mockResolvedValue({ adjustmentId: "a2", payoutId: "p1" });
    api.addPayoutAdjustment.mockResolvedValue({ ok: true, id: "a2" });
    api.redateTeacherAdjustment.mockResolvedValue({ ok: true, adjustmentId: "a1" });
  });

  it("says which day a reward counts on and changes it", async () => {
    page(["salary_rewards"], [row({})]);
    expect((await screen.findAllByTestId("adjustment-counts-on"))[0]).toHaveTextContent("30/11/2026");

    await userEvent.click(screen.getAllByTestId("adjustment-redate")[0]!);
    const date = await screen.findByTestId("redate-date");
    expect(date).toHaveValue("2026-11-30");
    fireEvent.change(date, { target: { value: "2026-11-20" } });
    await userEvent.click(screen.getByTestId("redate-save"));
    await waitFor(() => expect(api.redateTeacherAdjustment).toHaveBeenCalledWith("a1", "2026-11-20"));
  });

  it("offers it on a sealed statement, never on a row the system wrote, and keeps the refusal on screen", async () => {
    api.redateTeacherAdjustment.mockRejectedValue(new ApiError(422, "Paid from the treasury"));
    page(["salary_rewards"], [row({ finalized: true }), row({ id: "a9", source: "QUALITY", datable: false })]);
    await screen.findAllByTestId("adjustment-counts-on");
    const buttons = screen.getAllByTestId("adjustment-redate");
    const perRow = screen.getAllByTestId("adjustment-counts-on").length / 2;
    expect(buttons).toHaveLength(perRow);

    await userEvent.click(buttons[0]!);
    await userEvent.click(await screen.findByTestId("redate-save"));
    expect(await screen.findByText("Paid from the treasury")).toBeInTheDocument();
  });

  it("shows neither, and still asks for the month, without the switch", async () => {
    page([], [row({})]);
    expect((await screen.findAllByTestId("adjustment-delete")).length).toBeGreaterThan(0);
    expect(screen.queryByTestId("adjustment-counts-on")).not.toBeInTheDocument();
    expect(screen.queryByTestId("adjustment-redate")).not.toBeInTheDocument();

    await userEvent.click(screen.getByTestId("adjustments-new-reward"));
    expect(screen.queryByTestId("adjustment-date")).not.toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId("adjustment-teacher").querySelectorAll("option")).toHaveLength(2));
    await userEvent.selectOptions(screen.getByTestId("adjustment-teacher"), "t1");
    await userEvent.type(screen.getByTestId("adjustment-amount"), "50");
    await userEvent.type(screen.getByTestId("adjustment-reason"), "Thanks");
    await userEvent.click(screen.getByTestId("adjustment-save"));
    await waitFor(() => expect(api.addTeacherAdjustment).toHaveBeenCalledTimes(1));
    const input = api.addTeacherAdjustment.mock.calls[0]![1];
    expect(input).toHaveProperty("period_month");
    expect(input).not.toHaveProperty("effective_on");
  });

  it("asks for a day of the month on a statement, with the switch only", async () => {
    const form = (capabilities: string[]) =>
      render(withAuth(session(capabilities), (
        <AdjustmentFormModal open payoutId="p1" currency="EGP" period={{ year: 2024, month: 2 }} onClose={() => {}} onSuccess={() => {}} />
      )));
    const fill = async () => {
      fireEvent.change(document.getElementById("adj-amount")!, { target: { value: "20" } });
      fireEvent.change(document.getElementById("adj-reason")!, { target: { value: "Late" } });
    };
    const submit = () => screen.getAllByRole("button").filter((b) => b.className.includes("bg-emerald-600")).at(-1)!;

    const on = form(["salary_rewards"]);
    // A month long past: its own last day, in a leap year.
    expect(await screen.findByTestId("adj-date")).toHaveValue("2024-02-29");
    await fill();
    fireEvent.change(screen.getByTestId("adj-date"), { target: { value: "2024-03-01" } });
    expect(submit()).toBeDisabled();
    fireEvent.change(screen.getByTestId("adj-date"), { target: { value: "2024-02-10" } });
    await userEvent.click(submit());
    await waitFor(() => expect(api.addPayoutAdjustment.mock.calls[0]![1]).toMatchObject({ amount_minor: 2000, effective_on: "2024-02-10" }));
    on.unmount();

    form([]);
    expect(screen.queryByTestId("adj-date")).not.toBeInTheDocument();
    await fill();
    await userEvent.click(submit());
    await waitFor(() => expect(api.addPayoutAdjustment).toHaveBeenCalledTimes(2));
    expect(api.addPayoutAdjustment.mock.calls[1]![1]).not.toHaveProperty("effective_on");
  });
});
