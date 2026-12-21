import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { makeSession, withAuth } from "@/test/auth";
import { listSalesCommissions, voidSalesCommission } from "@/lib/api";
import { Commissions } from "./commissions";

vi.mock("@/lib/api", async (original) => ({
  ...(await original<typeof import("@/lib/api")>()),
  listSalesCommissions: vi.fn(),
  voidSalesCommission: vi.fn(async () => ({ ok: true })),
}));

const report = (canVoid: boolean) => ({
  totals: [
    {
      user_id: "u1",
      rep_name: "منى",
      currency: "EGP",
      leads: 2,
      amount_minor: 30000,
    },
  ],
  rows: [
    {
      id: "c1",
      lead_id: "l1",
      lead_name: "أم ياسين",
      user_id: "u1",
      rep_name: "منى",
      department: "fr",
      amount_minor: 15000,
      currency: "EGP",
      earned_at: "2026-12-21T10:00:00+02:00",
      on_salary: false,
    },
  ],
  can_void: canVoid,
});
const show = () =>
  render(
    withAuth(
      makeSession("ACADEMY_OWNER", {
        permissions: ["crm.read", "crm.manage"],
        capabilities: ["crm"],
      }),
      <Commissions />,
    ),
  );

beforeEach(() => vi.clearAllMocks());

describe("Sales commissions", () => {
  it("shows each rep's month and lets the manager take one back", async () => {
    vi.mocked(listSalesCommissions).mockResolvedValue(report(true));
    show();
    const user = userEvent.setup();

    expect(await screen.findByText("عميلان")).toBeInTheDocument();
    expect(screen.getByText(/ليست على الراتب/)).toBeInTheDocument();
    await user.click(
      screen.getByRole("button", { name: "إلغاء عمولة أم ياسين" }),
    );
    expect(voidSalesCommission).toHaveBeenCalledWith("c1");
    await waitFor(() => expect(listSalesCommissions).toHaveBeenCalledTimes(2));
  });

  it("gives a rep no way to take a commission back, and moves between months", async () => {
    vi.mocked(listSalesCommissions).mockResolvedValue(report(false));
    show();
    const user = userEvent.setup();

    await screen.findByText("أم ياسين");
    expect(screen.queryByRole("button", { name: /إلغاء عمولة/ })).toBeNull();
    const [year, month] = vi.mocked(listSalesCommissions).mock.calls[0]!;
    await user.click(screen.getByRole("button", { name: "الشهر السابق" }));
    await waitFor(() =>
      expect(listSalesCommissions).toHaveBeenLastCalledWith(
        month === 1 ? year - 1 : year,
        month === 1 ? 12 : month - 1,
      ),
    );
  });
});
