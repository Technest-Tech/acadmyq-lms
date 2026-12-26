import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { makeSession, withAuth } from "@/test/auth";
import type { SalesWorkspace } from "@/lib/api";
import {
  connectInboxLine,
  createInboxLine,
  deleteInboxLine,
  getInbox,
  getInboxChat,
  getInboxLineStatus,
  getLeadChats,
  saveInboxSettings,
  settleInboxChat,
  updateInboxLine,
  type InboxChat,
  type InboxHome,
} from "@/lib/inbox-api";
import { InboxSettings } from "./inbox-settings";
import { InboxWaiting } from "./inbox-waiting";
import { LeadChats } from "./lead-chat";

vi.mock("@/lib/inbox-api", async (original) => ({
  ...(await original<typeof import("@/lib/inbox-api")>()),
  getInbox: vi.fn(),
  getInboxChat: vi.fn(),
  getLeadChats: vi.fn(),
  settleInboxChat: vi.fn(),
  saveInboxSettings: vi.fn(),
  createInboxLine: vi.fn(),
  updateInboxLine: vi.fn(),
  deleteInboxLine: vi.fn(),
  connectInboxLine: vi.fn(),
  getInboxLineStatus: vi.fn(),
}));

const minutesAgo = (n: number) => new Date(Date.now() - n * 60000).toISOString();

const home = (over: Partial<InboxHome> = {}): InboxHome => ({
  manager: true,
  max_lines: 6,
  ai_paused: false,
  settings: {
    reply_minutes: 15,
    escalate_minutes: 60,
    from: "10:00",
    to: "22:00",
    alerts: true,
    auto_lead: true,
    ai: true,
    report: true,
    report_time: "22:00",
    keep_days: 30,
  },
  lines: [
    {
      id: "line-1",
      name: "خط أسماء",
      department: "en",
      user_id: "u1",
      user_name: "أسماء",
      phone: "+201000000099",
      status: "CONNECTED",
      connected_at: minutesAgo(600),
      last_message_at: minutesAgo(3),
      today: 4,
      waiting: 2,
    },
  ],
  waiting: [
    {
      id: "chat-1",
      lead_id: "lead-1",
      name: "أم يوسف",
      phone: "+201055550001",
      known_as: null,
      line_id: "line-1",
      line_name: "خط أسماء",
      waiting_since: minutesAgo(25),
      summary: "تسأل عن سعر الشهر.",
      stage: "INQUIRY",
      next_step: null,
    },
    {
      id: "chat-2",
      lead_id: null,
      name: "خالد",
      phone: "+201055550010",
      known_as: "GUARDIAN",
      line_id: "line-1",
      line_name: "خط أسماء",
      waiting_since: minutesAgo(130),
      summary: null,
      stage: null,
      next_step: null,
    },
  ],
  ...over,
});

const chat = (over: Partial<InboxChat> = {}): InboxChat => ({
  id: "chat-1",
  line_id: "line-1",
  line_name: "خط أسماء",
  lead_id: "lead-1",
  name: "أم يوسف",
  phone: "+201055550001",
  known_as: null,
  last_at: minutesAgo(25),
  waiting_since: minutesAgo(25),
  summary: "تسأل عن سعر الشهر وقيل لها 800.",
  stage: "DISCUSSING",
  next_step: "ترسل لها مواعيد المعلمات",
  next_on: "2026-05-16",
  read_at: minutesAgo(10),
  reading_current: true,
  total: 2,
  messages: [
    { id: "m1", from_me: false, kind: "text", body: "كم سعر الشهر؟", sent_at: minutesAgo(40) },
    { id: "m2", from_me: true, kind: "text", body: "الشهر ب 800 جنيه", sent_at: minutesAgo(38) },
    { id: "m3", from_me: false, kind: "audio", body: null, sent_at: minutesAgo(25) },
  ],
  ...over,
});

const workspace: SalesWorkspace = {
  team: { u1: "أسماء", u2: "مي" },
  delays: { before: 60, after: 30, payment: 1440, retry: 1440 },
  departments: [{ code: "en", name: "القسم الإنجليزي", members: ["u1", "u2"], group_jid: "222-2@g.us", group_name: "Sales EN" }],
  my_departments: null,
  reminders: { enabled: false, times: [], group_jid: null, group_name: null },
};

const owner = () =>
  makeSession("ACADEMY_OWNER", { permissions: ["crm.read", "crm.manage"], capabilities: ["crm", "crm_inbox"] });

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getInbox).mockResolvedValue(home());
  vi.mocked(settleInboxChat).mockResolvedValue({ ok: true });
});

describe("Who is waiting on a sales WhatsApp line", () => {
  it("lists the customers who are owed an answer, longest known first, and opens the lead", async () => {
    const open = vi.fn();
    render(withAuth(owner(), <InboxWaiting refreshToken={0} onOpenLead={open} onChanged={() => {}} />));

    const strip = await screen.findByTestId("crm-inbox-waiting");
    expect(strip).toHaveTextContent("عملاء كتبوا على الواتساب وينتظرون الرد");
    const rows = within(strip).getAllByRole("listitem");
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent("أم يوسف");
    expect(rows[0]).toHaveTextContent("منذ 25 دقيقة");
    expect(rows[0]).toHaveTextContent("خط أسماء");
    expect(rows[0]).toHaveTextContent("تسأل عن سعر الشهر.");
    expect(rows[1]).toHaveTextContent("خالد · ولي أمر");
    expect(rows[1]).toHaveTextContent("منذ ساعتين");

    await userEvent.setup().click(within(rows[0]!).getByRole("button", { name: /أم يوسف/ }));
    expect(open).toHaveBeenCalledWith("lead-1");
  });

  it("takes a customer off the list when the rep says no reply is needed", async () => {
    const changed = vi.fn();
    render(withAuth(owner(), <InboxWaiting refreshToken={0} onOpenLead={() => {}} onChanged={changed} />));
    const rows = within(await screen.findByTestId("crm-inbox-waiting")).getAllByRole("listitem");

    await userEvent.setup().click(within(rows[0]!).getByRole("button", { name: "لا يحتاج ردًا" }));

    expect(settleInboxChat).toHaveBeenCalledWith("chat-1");
    await waitFor(() => expect(screen.getAllByRole("listitem")).toHaveLength(1));
    expect(changed).toHaveBeenCalled();
  });

  it("opens the conversation itself for somebody who is not a lead", async () => {
    vi.mocked(getInboxChat).mockResolvedValue({ chat: chat({ id: "chat-2", lead_id: null, name: "خالد", summary: null, stage: null, next_step: null }) });
    render(withAuth(owner(), <InboxWaiting refreshToken={0} onOpenLead={() => {}} onChanged={() => {}} />));
    const rows = within(await screen.findByTestId("crm-inbox-waiting")).getAllByRole("listitem");

    await userEvent.setup().click(within(rows[1]!).getByRole("button", { name: /خالد/ }));

    const thread = await screen.findByTestId("crm-chat-thread");
    expect(thread).toHaveTextContent("كم سعر الشهر؟");
    expect(thread).toHaveTextContent("[رسالة صوتية]");
  });

  it("says nothing when nobody waits and every line is up, and warns when a line dropped", async () => {
    vi.mocked(getInbox).mockResolvedValue(home({ waiting: [] }));
    const { unmount } = render(withAuth(owner(), <InboxWaiting refreshToken={0} onOpenLead={() => {}} onChanged={() => {}} />));
    await waitFor(() => expect(getInbox).toHaveBeenCalled());
    expect(screen.queryByTestId("crm-inbox-waiting")).toBeNull();
    unmount();

    vi.mocked(getInbox).mockResolvedValue(home({ waiting: [], lines: [{ ...home().lines[0]!, status: "DISCONNECTED" }] }));
    render(withAuth(owner(), <InboxWaiting refreshToken={1} onOpenLead={() => {}} onChanged={() => {}} />));
    expect(await screen.findByRole("alert")).toHaveTextContent("خط «خط أسماء» مفصول");
  });
});

describe("The WhatsApp conversation on a lead's card", () => {
  it("shows the summary, the next step and the wait, and the words only when asked", async () => {
    vi.mocked(getLeadChats).mockResolvedValue({ chats: [chat()] });
    const changed = vi.fn();
    render(withAuth(owner(), <LeadChats leadId="lead-1" refreshToken={0} canManage onChanged={changed} />));

    const card = await screen.findByTestId("crm-lead-chat");
    expect(card).toHaveTextContent("محادثة الواتساب · خط أسماء");
    expect(card).toHaveTextContent("ينتظر الرد منذ 25 دقيقة");
    expect(card).toHaveTextContent("تسأل عن سعر الشهر وقيل لها 800.");
    expect(card).toHaveTextContent("نقاش التفاصيل");
    expect(card).toHaveTextContent("الخطوة التالية: ترسل لها مواعيد المعلمات");
    expect(card).toHaveTextContent("2026-05-16");
    expect(screen.queryByTestId("crm-chat-thread")).toBeNull();

    const user = userEvent.setup();
    await user.click(within(card).getByRole("button", { name: "عرض آخر الرسائل (3)" }));
    expect(screen.getByTestId("crm-chat-thread")).toHaveTextContent("الشهر ب 800 جنيه");

    await user.click(within(card).getByRole("button", { name: "لا يحتاج ردًا" }));
    expect(settleInboxChat).toHaveBeenCalledWith("chat-1");
    await waitFor(() => expect(changed).toHaveBeenCalled());
  });

  it("shows nothing for a lead with no conversation, and no settle button to a reader", async () => {
    vi.mocked(getLeadChats).mockResolvedValue({ chats: [] });
    const { unmount } = render(withAuth(owner(), <LeadChats leadId="lead-9" refreshToken={0} canManage onChanged={() => {}} />));
    await waitFor(() => expect(getLeadChats).toHaveBeenCalledWith("lead-9"));
    expect(screen.queryByTestId("crm-lead-chat")).toBeNull();
    unmount();

    vi.mocked(getLeadChats).mockResolvedValue({ chats: [chat()] });
    render(withAuth(owner(), <LeadChats leadId="lead-1" refreshToken={0} canManage={false} onChanged={() => {}} />));
    await screen.findByTestId("crm-lead-chat");
    expect(screen.queryByRole("button", { name: "لا يحتاج ردًا" })).toBeNull();
  });
});

describe("Setting up the sales lines", () => {
  it("adds a line for a rep and her section", async () => {
    vi.mocked(getInbox).mockResolvedValue(home({ lines: [], waiting: [] }));
    vi.mocked(createInboxLine).mockResolvedValue({ id: "line-2" });
    const saved = vi.fn();
    render(withAuth(owner(), <InboxSettings workspace={workspace} onSaved={saved} />));
    const user = userEvent.setup();

    await user.click(await screen.findByRole("button", { name: "إضافة خط" }));
    const form = within(screen.getByRole("group", { name: "إضافة خط" }));
    await user.type(form.getByLabelText("اسم الخط"), "خط مي");
    await user.selectOptions(form.getByLabelText("الموظف صاحب الرقم"), "u2");
    await user.selectOptions(form.getByLabelText("القسم"), "en");
    await user.click(form.getByRole("button", { name: "حفظ الخط" }));

    expect(createInboxLine).toHaveBeenCalledWith({ name: "خط مي", department: "en", user_id: "u2" });
    await waitFor(() => expect(saved).toHaveBeenCalledWith("تم حفظ الخط."));
  });

  it("shows the QR for a line that is not linked, and says so once the phone has scanned it", async () => {
    vi.mocked(getInbox).mockResolvedValue(home({ lines: [{ ...home().lines[0]!, status: "NEW", phone: null }], waiting: [] }));
    vi.mocked(connectInboxLine).mockResolvedValue({ state: "qr", qr: "data:image/png;base64,QR", phone: null });
    vi.mocked(getInboxLineStatus).mockResolvedValue({ state: "connected", qr: null, phone: "+201000000099" });
    const saved = vi.fn();
    render(withAuth(owner(), <InboxSettings workspace={workspace} onSaved={saved} />));
    const line = within(await screen.findByRole("group", { name: "خط أسماء" }));
    expect(line.getByText("لم يُربط بعد")).toBeInTheDocument();

    await userEvent.setup().click(line.getByRole("button", { name: "ربط الرقم" }));

    expect(connectInboxLine).toHaveBeenCalledWith("line-1");
    expect(await line.findByAltText("كود الربط")).toHaveAttribute("src", "data:image/png;base64,QR");
    await waitFor(() => expect(saved).toHaveBeenCalledWith("تم ربط الرقم، والنظام يقرأ رسائله من الآن."), { timeout: 5000 });
    expect(screen.queryByAltText("كود الربط")).toBeNull();
  });

  it("saves the desk's choices, and refuses a last alert that is not after the first", async () => {
    vi.mocked(saveInboxSettings).mockImplementation(async (settings) => ({ settings }));
    const saved = vi.fn();
    render(withAuth(owner(), <InboxSettings workspace={workspace} onSaved={saved} />));
    const user = userEvent.setup();
    const first = await screen.findByLabelText("أول تنبيه بعد (دقيقة)");

    await user.clear(first);
    await user.type(first, "90");
    await user.click(screen.getByRole("button", { name: "حفظ الإعدادات" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("التنبيه الأخير يجب أن يكون بعد الأول.");
    expect(saveInboxSettings).not.toHaveBeenCalled();

    await user.clear(first);
    await user.type(first, "10");
    await user.click(screen.getByLabelText(/المساعد الذكي يقرأ المحادثة/));
    await user.click(screen.getByRole("button", { name: "حفظ الإعدادات" }));

    await waitFor(() => expect(saveInboxSettings).toHaveBeenCalledWith(expect.objectContaining({ reply_minutes: 10, escalate_minutes: 60, ai: false })));
    expect(saved).toHaveBeenCalledWith("تم حفظ إعدادات الخطوط.");
  });

  it("removes a line only after a second press, and says what goes with it", async () => {
    vi.mocked(deleteInboxLine).mockResolvedValue({ ok: true });
    render(withAuth(owner(), <InboxSettings workspace={workspace} onSaved={() => {}} />));
    const line = within(await screen.findByRole("group", { name: "خط أسماء" }));
    const user = userEvent.setup();

    await user.click(line.getByRole("button", { name: "حذف الخط" }));
    expect(deleteInboxLine).not.toHaveBeenCalled();
    expect(line.getByText(/تُحذف رسائله المحفوظة/)).toBeInTheDocument();
    await user.click(line.getByRole("button", { name: "تأكيد الحذف" }));

    expect(deleteInboxLine).toHaveBeenCalledWith("line-1");
  });

  it("leaves the numbers and the alerts to the WhatsApp page where the academy has the desks", async () => {
    vi.mocked(updateInboxLine).mockResolvedValue({ ok: true });
    vi.mocked(saveInboxSettings).mockImplementation(async (settings) => ({ settings }));
    const saved = vi.fn();
    const boss = makeSession("ACADEMY_OWNER", { permissions: ["crm.read", "crm.manage"], capabilities: ["crm", "crm_inbox", "whatsapp.desks"] });
    render(withAuth(boss, <InboxSettings workspace={workspace} onSaved={saved} />));
    const user = userEvent.setup();

    expect(within(await screen.findByTestId("crm-inbox-on-whatsapp")).getByRole("link")).toHaveAttribute("href", "/whatsapp");
    expect(screen.queryByRole("button", { name: "إضافة خط" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "حذف الخط" })).not.toBeInTheDocument();
    expect(screen.queryByLabelText("أول تنبيه بعد (دقيقة)")).not.toBeInTheDocument();

    // Whose number it is, and which section it sells for, are still said here.
    const line = within(screen.getByRole("group", { name: "خط أسماء" }));
    await user.selectOptions(line.getByLabelText("الموظف صاحب الرقم"), "u2");
    await user.click(line.getByRole("button", { name: "حفظ الخط" }));
    expect(updateInboxLine).toHaveBeenCalledWith("line-1", { name: "خط أسماء", department: "en", user_id: "u2" });

    // What the page no longer shows goes back as it was.
    await user.click(screen.getByLabelText(/المساعد الذكي يقرأ المحادثة/));
    await user.click(screen.getByRole("button", { name: "حفظ الإعدادات" }));
    await waitFor(() => expect(saveInboxSettings).toHaveBeenCalledWith({ ...home().settings, ai: false }));
  });

  it("keeps the numbers here for a manager, who has no WhatsApp page of the desks", async () => {
    const manager = makeSession("MANAGER", { permissions: ["crm.read", "crm.manage"], capabilities: ["crm", "crm_inbox", "whatsapp.desks"] });
    render(withAuth(manager, <InboxSettings workspace={workspace} onSaved={() => {}} />));
    expect(await screen.findByRole("button", { name: "إضافة خط" })).toBeInTheDocument();
    expect(screen.queryByTestId("crm-inbox-on-whatsapp")).not.toBeInTheDocument();
  });
});
