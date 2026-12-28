import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { academyToday } from "@/lib/academy-clock";
import { makeSession, withAuth } from "@/test/auth";
import { SalaryRewardButton } from "./salary-reward-button";

const addTeacherAdjustment = vi.fn();
vi.mock("@/lib/api", async (importActual) => ({
  ...(await importActual<typeof import("@/lib/api")>()),
  addTeacherAdjustment: (id: string, input: unknown) => addTeacherAdjustment(id, input),
}));

const row = { teacher_id: "t1", teacher_name: "Aya Ashraf", currency: "EGP" };
// Wide enough to hold today, whatever the clock.
const NOW = { from: "2000-01-21", to: "2100-01-20" };
const session = (capabilities: string[], permissions = ["payout.read", "payout.adjust"]) =>
  makeSession("ACADEMY_OWNER", { capabilities, permissions });

describe("SalaryRewardButton (`salary_rewards`, Lingo 2026-11-29)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    addTeacherAdjustment.mockResolvedValue({ adjustmentId: "a1", payoutId: "p1" });
  });

  it("adds a reward on a day of the salary on screen, with no month to pick", async () => {
    const user = userEvent.setup();
    const onAdded = vi.fn();
    render(withAuth(session(["salary_rewards"]), <SalaryRewardButton row={row} window={NOW} onAdded={onAdded} />));

    await user.click(screen.getByTestId("salary-reward-t1"));
    expect(await screen.findByTestId("adjustment-salary-window")).toHaveTextContent("21/01/2000");
    expect(screen.getByTestId("adjustment-date")).toHaveValue(academyToday());
    expect(screen.queryByLabelText(/الشهر|Month/)).not.toBeInTheDocument();

    await user.type(screen.getByTestId("adjustment-amount"), "300");
    await user.type(screen.getByTestId("adjustment-reason"), "Best teacher");
    await user.click(screen.getByTestId("adjustment-save"));

    await waitFor(() => expect(addTeacherAdjustment).toHaveBeenCalledTimes(1));
    expect(addTeacherAdjustment.mock.calls[0]![0]).toBe("t1");
    const input = addTeacherAdjustment.mock.calls[0]![1];
    expect(input).toMatchObject({ type: "REWARD", amount_minor: 30000, reason: "Best teacher", effective_on: academyToday() });
    expect(input).not.toHaveProperty("period_month");
    expect(onAdded).toHaveBeenCalled();
  });

  it("opens on the last day of a window that has closed, and refuses a day outside it", async () => {
    const user = userEvent.setup();
    render(withAuth(session(["salary_rewards"]), <SalaryRewardButton row={row} window={{ from: "2020-10-21", to: "2020-11-20" }} onAdded={() => {}} />));

    await user.click(screen.getByTestId("salary-reward-t1"));
    const date = await screen.findByTestId("adjustment-date");
    expect(date).toHaveValue("2020-11-20");
    await user.type(screen.getByTestId("adjustment-amount"), "300");
    await user.type(screen.getByTestId("adjustment-reason"), "Bonus");
    fireEvent.change(date, { target: { value: "2020-11-30" } });
    expect(screen.getByTestId("adjustment-save")).toBeDisabled();

    fireEvent.change(date, { target: { value: "2020-11-18" } });
    await user.click(screen.getByTestId("adjustment-save"));
    await waitFor(() => expect(addTeacherAdjustment).toHaveBeenCalledTimes(1));
    expect(addTeacherAdjustment.mock.calls[0]![1]).toMatchObject({ effective_on: "2020-11-18" });
  });

  it("is not there without the switch or without the right to adjust", () => {
    const { unmount } = render(withAuth(session([]), <SalaryRewardButton row={row} window={NOW} onAdded={() => {}} />));
    expect(screen.queryByTestId("salary-reward-t1")).not.toBeInTheDocument();
    unmount();

    render(withAuth(session(["salary_rewards"], ["payout.read"]), <SalaryRewardButton row={row} window={NOW} onAdded={() => {}} />));
    expect(screen.queryByTestId("salary-reward-t1")).not.toBeInTheDocument();
  });
});
