import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { makeSession, withAuth } from "@/test/auth";
import {
  listSalesGroups,
  organiseSales,
  sendSalesReminder,
  type SalesWorkspace,
} from "@/lib/api";
import { LeadForm } from "./lead-form";
import { TeamSettings } from "./team-settings";

vi.mock("@/lib/api", async (original) => ({
  ...(await original<typeof import("@/lib/api")>()),
  listSalesGroups: vi.fn(),
  organiseSales: vi.fn(),
  sendSalesReminder: vi.fn(),
  listSpecializations: async () => ({ specializations: [] }),
  createLead: vi.fn(async () => ({ leadId: "new" })),
}));

const workspace: SalesWorkspace = {
  team: { u1: "منى", u2: "سارة" },
  delays: { before: 60, after: 30, payment: 1440, retry: 1440 },
  departments: [
    {
      code: "fr",
      name: "القسم الفرنسي",
      members: ["u1"],
      group_jid: "111-1@g.us",
      group_name: "Sales FR",
    },
  ],
  my_departments: null,
  reminders: {
    enabled: false,
    times: ["09:00"],
    group_jid: null,
    group_name: null,
  },
};
const owner = () =>
  makeSession("ACADEMY_OWNER", {
    permissions: ["crm.read", "crm.manage"],
    capabilities: ["crm"],
  });

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(listSalesGroups).mockResolvedValue({
    groups: [
      { id: "111-1@g.us", subject: "Sales FR", size: 4 },
      { id: "222-2@g.us", subject: "Sales EN", size: 3 },
    ],
  });
  vi.mocked(organiseSales).mockResolvedValue({
    departments: [],
    reminders: workspace.reminders!,
  });
});

describe("Sales sections and the WhatsApp reminder", () => {
  it("adds a section with its people and group, switches the reminder on, and saves both at once", async () => {
    const saved = vi.fn();
    render(
      withAuth(owner(), <TeamSettings workspace={workspace} onSaved={saved} />),
    );
    const user = userEvent.setup();
    await screen.findAllByRole("option", { name: "Sales EN" });

    await user.click(screen.getByLabelText("تفعيل التذكير"));
    await user.click(screen.getByRole("button", { name: "إضافة قسم" }));
    const added = within(screen.getAllByRole("group")[1]!);
    await user.type(added.getByLabelText("اسم القسم"), "القسم الإنجليزي");
    await user.type(added.getByLabelText("كود اللغة"), "EN");
    await user.click(added.getByLabelText("سارة"));
    await user.selectOptions(
      added.getByLabelText("جروب واتساب القسم"),
      "222-2@g.us",
    );

    // Not saved yet: "send now" would read the old set-up.
    expect(
      screen.getByRole("button", { name: "إرسال التذكير الآن" }),
    ).toBeDisabled();
    // The last section's commission, typed in whole units and saved in minor units.
    const fields = screen.getAllByLabelText("عمولة الموظف عن كل عميل يدفع");
    await user.type(fields[fields.length - 1]!, "150");
    await user.click(screen.getByRole("button", { name: "حفظ التعديلات" }));

    await waitFor(() => expect(saved).toHaveBeenCalled());
    expect(organiseSales).toHaveBeenCalledWith({
      commission_minor: null,
      departments: [
        {
          code: "fr",
          name: "القسم الفرنسي",
          members: ["u1"],
          group_jid: "111-1@g.us",
          group_name: "Sales FR",
          commission_minor: null,
        },
        {
          code: "en",
          name: "القسم الإنجليزي",
          members: ["u2"],
          group_jid: "222-2@g.us",
          group_name: "Sales EN",
          commission_minor: 15000,
        },
      ],
      reminders: {
        enabled: true,
        times: ["09:00"],
        group_jid: null,
        group_name: null,
      },
    });
  });

  it("refuses two sections with one code, and says what a send-now did", async () => {
    vi.mocked(sendSalesReminder).mockResolvedValue({
      sent: 1,
      groups: 1,
      leads: 4,
      error: null,
    });
    render(
      withAuth(
        owner(),
        <TeamSettings workspace={workspace} onSaved={() => {}} />,
      ),
    );
    const user = userEvent.setup();

    await user.click(
      screen.getByRole("button", { name: "إرسال التذكير الآن" }),
    );
    expect(await screen.findByRole("status")).toHaveTextContent("جروب واحد");
    expect(screen.getByRole("status")).toHaveTextContent("4");

    await user.click(screen.getByRole("button", { name: "إضافة قسم" }));
    const added = within(screen.getAllByRole("group")[1]!);
    await user.type(added.getByLabelText("اسم القسم"), "مكرر");
    await user.type(added.getByLabelText("كود اللغة"), "fr");
    await user.click(screen.getByRole("button", { name: "حفظ التعديلات" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("كودًا مختلفًا");
    expect(organiseSales).not.toHaveBeenCalled();
  });

  it("keeps the saved group selectable while WhatsApp is not connected", async () => {
    const { ApiError } = await import("@/lib/api");
    vi.mocked(listSalesGroups).mockRejectedValue(
      new ApiError(409, "not_connected"),
    );
    render(
      withAuth(
        owner(),
        <TeamSettings workspace={workspace} onSaved={() => {}} />,
      ),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent("غير متصل");
    expect(screen.getByLabelText("جروب واتساب القسم")).toHaveValue(
      "111-1@g.us",
    );
  });

  it("does not ask a rep with one section where a new lead goes", async () => {
    const { createLead } = await import("@/lib/api");
    const rep = {
      ...workspace,
      departments: [
        { code: "fr", name: "القسم الفرنسي" },
        { code: "en", name: "القسم الإنجليزي" },
      ],
      my_departments: ["fr"],
      reminders: null,
    };
    const { unmount } = render(
      withAuth(
        owner(),
        <LeadForm workspace={rep} onCreated={() => {}} onCancel={() => {}} />,
      ),
    );
    expect(screen.queryByLabelText("القسم")).not.toBeInTheDocument();
    unmount();

    // The manager is asked, and may leave it in no section.
    render(
      withAuth(
        owner(),
        <LeadForm
          workspace={{ ...rep, my_departments: null }}
          onCreated={() => {}}
          onCancel={() => {}}
        />,
      ),
    );
    const user = userEvent.setup();
    await user.type(screen.getByTestId("crm-form-name"), "Emily");
    await user.selectOptions(screen.getByLabelText("القسم"), "en");
    await user.click(screen.getByTestId("crm-form-save"));
    await waitFor(() =>
      expect(createLead).toHaveBeenCalledWith(
        expect.objectContaining({ full_name: "Emily", department: "en" }),
      ),
    );
  });
});
