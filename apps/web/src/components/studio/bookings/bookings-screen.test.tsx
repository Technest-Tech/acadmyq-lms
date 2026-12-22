import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError, type BookingForm, type BookingRequestRow } from "@/lib/api";
import enMessages from "../../../../messages/en.json";
import { TRAINER_PERMISSIONS } from "../testing";
import { filled, renderInStudio } from "../testing-ui";
import { StudioBookingsScreen } from "./bookings-screen";
import { bookingDetailFixture, bookingFixture, bookingFormFixture } from "./testing";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/lib/api", async (importActual) => ({
  ...(await importActual<typeof import("@/lib/api")>()),
  listBookingRequests: vi.fn(),
  getBookingSummary: vi.fn(),
  getBookingRequest: vi.fn(),
  updateBookingRequest: vi.fn(),
  deleteBookingRequest: vi.fn(),
  listBookingForms: vi.fn(),
  createBookingForm: vi.fn(),
  updateBookingForm: vi.fn(),
  deleteBookingForm: vi.fn(),
}));

import * as api from "@/lib/api";

const B = enMessages.studio.bookings;
const OLD = enMessages.bookings;
const C = enMessages.studio.courses;
const T = enMessages.studio.tools;
const OPEN = ["NEW", "CONTACTED", "CONFIRMED"];
const MANAGER = [...TRAINER_PERMISSIONS, "booking.read", "booking.manage"];

const ASKED = bookingFixture({
  id: "asked",
  full_name: "Test Visitor",
  course_title: "Grammar",
  // The small hours: a conversion to any other clock would move it to another day.
  preferred_date: "2026-12-20",
  preferred_time: "00:30",
});
const DONE = bookingFixture({ id: "done", full_name: "Other Visitor", status: "COMPLETED" });

function serve(rows: BookingRequestRow[], forms: BookingForm[] = [bookingFormFixture()]) {
  vi.mocked(api.listBookingRequests).mockImplementation(async (query) => {
    const f = (query?.filter ?? {}) as { status?: string; open?: string; form_id?: string };
    const found = rows.filter(
      (r) =>
        (f.status === undefined || r.status === f.status) &&
        (f.open === undefined || OPEN.includes(r.status)) &&
        (f.form_id === undefined || r.form_id === f.form_id) &&
        r.full_name.toLowerCase().includes((query?.search ?? "").toLowerCase()),
    );
    return { rows: found, total: found.length } as Awaited<
      ReturnType<typeof api.listBookingRequests>
    >;
  });
  const count = (status: string) => rows.filter((r) => r.status === status).length;
  vi.mocked(api.getBookingSummary).mockResolvedValue({
    stats: {
      total: rows.length,
      new: count("NEW"),
      contacted: count("CONTACTED"),
      confirmed: count("CONFIRMED"),
      completed: count("COMPLETED"),
      cancelled: count("CANCELLED"),
      open: rows.filter((r) => OPEN.includes(r.status)).length,
      this_month: 0,
    },
    forms: forms.length,
  });
  vi.mocked(api.listBookingForms).mockResolvedValue({ forms, site_url: "https://bright.example" });
}

const show = (options: Parameters<typeof renderInStudio>[1] = {}) =>
  renderInStudio(<StudioBookingsScreen />, { permissions: MANAGER, ...options });
const table = async () => within(await screen.findByTestId("studio-bookings-table"));

async function openRequest(user: ReturnType<typeof userEvent.setup>) {
  await user.click(
    (await table()).getByRole("button", { name: filled(B.openNamed, { name: "Test Visitor" }) }),
  );
  await screen.findByTestId("studio-booking-request");
  return within(screen.getByRole("dialog"));
}
async function toForms(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole("button", { name: OLD.view.forms }));
}

beforeEach(() => {
  vi.clearAllMocks();
  serve([ASKED, DONE]);
  vi.mocked(api.getBookingRequest).mockResolvedValue({
    request: bookingDetailFixture({ ...ASKED, message: "Mornings only", email: "v@example.test" }),
  });
  vi.mocked(api.updateBookingRequest).mockImplementation(async (_id, input) => ({
    ok: true,
    request: { ...ASKED, ...input },
  }));
});

describe("the studio's booking requests", () => {
  it("opens on what is still open, and shows the visitor's own day and hour", async () => {
    const user = userEvent.setup();
    show();
    const rows = (await table()).getAllByRole("row").slice(1);

    expect(rows).toHaveLength(1);
    expect(rows[0]).toHaveTextContent("Test Visitor");
    expect(rows[0]).toHaveTextContent("Grammar");
    expect(rows[0]).toHaveTextContent(/Dec 20/);
    expect(rows[0]).toHaveTextContent(/12:30\sAM/);
    expect(
      within(screen.getByTestId("studio-bookings-cards")).getAllByRole("listitem"),
    ).toHaveLength(1);

    await user.click(screen.getByRole("button", { name: `${OLD.filter.all} 2` }));
    expect(await (await table()).findByText("Other Visitor")).toBeInTheDocument();
  });

  it("gives every way to reach the visitor, and says when they wrote in the academy's time", async () => {
    const user = userEvent.setup();
    show();
    const dialog = await openRequest(user);

    expect(dialog.getByRole("link", { name: OLD.detail.whatsapp }).getAttribute("href")).toContain(
      "https://wa.me/201000000000?text=",
    );
    expect(dialog.getByRole("link", { name: "01000000000" })).toHaveAttribute(
      "href",
      "tel:01000000000",
    );
    expect(dialog.getByRole("link", { name: "v@example.test" })).toBeInTheDocument();
    expect(dialog.getByText("Mornings only")).toBeInTheDocument();
    // 22:30 UTC on the 10th is half past midnight on the 11th in Cairo.
    expect(dialog.getByText(/Dec 11, 2026/)).toBeInTheDocument();
  });

  it("moves a request along, and the sidebar's count is read again", async () => {
    const user = userEvent.setup();
    const refresh = vi.fn();
    show({ data: { refresh } });
    const dialog = await openRequest(user);
    await user.click(dialog.getByRole("button", { name: OLD.status.CONFIRMED }));

    expect(await dialog.findByText(OLD.alerts.statusSaved)).toBeInTheDocument();
    expect(api.updateBookingRequest).toHaveBeenCalledWith("asked", { status: "CONFIRMED" });
    expect(dialog.getByRole("button", { name: OLD.status.CONFIRMED })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(refresh).toHaveBeenCalled();
  });

  it("keeps a typed note when the window is closed by mistake, and saves it", async () => {
    const user = userEvent.setup();
    show();
    const dialog = await openRequest(user);
    await user.type(dialog.getByLabelText(B.request.note), "Tuesday at 7");
    await user.keyboard("{Escape}");

    expect(await dialog.findByTestId("unsaved-note")).toBeInTheDocument();
    await user.click(dialog.getByTestId("unsaved-keep"));
    await user.click(dialog.getByTestId("save-note"));
    await waitFor(() =>
      expect(api.updateBookingRequest).toHaveBeenCalledWith("asked", {
        staff_note: "Tuesday at 7",
      }),
    );
    expect(await dialog.findByText(OLD.alerts.noteSaved)).toBeInTheDocument();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("asks before deleting a request, and says so when it did not go", async () => {
    const user = userEvent.setup();
    vi.mocked(api.deleteBookingRequest)
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValue({ ok: true });
    show();
    const dialog = await openRequest(user);
    await user.click(dialog.getByRole("button", { name: B.request.delete }));
    expect(api.deleteBookingRequest).not.toHaveBeenCalled();
    await user.click(dialog.getByTestId("confirm-delete-request"));
    expect(await dialog.findByText(OLD.alerts.failed)).toBeInTheDocument();
    await user.click(dialog.getByTestId("confirm-delete-request"));

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getByTestId("studio-bookings-alert")).toHaveTextContent(
      OLD.alerts.requestDeleted,
    );
  });

  it("tells a request that did not load from one that is loading", async () => {
    const user = userEvent.setup();
    vi.mocked(api.getBookingRequest).mockRejectedValueOnce(new Error("offline"));
    show();
    await user.click(
      (await table()).getByRole("button", { name: filled(B.openNamed, { name: "Test Visitor" }) }),
    );
    await user.click(within(await screen.findByTestId("request-failed")).getByRole("button"));
    expect(await screen.findByTestId("studio-booking-request")).toBeInTheDocument();
  });

  it("offers to try again when the requests do not load", async () => {
    const user = userEvent.setup();
    vi.mocked(api.listBookingRequests).mockRejectedValueOnce(new Error("offline"));
    show();
    await user.click(
      within(await screen.findByTestId("studio-bookings-failed")).getByRole("button"),
    );
    expect(await screen.findByTestId("studio-bookings-table")).toBeInTheDocument();
  });

  it("tells no open requests from no requests at all", async () => {
    const user = userEvent.setup();
    serve([DONE]);
    const first = show();
    expect(await screen.findByText(B.emptyOpen)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: T.showAll }));
    expect(await (await table()).findByText("Other Visitor")).toBeInTheDocument();
    first.unmount();

    serve([]);
    show();
    expect(await screen.findByText(B.empty)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: B.toForms }));
    expect(await screen.findByTestId("studio-forms")).toBeInTheDocument();
  });

  it("only reads for a viewer, and asks the server for nothing without the permission", async () => {
    const user = userEvent.setup();
    const reader = show({ permissions: ["booking.read"] });
    const dialog = await openRequest(user);
    expect(dialog.getByRole("button", { name: OLD.status.CONTACTED })).toBeDisabled();
    expect(dialog.queryByRole("button", { name: B.request.delete })).toBeNull();
    expect(dialog.getByLabelText(B.request.note)).toBeDisabled();
    expect(screen.queryByTestId("studio-create-form")).toBeNull();
    reader.unmount();

    vi.clearAllMocks();
    show({ permissions: ["course.read"] });
    expect(screen.getByText(OLD.noAccess)).toBeInTheDocument();
    expect(api.listBookingRequests).not.toHaveBeenCalled();
    expect(api.listBookingForms).not.toHaveBeenCalled();
  });
});

describe("the studio's booking forms", () => {
  it("starts with making the first form, from a ready one", async () => {
    const user = userEvent.setup();
    serve([], []);
    vi.mocked(api.createBookingForm).mockResolvedValue({ form: bookingFormFixture() });
    show();
    await user.click(
      await screen.findByRole("button", { name: new RegExp(B.presets.course.title) }),
    );
    const dialog = within(await screen.findByRole("dialog"));
    expect(dialog.getByLabelText(B.editor.name)).toHaveValue(B.presets.course.title);
    await user.click(dialog.getByTestId("save-booking-form"));

    await waitFor(() =>
      expect(api.createBookingForm).toHaveBeenCalledWith(
        expect.objectContaining({
          title: B.presets.course.title,
          slug: "book-a-course",
          ask_course: true,
          ask_date: false,
          status: "ACTIVE",
        }),
      ),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("shows what a form asks and where it is, and copies its link", async () => {
    const user = userEvent.setup();
    show();
    await toForms(user);
    const card = within(await screen.findByTestId("studio-forms"));
    expect(card.getByText(B.placedBoth)).toBeInTheDocument();
    expect(card.getByText(OLD.forms.asks.date)).toBeInTheDocument();
    await user.click(
      card.getByRole("button", { name: filled(T.copyLink, { title: "Book a consultation" }) }),
    );
    expect(await navigator.clipboard.readText()).toBe("https://bright.example/book/consultation");
  });

  it("warns about the old link, says when an address is taken, and asks before throwing changes away", async () => {
    const user = userEvent.setup();
    vi.mocked(api.updateBookingForm).mockRejectedValue(
      new ApiError(422, "Another form already uses this address.", {
        errors: { slug: ["Another form already uses this address."] },
      }),
    );
    show();
    await toForms(user);
    await user.click(
      await screen.findByRole("button", {
        name: filled(C.editNamed, { title: "Book a consultation" }),
      }),
    );
    const dialog = within(await screen.findByRole("dialog"));
    expect(dialog.getByTestId("save-booking-form")).toBeDisabled();
    const slug = dialog.getByLabelText(B.editor.slug);
    await user.type(slug, "-");
    expect(dialog.getByText(B.editor.slugInvalid)).toBeInTheDocument();
    expect(dialog.getByTestId("save-booking-form")).toBeDisabled();
    await user.type(slug, "two");
    expect(dialog.getByText(B.editor.slugWarning)).toBeInTheDocument();
    await user.click(dialog.getByTestId("save-booking-form"));
    expect(await dialog.findByText(B.editor.slugTaken)).toBeInTheDocument();

    await user.click(dialog.getByRole("button", { name: OLD.cancel }));
    expect(await dialog.findByTestId("unsaved-note")).toBeInTheDocument();
    await user.click(dialog.getByTestId("unsaved-discard"));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("says a question without answers will not show", async () => {
    const user = userEvent.setup();
    show();
    await user.click(await screen.findByTestId("studio-create-form"));
    const dialog = within(await screen.findByRole("dialog"));
    await user.type(dialog.getByLabelText(B.editor.question), "Kind");
    expect(dialog.getByText(B.editor.needsChoices)).toBeInTheDocument();
    await user.click(dialog.getByRole("button", { name: OLD.editor.addChoice }));
    await user.type(dialog.getByLabelText(`${B.editor.choices} 1`), "Online");
    expect(dialog.queryByText(B.editor.needsChoices)).toBeNull();
  });

  it("hides a form and deletes one only after a question", async () => {
    const user = userEvent.setup();
    vi.mocked(api.updateBookingForm).mockResolvedValue({ form: bookingFormFixture() });
    vi.mocked(api.deleteBookingForm).mockResolvedValue({ ok: true });
    show();
    await toForms(user);
    const menu = async () => {
      await user.click(
        await screen.findByRole("button", {
          name: filled(C.menu, { title: "Book a consultation" }),
        }),
      );
      return within(await screen.findByRole("menu"));
    };
    await user.click((await menu()).getByRole("menuitem", { name: OLD.forms.hide }));
    await waitFor(() =>
      expect(api.updateBookingForm).toHaveBeenCalledWith("f1", { status: "HIDDEN" }),
    );
    await user.click((await menu()).getByRole("menuitem", { name: B.deleteForm }));
    const dialog = within(await screen.findByRole("dialog"));
    expect(dialog.getByText(new RegExp(B.deleteFormBody))).toBeInTheDocument();
    expect(api.deleteBookingForm).not.toHaveBeenCalled();
    await user.click(dialog.getByRole("button", { name: B.deleteForm }));
    await waitFor(() => expect(api.deleteBookingForm).toHaveBeenCalledWith("f1"));
  });

  it("does not say there are no forms when they could not be read", async () => {
    const user = userEvent.setup();
    vi.mocked(api.listBookingForms).mockRejectedValueOnce(new Error("offline"));
    show();
    await toForms(user);
    await user.click(within(await screen.findByTestId("studio-forms-failed")).getByRole("button"));
    expect(await screen.findByTestId("studio-forms")).toBeInTheDocument();
  });

  it("shows every request one form brought", async () => {
    const user = userEvent.setup();
    show();
    await toForms(user);
    await user.click(
      within(await screen.findByTestId("studio-forms")).getByRole("button", {
        name: /1 request/,
      }),
    );
    expect(await (await table()).findByText("Other Visitor")).toBeInTheDocument();
    expect(vi.mocked(api.listBookingRequests).mock.lastCall![0]!.filter).toEqual({ form_id: "f1" });
  });
});
