import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { makeSession, withAuth } from "@/test/auth";
import type { LeadRow } from "@/lib/api";
import { LeadDetail } from "./lead-detail";

const lead: LeadRow = {
  id: "l1",
  full_name: "Omar Ali",
  whatsapp_phone: "+201000000000",
  source: "WHATSAPP",
  interested_in: null,
  status: "NEW",
  lost_reason: null,
  follow_up_at: null,
  converted_student_id: null,
  created_at: "2026-10-20T10:00:00Z",
  trial_id: null,
  trial_status: null,
  trial_teacher_id: null,
  trial_teacher_name: null,
  trial_scheduled_at_utc: null,
  trial_duration_minutes: null,
  trial_notes: null,
};

const updateLead = vi.fn(() =>
  Promise.resolve({ ok: true, changed: [] as string[] }),
);

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  getLead: () => Promise.resolve({ lead, activities: [], today: "2026-10-26" }),
  listSpecializations: () => Promise.resolve({ specializations: [] }),
  updateLead: (...args: unknown[]) => updateLead(...(args as [])),
}));

function renderDetail(canManage: boolean, onDelete = vi.fn()) {
  render(
    withAuth(
      makeSession("ACADEMY_OWNER", {
        permissions: ["crm.read", ...(canManage ? ["crm.manage"] : [])],
      }),
      <LeadDetail
        leadId="l1"
        canManage={canManage}
        refreshToken={0}
        onChanged={() => {}}
        onMove={() => {}}
        onBookTrial={() => {}}
        onDelete={onDelete}
      />,
    ),
  );
  return onDelete;
}

describe("LeadDetail — delete from the lead itself", () => {
  it("offers delete to whoever manages leads, and hands the lead to the manager's confirm", async () => {
    const onDelete = renderDetail(true);

    await userEvent.click(
      await screen.findByRole("button", { name: "التفاصيل" }),
    );
    await userEvent.click(await screen.findByTestId("crm-detail-delete"));

    expect(onDelete).toHaveBeenCalledWith(
      expect.objectContaining({ id: "l1" }),
    );
  });

  it("hides it from a read-only role", async () => {
    renderDetail(false);

    await screen.findByText("Omar Ali");
    expect(screen.queryByTestId("crm-detail-delete")).toBeNull();
  });
});

describe("LeadDetail — edit after adding", () => {
  it("opens the lead's details prefilled and saves the corrections as an edit", async () => {
    renderDetail(true);

    await userEvent.click(await screen.findByTestId("crm-detail-edit"));
    const name = await screen.findByTestId("crm-form-name");
    expect(name).toHaveValue("Omar Ali");
    // The stored number is split back into country + local digits.
    expect(screen.getByTestId("crm-form-phone")).toHaveValue("1000000000");
    // The first-note box is for new leads only.
    expect(screen.queryByTestId("crm-form-note")).toBeNull();

    await userEvent.clear(name);
    await userEvent.type(name, "Omar Ali Hassan");
    await userEvent.selectOptions(screen.getByTestId("crm-source"), "FACEBOOK");
    await userEvent.click(screen.getByTestId("crm-form-save"));

    expect(updateLead).toHaveBeenCalledWith("l1", {
      full_name: "Omar Ali Hassan",
      // Untouched, so sent back exactly as stored.
      whatsapp_phone: "+201000000000",
      source: "FACEBOOK",
      interested_in: null,
      follow_up_at: null,
    });
    expect(await screen.findByTestId("crm-lead-detail")).toBeInTheDocument();
  });

  it("offers no edit on a read-only role", async () => {
    renderDetail(false);

    await screen.findByText("Omar Ali");
    expect(screen.queryByTestId("crm-detail-edit")).toBeNull();
  });
});
it("splits a pasted international WhatsApp number without duplicating its prefix", async () => {
  const user = userEvent.setup();
  renderDetail(true);
  await user.click(await screen.findByTestId("crm-detail-edit"));
  const phone = await screen.findByTestId("crm-form-phone");
  await user.click(phone);
  await user.paste("+٩٧١ ٥٠-١٢٣-٤٥٦٧");
  expect(phone).toHaveValue("501234567");
  await user.click(screen.getByTestId("crm-form-save"));
  expect(updateLead).toHaveBeenLastCalledWith(
    "l1",
    expect.objectContaining({ whatsapp_phone: "+971501234567" }),
  );
});
