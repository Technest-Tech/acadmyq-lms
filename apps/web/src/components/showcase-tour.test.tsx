import { render, screen, fireEvent } from "@testing-library/react";
import { afterEach, beforeEach, describe, it, expect, vi } from "vitest";
import { NextIntlClientProvider } from "next-intl";
import { ShowcaseTour } from "./showcase-tour";

let path = "/dashboard";
const push = vi.fn();
vi.mock("next/navigation", () => ({
  usePathname: () => path,
  useRouter: () => ({ push, replace: push }),
}));
const quran = {
  students: "/students",
  schedule: "/groups/lessons",
  calendarCentre: "/calendar",
  attendance: "/attendance",
  payroll: "/payroll",
  teacherQuality: "/teacher-quality",
  invoices: "/invoices",
};
const centre = {
  groupsAll: "/groups",
  schedule: "/groups/lessons",
  groupsPayments: "/groups/payments",
  accountingArrears: "/accounting/arrears",
};
function view(
  links: Record<string, string> = quran,
  id = "example",
  locale = "ar",
) {
  return (
    <NextIntlClientProvider locale={locale} messages={{}}>
      <ShowcaseTour links={links} academyId={id} centre={links === centre} />
    </NextIntlClientProvider>
  );
}
beforeEach(() => {
  path = "/dashboard";
  push.mockClear();
  sessionStorage.clear();
});
afterEach(() => vi.restoreAllMocks());
const click = (name: string) =>
  fireEvent.click(screen.getByRole("button", { name }));
describe("showcase tour", () => {
  it("skips in place, remembers the decision only for this academy and restarts", () => {
    const first = render(view());
    click("تخطّي الجولة");
    first.unmount();
    const second = render(view());
    expect(push).not.toHaveBeenCalled();
    click("إعادة الجولة");
    click("تخطّي الجولة");
    second.unmount();
    render(view(quran, "another"));
    expect(screen.getByText("ابدأ الجولة")).toBeVisible();
  });
  it("uses resolved links, follows history and lets visitors leave a tour", () => {
    const { rerender } = render(view());
    click("ابدأ الجولة");
    click("التالي");
    expect(push).toHaveBeenLastCalledWith("/students");
    path = "/students/1";
    rerender(view());
    expect(screen.getByText(/افتح صف/)).toBeVisible();
    click("التالي");
    // The calendar, where one-to-one lessons are, never the empty groups' board.
    expect(push).toHaveBeenLastCalledWith("/calendar");
    path = "/calendar";
    rerender(view());
    click("السابق");
    expect(push).toHaveBeenLastCalledWith("/students");
    path = "/settings";
    rerender(view());
    expect(screen.getByText("إعادة الجولة")).toBeVisible();
    expect(push).toHaveBeenCalledTimes(3);
  });
  it("shows only enabled centre tasks and finishes without a redirect", () => {
    const { rerender } = render(view(centre, "centre", "en"));
    click("Start tour");
    expect(screen.queryByText("Payroll")).toBeNull();
    click("Group payments");
    expect(push).toHaveBeenCalledWith("/groups/payments");
    path = "/groups/payments";
    rerender(view(centre, "centre", "en"));
    click("Next");
    expect(push).toHaveBeenLastCalledWith("/accounting/arrears");
    path = "/accounting/arrears";
    rerender(view(centre, "centre", "en"));
    click("Done");
    expect(push).toHaveBeenCalledTimes(2);
    expect(screen.getByText("Restart tour")).toBeVisible();
  });
  it("works when browser storage is blocked", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw Error();
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw Error();
    });
    render(view());
    click("ابدأ الجولة");
    click("تخطّي الجولة");
    expect(screen.getByText("إعادة الجولة")).toBeVisible();
  });
});
