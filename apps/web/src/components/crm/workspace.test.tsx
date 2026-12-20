import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { makeSession, withAuth } from "@/test/auth";
import {
  ApiError,
  assignLead,
  configureSales,
  listLeads,
  logContact,
  type LeadRow,
} from "@/lib/api";
import { DelaySettings } from "./work-forms";
import { CrmManager } from "./crm-manager";

vi.mock("@/lib/api", async (original) => ({
  ...(await original<typeof import("@/lib/api")>()),
  getSalesWorkspace: async () => ({
    team: { u1: "سارة", u2: "عمر" },
    delays: { before: 60, after: 30, payment: 1440, retry: 1440 },
  }),
  getLeadSummary: async () => ({
    total: 1,
    open: 1,
    subscribed: 0,
    conversion_rate: 0,
  }),
  listLeads: vi.fn(),
  assignLead: vi.fn(),
  configureSales: vi.fn(),
  logContact: vi.fn(),
}));
const lead: LeadRow = {
  id: "one",
  full_name: "أم ياسين",
  prospect_name: "ياسين",
  whatsapp_phone: "+12025550101",
  source: "WHATSAPP",
  status: "INTERESTED",
  lost_reason: null,
  interested_in: "التجويد",
  follow_up_at: "2026-12-01",
  follow_up_time: "13:00",
  converted_student_id: null,
  created_at: "2026-12-01T12:00:00Z",
  trial_id: null,
  trial_teacher_id: null,
  trial_scheduled_at_utc: null,
  trial_duration_minutes: null,
  trial_status: null,
  trial_teacher_name: null,
  trial_notes: null,
  assignee_id: "u1",
  work_version: 7,
  payment_state: "PENDING",
  quote_minor: 32500,
  quote_currency: "EGP",
};
function openQueue(overrides: Partial<LeadRow> = {}, manage = true) {
  vi.mocked(listLeads).mockResolvedValue({
    rows: [{ ...lead, ...overrides }],
    pageSize: 20,
    total: 1,
    page: 1,
    today: "2026-12-20",
    buckets: { overdue: 1, today: 0, upcoming: 0, unscheduled: 0 },
  });
  render(
    withAuth(
      makeSession("CR_SALES", {
        permissions: manage ? ["crm.read", "crm.manage"] : ["crm.read"],
        capabilities: ["crm"],
      }),
      <CrmManager />,
    ),
  );
  return userEvent.setup();
}
beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(logContact).mockResolvedValue({ ok: true });
});

describe("Shared sales workspace", () => {
  it("opens a draft without logging contact, then keeps payment on no reply", async () => {
    const user = openQueue();
    await user.click(
      await screen.findByRole("button", { name: "فتح واتساب · أم ياسين" }),
    );
    const draft = screen.getByRole("dialog");
    expect(within(draft).getByRole("link")).toHaveAttribute(
      "href",
      expect.stringContaining("https://wa.me/12025550101?text="),
    );
    expect(logContact).not.toHaveBeenCalled();
    await user.click(within(draft).getByText("تسجيل متابعة"));
    const form = within(screen.getByRole("dialog"));
    await user.click(form.getByRole("button", { name: "لم يرد" }));
    await user.click(form.getByText("حفظ المتابعة"));
    await waitFor(() =>
      expect(logContact).toHaveBeenCalledWith(
        "one",
        expect.objectContaining({
          version: 7,
          result: "NO_REPLY",
          next_action: "PAYMENT",
          due: expect.any(String),
        }),
      ),
    );
  });
  it("does not confirm collection without an explicit check", async () => {
    const user = openQueue({
      status: "SUBSCRIBED",
      converted_student_id: "student",
    });
    // The row's own button is the next step for a lead waiting on a payment, and opens on it.
    await user.click(
      await screen.findByRole("button", { name: "تأكيد الدفع · أم ياسين" }),
    );
    // Opened from the step button, the window asks for the check and nothing else.
    const form = within(screen.getByRole("dialog"));
    expect(form.queryByRole("textbox")).toBeNull();
    const confirm = form.getByRole("button", { name: "تأكيد الدفع" });
    await user.click(confirm);
    expect(logContact).not.toHaveBeenCalled();
    await user.click(form.getByRole("checkbox"));
    await user.click(confirm);
    expect(logContact).toHaveBeenCalledWith("one", {
      version: 7,
      result: "CONFIRMED",
      note: undefined,
    });
  });
  it("offers the one next step for where a lead stands, and filters by kind of waiting", async () => {
    const user = openQueue({ status: "INTERESTED", payment_state: null });
    await user.click(
      await screen.findByRole("button", { name: "حجز تجربة · أم ياسين" }),
    );
    expect(await screen.findByText("حجز حصة تجريبية")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "إغلاق" }));

    await user.selectOptions(
      screen.getAllByRole("combobox", { name: "سبب الانتظار" })[0]!,
      "payment",
    );
    await waitFor(() =>
      expect(vi.mocked(listLeads).mock.lastCall?.[0]?.filter).toMatchObject({
        due: "open",
        waiting: "payment",
      }),
    );
  });
  it("refreshes the queue if a teammate claimed the record", async () => {
    vi.mocked(assignLead).mockRejectedValueOnce(new ApiError(409, "CRM_STALE"));
    const user = openQueue({ assignee_id: null });
    await user.click(
      await screen.findByRole("button", { name: "هتابع أنا · أم ياسين" }),
    );
    expect(assignLead).toHaveBeenCalledWith("one", 7, "u1");
    expect(await screen.findByText(/تغيّرت بيانات العميل/)).toBeInTheDocument();
    await waitFor(() =>
      expect(vi.mocked(listLeads).mock.calls.length).toBeGreaterThan(1),
    );
  });
  it("allows read-only staff to browse without mutations", async () => {
    const user = openQueue({}, false);
    await screen.findByText("أم ياسين");
    expect(screen.queryByText("تسجيل متابعة")).not.toBeInTheDocument();
    expect(screen.queryByText("عميل جديد")).not.toBeInTheDocument();
    await user.click(screen.getByText("بلا موعد"));
    await waitFor(() =>
      expect(listLeads).toHaveBeenLastCalledWith(
        expect.objectContaining({
          filter: expect.objectContaining({ due: "unscheduled" }),
        }),
      ),
    );
  });
});
it("shows convenient delay units and saves the API values in minutes", async () => {
  const user = userEvent.setup();
  render(
    withAuth(
      makeSession("ACADEMY_OWNER"),
      <DelaySettings
        initial={{ before: 60, after: 30, retry: 1440, payment: 1440 }}
        onSaved={() => {}}
      />,
    ),
  );
  const retry = screen.getByLabelText("بعد عدم الرد");
  expect(retry).toHaveValue(1);
  await user.clear(retry);
  await user.type(retry, "2");
  await user.click(screen.getByRole("button"));
  expect(configureSales).toHaveBeenCalledWith({
    before: 60,
    after: 30,
    retry: 2880,
    payment: 1440,
  });
});
it("shows the contact author, latest note and customer phone on the same row", async () => {
  openQueue({
    last_contact_at: "2026-12-18T12:00:00Z",
    last_contact_by: "مريم",
    last_note: "الاتصال بعد المغرب",
    prospect_age: 8,
  });
  const table = await screen.findByRole("table");
  expect(within(table).getAllByRole("columnheader")).toHaveLength(6);
  const row = within(table).getAllByRole("row")[1]!;
  for (const value of [
    "مريم",
    "الاتصال بعد المغرب",
    "+12025550101",
    "أم ياسين",
  ])
    expect(within(row).getByText(value)).toBeInTheDocument();
});
