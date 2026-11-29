import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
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

  it("adds a reward to the salary being built, with no month to pick", async () => {
    const user = userEvent.setup();
    const onAdded = vi.fn();
    render(withAuth(session(["salary_rewards"]), <SalaryRewardButton row={row} window={NOW} onAdded={onAdded} />));

    await user.click(screen.getByTestId("salary-reward-t1"));
    expect(await screen.findByTestId("adjustment-salary-window")).toHaveTextContent("21/01/2000");
    expect(screen.queryByLabelText(/الشهر|Month/)).not.toBeInTheDocument();

    await user.type(screen.getByTestId("adjustment-amount"), "300");
    await user.type(screen.getByTestId("adjustment-reason"), "Best teacher");
    await user.click(screen.getByTestId("adjustment-save"));

    await waitFor(() => expect(addTeacherAdjustment).toHaveBeenCalledTimes(1));
    expect(addTeacherAdjustment.mock.calls[0]![0]).toBe("t1");
    const input = addTeacherAdjustment.mock.calls[0]![1];
    expect(input).toMatchObject({ type: "REWARD", amount_minor: 30000, reason: "Best teacher" });
    expect(input).not.toHaveProperty("period_month");
    expect(onAdded).toHaveBeenCalled();
  });

  it("is not there without the switch, without the right to adjust, or on a window that is not today's", () => {
    const { unmount } = render(withAuth(session([]), <SalaryRewardButton row={row} window={NOW} onAdded={() => {}} />));
    expect(screen.queryByTestId("salary-reward-t1")).not.toBeInTheDocument();
    unmount();

    const second = render(withAuth(session(["salary_rewards"], ["payout.read"]), <SalaryRewardButton row={row} window={NOW} onAdded={() => {}} />));
    expect(screen.queryByTestId("salary-reward-t1")).not.toBeInTheDocument();
    second.unmount();

    render(withAuth(session(["salary_rewards"]), <SalaryRewardButton row={row} window={{ from: "2020-10-21", to: "2020-11-20" }} onAdded={() => {}} />));
    expect(screen.queryByTestId("salary-reward-t1")).not.toBeInTheDocument();
  });
});
