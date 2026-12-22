import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError, type Coupon } from "@/lib/api";
import enMessages from "../../../../messages/en.json";
import { codeCourseFixture } from "../codes/testing";
import { filled, renderInStudio } from "../testing-ui";
import { StudioCouponsScreen } from "./coupons-screen";

// The studio's coupons: whether one works is the server's word, a change never touches the code, and
// a coupon is offered on priced courses only.

vi.mock("next/link", () => ({
  default: ({ children, href, ...rest }: { children: React.ReactNode; href: string }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

vi.mock("@/lib/api", async (importActual) => ({
  ...(await importActual<typeof import("@/lib/api")>()),
  listCoupons: vi.fn(),
  listCourses: vi.fn(),
  createCoupon: vi.fn(),
  updateCoupon: vi.fn(),
  deleteCoupon: vi.fn(),
}));

import * as api from "@/lib/api";

const C = enMessages.studio.coupons;

const coupon = (patch: Partial<Coupon> = {}): Coupon => ({
  id: "k1",
  code: "RAMADAN20",
  kind: "PERCENT",
  value: 20,
  course_id: null,
  course_title: null,
  ends_at: null,
  max_uses: null,
  uses: 3,
  is_active: true,
  state: "active",
  created_at: "2026-12-22T10:00:00Z",
  ...patch,
});

const serve = (coupons: Coupon[]) => vi.mocked(api.listCoupons).mockResolvedValue({ coupons, currency: "EGP" });
const table = () => screen.getByTestId("studio-coupons-table");
const open = async (coupons: Coupon[]) => {
  serve(coupons);
  renderInStudio(<StudioCouponsScreen />);
  await screen.findByTestId("studio-coupons-table");
  return userEvent.setup();
};
const field = (label: string) => within(screen.getByRole("dialog")).queryByLabelText(new RegExp(`^${label}`));
const fill = (label: string, value: string) => fireEvent.change(field(label)!, { target: { value } });
const press = (user: ReturnType<typeof userEvent.setup>, code: string, item: string) =>
  user
    .click(within(table()).getByRole("button", { name: filled(C.options, { code }) }))
    .then(() => screen.findByRole("menuitem", { name: item }))
    .then((row) => user.click(row));

beforeEach(() => {
  vi.clearAllMocks();
  serve([]);
  vi.mocked(api.listCourses).mockResolvedValue({
    rows: [codeCourseFixture(), codeCourseFixture({ id: "c2", title: "Free taster", price_minor: 0, is_free: true })],
    total: 2,
    page: 1,
    pageSize: 100,
  } as never);
  vi.mocked(api.createCoupon).mockResolvedValue({ coupon: coupon() });
  vi.mocked(api.updateCoupon).mockResolvedValue({ coupon: coupon() });
  vi.mocked(api.deleteCoupon).mockResolvedValue({ ok: true });
});

describe("the studio's coupons", () => {
  it("shows what each one takes off, where, how often it was used, and whether it works", async () => {
    await open([
      coupon(),
      coupon({ id: "k2", code: "FIFTY", kind: "AMOUNT", value: 5_000, course_id: "c1", course_title: "Tajweed basics", max_uses: 10, uses: 10, state: "used" }),
      coupon({ id: "k3", code: "OLD", ends_at: "2026-01-15T21:59:59Z", state: "expired" }),
    ]);

    const rows = within(table()).getAllByRole("row").slice(1);
    expect(rows[0]).toHaveTextContent("20%");
    expect(rows[0]).toHaveTextContent(C.allCourses);
    expect(rows[0]).toHaveTextContent(C.state.active);
    expect(rows[1]).toHaveTextContent("50");
    expect(rows[1]).toHaveTextContent("Tajweed basics");
    expect(rows[1]).toHaveTextContent("10 of 10");
    expect(rows[1]).toHaveTextContent(C.state.used);
    // The last day as the academy's own calendar has it.
    expect(rows[2]).toHaveTextContent("Jan 15, 2026");
    expect(rows[2]).toHaveTextContent(C.state.expired);
  });

  it("makes a percentage coupon for one priced course, with a last day and a limit", async () => {
    serve([]);
    renderInStudio(<StudioCouponsScreen />);
    const user = userEvent.setup();
    await user.click(await screen.findByTestId("studio-coupons-create"));
    const submit = screen.getByTestId("studio-coupon-submit");
    expect(submit).toBeDisabled();
    expect(screen.queryByRole("option", { name: "Free taster" })).not.toBeInTheDocument();

    fill(C.form.code, "eid 25");
    expect(screen.getByDisplayValue("EID25")).toBeInTheDocument();
    fill("Discount \\(%\\)", "120");
    expect(submit).toBeDisabled();
    fill("Discount \\(%\\)", "25");
    fill(C.form.course, "c1");
    fill("Last day", "2027-01-31");
    fill("Most times", "50");
    await user.click(submit);

    expect(api.createCoupon).toHaveBeenCalledWith({
      code: "EID25",
      kind: "PERCENT",
      value: 25,
      course_id: "c1",
      ends_at: "2027-01-31",
      max_uses: 50,
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(api.listCoupons).toHaveBeenCalledTimes(2);
  });

  it("sends an amount in minor units", async () => {
    const user = await open([coupon()]);
    await user.click(screen.getByTestId("studio-coupons-create"));
    fill(C.form.code, "FIFTY");
    await user.click(screen.getByRole("button", { name: C.form.amount }));
    fill("Discount \\(Egyptian", "49.5");
    await user.click(screen.getByTestId("studio-coupon-submit"));
    expect(api.createCoupon).toHaveBeenCalledWith(expect.objectContaining({ kind: "AMOUNT", value: 4_950, course_id: null, max_uses: null }));
  });

  it("keeps the window open and says so when the code is taken", async () => {
    vi.mocked(api.createCoupon).mockRejectedValue(new ApiError(422, "taken", { code: "coupon_code_taken" }));
    const user = await open([coupon()]);
    await user.click(screen.getByTestId("studio-coupons-create"));
    fill(C.form.code, "RAMADAN20");
    fill("Discount \\(%\\)", "20");
    await user.click(screen.getByTestId("studio-coupon-submit"));
    expect(await screen.findByText(enMessages.courses.alerts.couponCodeTaken)).toBeInTheDocument();
    expect(screen.getByDisplayValue("RAMADAN20")).toBeInTheDocument();
  });

  it("changes one without offering its code, and leaves its last moment alone when the day was not touched", async () => {
    const user = await open([coupon({ ends_at: "2027-01-31T21:59:59Z", max_uses: 50 })]);
    await press(user, "RAMADAN20", C.edit);
    expect(field(C.form.code)).toBeNull();
    expect(field("Last day")).toHaveValue("2027-01-31");
    fill("Discount \\(%\\)", "30");
    await user.click(screen.getByTestId("studio-coupon-submit"));
    expect(api.updateCoupon).toHaveBeenCalledWith("k1", { kind: "PERCENT", value: 30, course_id: null, max_uses: 50 });
  });

  it("switches one off, and deletes only after asking", async () => {
    const user = await open([coupon()]);
    await press(user, "RAMADAN20", C.switchOff);
    expect(api.updateCoupon).toHaveBeenCalledWith("k1", { is_active: false });

    await press(user, "RAMADAN20", C.delete);
    expect(api.deleteCoupon).not.toHaveBeenCalled();
    await user.click(await screen.findByTestId("studio-coupons-confirm-delete"));
    expect(api.deleteCoupon).toHaveBeenCalledWith("k1");
  });

  it("asks the server nothing for someone who may not manage coupons", () => {
    renderInStudio(<StudioCouponsScreen />, { permissions: ["course.read"] });
    expect(screen.getByText(enMessages.studio.overview.noAccess)).toBeInTheDocument();
    expect(api.listCoupons).not.toHaveBeenCalled();
  });
});
