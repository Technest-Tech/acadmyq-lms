import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AuthContext } from "@/components/auth-provider";
import { authValue, makeSession } from "@/test/auth";
import enMessages from "../../../../messages/en.json";
import { StudioDataContext, type StudioData } from "../studio-data";
import { dashboardFixture, STUDIO_CAPABILITIES, TRAINER_PERMISSIONS } from "../testing";
import { StudioCodesScreen } from "./codes-screen";
import { codeCourseFixture, codeFixture } from "./testing";

// The studio's access codes: a code is shown as valid only when a new learner could use it, and
// the codes just made are handed over in the same window.

vi.mock("next/link", () => ({
  default: ({ children, href, ...rest }: { children: React.ReactNode; href: string }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

vi.mock("@/lib/api", async (importActual) => ({
  ...(await importActual<typeof import("@/lib/api")>()),
  listCodes: vi.fn(),
  listCourses: vi.fn(),
  generateCodes: vi.fn(),
  updateCode: vi.fn(),
  deleteCode: vi.fn(),
}));

import * as api from "@/lib/api";

const C = enMessages.studio.codes;
const refresh = vi.fn();

function wrap(permissions = TRAINER_PERMISSIONS) {
  const session = makeSession("ACADEMY_OWNER", { permissions, capabilities: STUDIO_CAPABILITIES });
  session.academy = { name: "Bright", displayName: "Bright", logoUrl: null, timezone: "Africa/Cairo" };
  const data: StudioData = {
    dashboard: dashboardFixture(),
    dashboardSettled: true,
    pendingReceipts: 0,
    newBookings: 0,
    papersWaiting: 0,
    seesOrders: true,
    seesBookings: true,
    refresh,
  };
  return render(
    <NextIntlClientProvider locale="en" messages={enMessages}>
      <AuthContext.Provider value={authValue(session)}>
        <StudioDataContext.Provider value={data}>
          <StudioCodesScreen />
        </StudioDataContext.Provider>
      </AuthContext.Provider>
    </NextIntlClientProvider>,
  );
}

const courses = (rows = [codeCourseFixture()]) =>
  vi.mocked(api.listCourses).mockResolvedValue({ rows, total: rows.length, page: 1, pageSize: 100 } as never);
const table = () => screen.getByTestId("studio-codes-table");

const everyState = [
  codeFixture({ label: "Batch A", expires_at: "2099-01-15T21:59:59Z" }),
  codeFixture({ id: "k2", code: "AAAA-2222", max_redemptions: 5, redemptions_count: 5 }),
  codeFixture({ id: "k3", code: "BBBB-3333", expires_at: "2026-01-15T21:59:59Z" }),
  codeFixture({ id: "k4", code: "CCCC-4444", is_active: false, max_redemptions: null, redemptions_count: 7, course_titles: ["Fiqh"] }),
];

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(api.listCodes).mockResolvedValue({ codes: everyState });
  courses();
  vi.mocked(api.generateCodes).mockResolvedValue({ codes: [{ id: "n1", code: "NEWW-1111" }] });
  vi.mocked(api.updateCode).mockResolvedValue({ ok: true });
  vi.mocked(api.deleteCode).mockResolvedValue({ ok: true });
});

describe("the codes list", () => {
  it("shows what each code opens, how much is used, until when and where it stands, on both sizes of screen", async () => {
    wrap();
    for (const id of ["studio-codes-table", "studio-codes-cards"]) {
      const view = await screen.findByTestId(id);
      for (const text of ["K7F3-QD9M", "Batch A", "Tajweed basics", "0 of 1", "5 of 5", "7, no limit", C.noExpiry, C.state.active, C.state.used, C.state.expired, C.state.inactive]) {
        expect(view).toHaveTextContent(text);
      }
      // On the academy's clock, whatever the device says.
      expect(view.textContent?.replace(/\s/g, " ")).toContain("Jan 15, 2099, 11:59 PM");
    }
    expect(screen.getByText("Your codes have been used 12 times.")).toBeInTheDocument();
  });

  it("counts as valid only the codes a new learner could use", async () => {
    const user = userEvent.setup();
    wrap();
    await screen.findByTestId("studio-codes-table");
    const tabs = within(screen.getByRole("group", { name: C.tabs })).getAllByRole("button");
    expect(tabs.map((b) => b.textContent)).toEqual(["All 4", "Valid 1", "Not valid 3"]);

    await user.click(tabs[1]!);
    expect(within(table()).getAllByRole("row")).toHaveLength(2);
    expect(table()).toHaveTextContent("K7F3-QD9M");
  });

  it("finds a code by its course, and copies it", async () => {
    const user = userEvent.setup();
    const write = vi.spyOn(navigator.clipboard, "writeText");
    wrap();
    await screen.findByTestId("studio-codes-table");
    await user.type(screen.getByRole("searchbox", { name: C.search }), "fiqh");
    expect(within(table()).getAllByRole("row")).toHaveLength(2);

    await user.click(within(table()).getByRole("button", { name: "Copy code CCCC-4444" }));
    expect(write).toHaveBeenCalledWith("CCCC-4444");
    expect(within(table()).getByText(C.copied)).toBeInTheDocument();
  });

  it("switches a code off and another on, and says when it did not go through", async () => {
    const user = userEvent.setup();
    wrap();
    await user.click(within(await screen.findByTestId("studio-codes-table")).getByRole("button", { name: "Switch off code K7F3-QD9M" }));
    expect(api.updateCode).toHaveBeenLastCalledWith("k1", { is_active: false });
    await waitFor(() => expect(api.listCodes).toHaveBeenCalledTimes(2));

    vi.mocked(api.updateCode).mockRejectedValue(new Error("down"));
    await user.click(within(table()).getByRole("button", { name: "Switch on code CCCC-4444" }));
    expect(api.updateCode).toHaveBeenLastCalledWith("k4", { is_active: true });
    expect(await screen.findByText(enMessages.courses.alerts.failed)).toBeInTheDocument();
  });

  it("asks before deleting, and says those who used the code keep their courses", async () => {
    const user = userEvent.setup();
    wrap();
    await user.click(within(await screen.findByTestId("studio-codes-table")).getByRole("button", { name: "Delete code AAAA-2222" }));
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent("AAAA-2222");
    expect(dialog).toHaveTextContent(C.deleteUsed);
    expect(api.deleteCode).not.toHaveBeenCalled();

    await user.click(within(dialog).getByTestId("studio-codes-confirm-delete"));
    expect(api.deleteCode).toHaveBeenCalledWith("k2");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("still lists the codes for a role that cannot read the courses", async () => {
    vi.mocked(api.listCourses).mockRejectedValue(new Error("403"));
    wrap(["access_code.manage"]);
    expect(await screen.findByTestId("studio-codes-table")).toBeInTheDocument();
  });

  it("says the list could not be read, and tries again on request", async () => {
    vi.mocked(api.listCodes).mockRejectedValueOnce(new Error("down"));
    const user = userEvent.setup();
    wrap();
    await user.click(within(await screen.findByTestId("studio-codes-failed")).getByRole("button"));
    expect(await screen.findByTestId("studio-codes-table")).toBeInTheDocument();
    expect(screen.queryByText(enMessages.courses.alerts.failed)).toBeNull();
  });

  it("asks nothing for someone who may not manage codes", () => {
    wrap(["course.read"]);
    expect(api.listCodes).not.toHaveBeenCalled();
    expect(screen.getByText(enMessages.studio.overview.noAccess)).toBeInTheDocument();
  });
});

describe("a new trainer", () => {
  beforeEach(() => vi.mocked(api.listCodes).mockResolvedValue({ codes: [] }));

  it("is sent to make a course first when there is none", async () => {
    courses([]);
    wrap();
    expect(await screen.findByText(C.emptyNoCourses)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: enMessages.studio.next.publishAction })).toHaveAttribute("href", "/lms/courses");
    expect(screen.queryByTestId("studio-codes-create")).toBeNull();
  });

  it("is told what a code is for, and makes the first from there", async () => {
    const user = userEvent.setup();
    wrap();
    expect(await screen.findByText(C.emptyHint)).toBeInTheDocument();
    await user.click(screen.getByTestId("studio-codes-create"));
    expect(await screen.findByRole("dialog")).toHaveTextContent(C.form.courses);
  });
});

describe("creating codes", () => {
  async function open() {
    const user = userEvent.setup();
    wrap();
    await screen.findByTestId("studio-codes-table");
    await user.click(screen.getByTestId("studio-codes-create"));
    return { user, dialog: await screen.findByRole("dialog") };
  }

  it("opens on one code for one learner, and hands it over in the same window", async () => {
    const { user, dialog } = await open();
    expect(within(dialog).getByTestId("studio-codes-submit")).toBeDisabled();
    await user.click(within(dialog).getByRole("checkbox", { name: /Tajweed basics/ }));
    await user.click(within(dialog).getByTestId("studio-codes-submit"));

    expect(api.generateCodes).toHaveBeenCalledWith({ course_ids: ["c1"], count: 1, max_redemptions: 1, expires_at: null, label: null });
    expect(await screen.findByTestId("studio-codes-made")).toHaveTextContent("NEWW-1111");
    expect(screen.getByRole("dialog")).toHaveTextContent("Your code is ready");
    const write = vi.spyOn(navigator.clipboard, "writeText");
    await user.click(screen.getByTestId("studio-codes-copy-all"));
    expect(write).toHaveBeenCalledWith("NEWW-1111");
    // The list behind it was read again.
    expect(api.listCodes).toHaveBeenCalledTimes(2);
  });

  it("makes many at once, for a set number of learners, until a day, with a label", async () => {
    vi.mocked(api.generateCodes).mockResolvedValue({ codes: [{ id: "n1", code: "NEWW-1111" }, { id: "n2", code: "NEWW-2222" }] });
    const { user, dialog } = await open();
    await user.click(within(dialog).getByRole("checkbox", { name: /Tajweed basics/ }));
    const count = within(dialog).getByRole("spinbutton", { name: /Number of codes/ });
    await user.clear(count);
    expect(within(dialog).getByTestId("studio-codes-submit")).toBeDisabled();
    await user.type(count, "501");
    expect(within(dialog).getByTestId("studio-codes-submit")).toBeDisabled();
    await user.clear(count);
    await user.type(count, "2");

    await user.click(within(dialog).getByRole("button", { name: C.form.limited }));
    expect(within(dialog).getByTestId("studio-codes-submit")).toBeDisabled();
    await user.type(within(dialog).getByRole("spinbutton", { name: C.form.limit }), "25");
    await user.type(within(dialog).getByLabelText(/Last day to use it/), "2027-01-15");
    await user.type(within(dialog).getByRole("textbox", { name: C.form.label }), " Batch A ");
    await user.click(within(dialog).getByTestId("studio-codes-submit"));

    expect(api.generateCodes).toHaveBeenCalledWith({ course_ids: ["c1"], count: 2, max_redemptions: 25, expires_at: "2027-01-15", label: "Batch A" });
    const write = vi.spyOn(navigator.clipboard, "writeText");
    await user.click(await screen.findByTestId("studio-codes-copy-all"));
    expect(write).toHaveBeenCalledWith("NEWW-1111\nNEWW-2222");
  });

  it("says beside a course that it would refuse the code today", async () => {
    courses([codeCourseFixture({ code_enabled: false }), codeCourseFixture({ id: "c2", title: "Fiqh", status: "DRAFT" }), codeCourseFixture({ id: "c3", title: "Seerah" })]);
    const { dialog } = await open();
    expect(within(dialog).getByRole("checkbox", { name: `Tajweed basics${C.form.codesOff}` })).toBeEnabled();
    expect(within(dialog).getByRole("checkbox", { name: `Fiqh${C.form.notLive}` })).toBeEnabled();
    expect(within(dialog).getByRole("checkbox", { name: "Seerah" })).toBeEnabled();
  });

  it("keeps the form and says why when the codes were not made", async () => {
    vi.mocked(api.generateCodes).mockRejectedValue(new Error("No connection"));
    const { user, dialog } = await open();
    await user.click(within(dialog).getByRole("checkbox", { name: /Tajweed basics/ }));
    await user.click(within(dialog).getByTestId("studio-codes-submit"));
    expect(await within(dialog).findByText("No connection")).toBeInTheDocument();
    expect(within(dialog).getByRole("checkbox", { name: /Tajweed basics/ })).toBeChecked();
  });
});
