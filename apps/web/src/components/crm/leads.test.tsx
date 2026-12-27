import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ToastProvider } from "@/components/ui/toast";
import {
  ApiError,
  configureSales,
  getLead,
  getSalesWorkspace,
  listLeads,
  logLeadContact,
  undoAgentChange,
  saveFollowUp,
  type LeadActivity,
  type LeadRow,
  type LeadStage,
} from "@/lib/api";
import { makeSession, withAuth } from "@/test/auth";
import { DelaySettings } from "./delay-settings";
import { countryOf, savedDue, stageOptions } from "./lead-facts";
import { Leads } from "./leads";

vi.mock("@/lib/api", async (original) => ({
  ...(await original<typeof import("@/lib/api")>()),
  getSalesWorkspace: vi.fn(),
  listLeads: vi.fn(),
  getLead: vi.fn(),
  saveFollowUp: vi.fn(),
  logLeadContact: vi.fn(),
  undoAgentChange: vi.fn(),
  configureSales: vi.fn(),
}));
vi.mock("./convert-lead-flow", () => ({
  ConvertLeadFlow: ({ lead }: { lead: LeadRow }) => <p>{`enrol ${lead.full_name} ${lead.payment_state}`}</p>,
}));

const row: LeadRow = {
  id: "11111111-1111-4111-8111-111111111111",
  full_name: "أم ياسين",
  prospect_name: "ياسين",
  whatsapp_phone: "+201000000001",
  source: "WHATSAPP",
  status: "NEW",
  stage: "NEW",
  lost_reason: null,
  interested_in: "التجويد",
  follow_up_at: null,
  follow_up_time: null,
  converted_student_id: null,
  created_at: "2026-12-20T09:00:00Z",
  trial_id: null,
  trial_teacher_id: null,
  trial_scheduled_at_utc: null,
  trial_duration_minutes: null,
  trial_status: null,
  trial_teacher_name: null,
  trial_notes: null,
  assignee_id: null,
  work_version: 7,
};
const NONE: Record<LeadStage, number> = { NEW: 0, NO_REPLY: 0, CONTACTED: 0, TRIAL: 0, TRIAL_DONE: 0, PAYMENT: 0, SUBSCRIBED: 0, LOST: 0 };

function openPage(overrides: Partial<LeadRow> = {}, role: "ACADEMY_OWNER" | "CR_SALES" = "ACADEMY_OWNER") {
  const lead = { ...row, ...overrides };
  vi.mocked(listLeads).mockResolvedValue({
    rows: [lead],
    page: 1,
    pageSize: 50,
    total: 1,
    today: "2026-12-20",
    stages: { ...NONE, [lead.stage]: 1 },
    due: 3,
    campaigns: [],
  });
  vi.mocked(getLead).mockResolvedValue({ lead, activities: [], today: "2026-12-20" });
  render(
    withAuth(
      makeSession(role, { permissions: ["crm.read", "crm.manage"], capabilities: ["crm"] }),
      <ToastProvider>
        <Leads />
      </ToastProvider>,
    ),
  );
  return userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
}
const lastQuery = () => vi.mocked(listLeads).mock.lastCall![0]!;
const sheet = () => within(screen.getByRole("dialog"));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-20T10:00:00Z")); // 12:00 in Cairo
  vi.clearAllMocks();
  sessionStorage.clear();
  window.history.replaceState(null, "", "/crm");
  vi.mocked(getSalesWorkspace).mockResolvedValue({
    team: { u1: "منى", u2: "سارة" },
    delays: { before: 60, after: 30, payment: 1440, retry: 1440 },
  });
  vi.mocked(logLeadContact).mockResolvedValue({ ok: true });
  vi.mocked(saveFollowUp).mockResolvedValue({ ok: true, stage: "NO_REPLY" });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("The leads page", () => {
  it("counts every stage, and a tab asks for that stage alone", async () => {
    const user = openPage();
    expect(await screen.findByRole("tab", { name: /كل العملاء/ })).toHaveTextContent("١");
    expect(screen.getByRole("tab", { name: /متابعات اليوم/ })).toHaveTextContent("٣");

    await user.click(screen.getByRole("tab", { name: /لم يرد/ }));
    await waitFor(() => expect(lastQuery()).toMatchObject({ filter: { stage: "NO_REPLY" } }));

    await user.click(screen.getByRole("tab", { name: /متابعات اليوم/ }));
    await waitFor(() => expect(lastQuery()).toMatchObject({ sort: "follow_up,time", filter: { due: "planned" } }));
    expect(lastQuery().filter).not.toHaveProperty("stage");
  });

  it("asks what came of it after WhatsApp, proposes tomorrow for no answer, and saves once", async () => {
    const user = openPage();
    const chat = await screen.findByRole("link", { name: /201000000001/ });
    expect(chat).toHaveAttribute("href", expect.stringContaining("https://wa.me/201000000001?text="));
    await user.click(chat);
    expect(logLeadContact).toHaveBeenCalledWith(row.id, "whatsapp");

    const save = sheet().getByRole("button", { name: "حفظ المتابعة" });
    expect(save).toBeDisabled();
    await user.click(sheet().getByRole("button", { name: "لم يرد" }));
    expect(sheet().getByRole("button", { name: "غدًا" })).toHaveAttribute("aria-pressed", "true");
    await user.click(save);

    expect(saveFollowUp).toHaveBeenCalledExactlyOnceWith(row.id, { version: 7, result: "NO_REPLY", due: "2026-12-21T12:00" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getByText("تم الحفظ: أم ياسين · لم يرد")).toBeInTheDocument();
  });

  it("asks again when the phone reloaded the page behind WhatsApp", async () => {
    sessionStorage.setItem("crm_pending_contact", row.id);
    openPage();
    expect(await screen.findByRole("dialog", { name: /ما نتيجة التواصل مع أم ياسين/ })).toBeInTheDocument();
  });

  it("saves a stage picked on the row, and asks for the amount before awaiting payment", async () => {
    const user = openPage();
    const stage = await screen.findByRole("combobox", { name: /أم ياسين/ });
    await user.selectOptions(stage, "CONTACTED");
    expect(saveFollowUp).toHaveBeenCalledWith(row.id, { version: 7, result: "CONTACTED" });

    vi.mocked(saveFollowUp).mockClear();
    await user.selectOptions(stage, "PAYMENT");
    expect(saveFollowUp).not.toHaveBeenCalled();
    await user.type(sheet().getByRole("spinbutton"), "850");
    await user.click(sheet().getByRole("button", { name: "حفظ المتابعة" }));
    expect(saveFollowUp).toHaveBeenCalledWith(
      row.id,
      expect.objectContaining({ result: "PENDING", quote_minor: 85000, due: "2026-12-21T12:00" }),
    );
  });

  it("keeps what was typed when a colleague saved first", async () => {
    vi.mocked(saveFollowUp).mockRejectedValue(new ApiError(409, "CRM_STALE"));
    const user = openPage();
    await user.click(await screen.findByRole("link", { name: /201000000001/ }));
    await user.click(sheet().getByRole("button", { name: "تم التواصل" }));
    await user.type(sheet().getByRole("textbox"), "عايزة بعد العصر");
    await user.click(sheet().getByRole("button", { name: "حفظ المتابعة" }));

    expect(await sheet().findByRole("alert")).toBeInTheDocument();
    expect(getLead).toHaveBeenCalledWith(row.id);
    expect(sheet().getByRole("textbox")).toHaveValue("عايزة بعد العصر");
  });

  it("opens the student form once the office records a payment", async () => {
    vi.mocked(saveFollowUp).mockResolvedValue({ ok: true, stage: "SUBSCRIBED" });
    const user = openPage({ stage: "PAYMENT", status: "CONTACTED", payment_state: "PENDING" });
    await user.selectOptions(await screen.findByRole("combobox", { name: /أم ياسين/ }), "SUBSCRIBED");
    await user.click(sheet().getByRole("button", { name: "حفظ المتابعة" }));
    expect(await screen.findByText("enrol أم ياسين CONFIRMED")).toBeInTheDocument();
  });

  it("leaves the enrolment to the office when a rep records it", async () => {
    vi.mocked(saveFollowUp).mockResolvedValue({ ok: true, stage: "SUBSCRIBED" });
    const user = openPage({ stage: "PAYMENT", status: "CONTACTED", payment_state: "PENDING" }, "CR_SALES");
    await user.selectOptions(await screen.findByRole("combobox", { name: /أم ياسين/ }), "SUBSCRIBED");
    await user.click(sheet().getByRole("button", { name: "حفظ المتابعة" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.queryByText(/^enrol/)).toBeNull();
  });

  it("shows a colleague's lead without letting a rep write to it or change it", async () => {
    const user = openPage({ assignee_id: "u2", stage: "CONTACTED", status: "CONTACTED" }, "CR_SALES");
    await user.click(await screen.findByRole("button", { name: "أم ياسين" }));
    expect(screen.queryByRole("combobox", { name: /أم ياسين/ })).toBeNull();
    expect(screen.queryByRole("link", { name: /201000000001/ })).toBeNull();
    expect(await sheet().findByText("يتابعه سارة.")).toBeInTheDocument();
    expect(sheet().queryByRole("button", { name: "حفظ المتابعة" })).toBeNull();
  });

  it("keeps the open lead in the address, so the back button closes it", async () => {
    const user = openPage();
    await user.click(await screen.findByRole("button", { name: "أم ياسين" }));
    expect(await screen.findByTestId("crm-drawer")).toBeInTheDocument();
    expect(window.location.hash).toBe(`#${row.id}`);
    act(() => window.history.back());
    await waitFor(() => expect(screen.queryByTestId("crm-drawer")).toBeNull());
  });

  it("is a list of cards on a phone, with WhatsApp, a call and a record on each", async () => {
    const wide = window.matchMedia;
    vi.spyOn(window, "matchMedia").mockImplementation((query) => ({ ...wide(query), matches: query.includes("1279px") }));
    const user = openPage();
    const card = within(await screen.findByTestId("crm-cards"));
    expect(screen.queryByTestId("crm-table")).toBeNull();
    expect(card.getByRole("link", { name: "واتساب" })).toBeInTheDocument();
    expect(card.getByRole("link", { name: /أم ياسين/ })).toHaveAttribute("href", "tel:+201000000001");
    await user.click(card.getByRole("button", { name: "تسجيل متابعة" }));
    expect(screen.getByRole("dialog", { name: /ما نتيجة التواصل مع أم ياسين/ })).toBeInTheDocument();
    expect(logLeadContact).not.toHaveBeenCalled();
  });
});

describe("What the page reads off a lead", () => {
  it("does not call the minute a request arrived a planned follow-up", () => {
    const arrived = { ...row, next_action: "REPLY" as const, follow_up_at: "2026-12-20", follow_up_time: "11:00" };
    expect(savedDue(arrived)).toBeNull();
    expect(savedDue({ ...arrived, stage: "CONTACTED" })).toBe("2026-12-20T11:00");
  });

  it("offers attended only once the lesson has begun", () => {
    const booked = { ...row, stage: "TRIAL" as const, trial_id: "t", trial_status: "SCHEDULED" as const };
    expect(stageOptions({ ...booked, trial_scheduled_at_utc: "2026-12-20T11:00:00Z" })).not.toContain("TRIAL_DONE");
    expect(stageOptions({ ...booked, trial_scheduled_at_utc: "2026-12-20T09:00:00Z" })).toContain("TRIAL_DONE");
  });

  it("reads the country off the number, and names none for a shared code", () => {
    expect(countryOf(row, "ar")).toEqual({ flag: "🇪🇬", name: "مصر" });
    expect(countryOf({ ...row, whatsapp_phone: "+12025550101" }, "ar")).toBeNull();
  });
});

describe("When to call again", () => {
  it("saves the delays in minutes, whatever unit was picked", async () => {
    vi.mocked(configureSales).mockResolvedValue({ delays: { before: 60, after: 30, payment: 1440, retry: 2880 } });
    const saved = vi.fn();
    render(withAuth(makeSession("ACADEMY_OWNER"), <DelaySettings initial={{ before: 60, after: 30, payment: 1440, retry: 1440 }} onSaved={saved} />));
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const retry = screen.getAllByRole("spinbutton").at(-1)!;
    await user.clear(retry);
    await user.type(retry, "2");
    await user.click(screen.getByRole("button", { name: "حفظ التعديلات" }));
    await waitFor(() => expect(saved).toHaveBeenCalled());
    expect(configureSales).toHaveBeenCalledWith({ before: 60, after: 30, payment: 1440, retry: 2880 });
  });
});

describe("What the WhatsApp assistant changed", () => {
  const entry = (id: string, over: Partial<LeadActivity>): LeadActivity => ({ id, type: "NOTE", body: null, meta: {}, author_name: null, created_at: "2026-12-20T09:30:00Z", ...over });

  it("says why and from which message, and is taken back from the lead's history", async () => {
    const user = openPage();
    vi.mocked(getLead).mockResolvedValue({
      lead: row,
      today: "2026-12-20",
      activities: [
        entry("e4", { meta: { event: "AGENT_UNDONE", agent_action: "x3" }, author_name: "منى", body: "السن: 9" }),
        entry("e3", { body: "السن: 9", meta: { event: "AGENT_DETAILS", by: "AGENT", agent_action: "x3", undone: true } }),
        entry("e2", {
          type: "TRIAL_BOOKED", author_name: null,
          meta: { by: "AGENT", agent_action: "x2", approved_by: "«السيلز» (…0777)", teacher_name: "نور", scheduled_at_utc: "2026-12-21T17:00:00Z", evidence: { who: "TEAM", by: "«السيلز» (…0777)", text: "احجزي" } },
        }),
        entry("e1", { body: "اسم الطالب: يوسف", meta: { event: "AGENT_DETAILS", by: "AGENT", agent_action: "x1", why: "قالت اسم ابنها", evidence: { who: "CUSTOMER", by: null, text: "ابني يوسف" } } }),
        entry("e0", { body: "كلمتها", author_name: "منى" }),
      ],
    });
    vi.mocked(undoAgentChange).mockResolvedValueOnce({ ok: true }).mockRejectedValueOnce(new ApiError(409, "CRM_CHANGED_SINCE"));
    await user.click(await screen.findByRole("button", { name: /أم ياسين/ }));
    const log = within(await screen.findByTestId("crm-log"));
    expect(log.getByText("السبب: قالت اسم ابنها")).toBeInTheDocument();
    expect(log.getByText("من كلام العميل: «ابني يوسف»")).toBeInTheDocument();
    expect(log.getByText("وافق: «السيلز» (…0777)")).toBeInTheDocument();
    expect(log.getByText("تم التراجع عن تعديل من المساعد")).toBeInTheDocument();
    expect(log.getAllByRole("button", { name: "تراجع" })).toHaveLength(2);
    expect(screen.queryByTestId("crm-undo-x3")).not.toBeInTheDocument();

    const reads = vi.mocked(getLead).mock.calls.length;
    await user.click(screen.getByTestId("crm-undo-x1"));
    expect(undoAgentChange).toHaveBeenCalledWith(row.id, "x1");
    await waitFor(() => expect(vi.mocked(getLead).mock.calls.length).toBeGreaterThan(reads));
    await user.click(screen.getByTestId("crm-undo-x2"));
    expect(await screen.findByText("غيّر أحد بيانات العميل بعد المساعد، فبقيت كما هي.")).toBeInTheDocument();
  });
});
