import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import ar from "../../../../messages/ar.json";
import { company, member } from "../testing";
import { quietDay } from "../testing-answers";
import { openPanel } from "../testing-panel";
import { payMonths, payRows } from "./rules";
import { TeamScreen } from "./team-screen";

// «الفريق والرواتب»: alone or as a team, and a record of what each person was paid.

vi.mock("next/navigation", () => {
  const router = { push: vi.fn(), replace: vi.fn(), refresh: vi.fn() };
  const params = new URLSearchParams();
  return { useRouter: () => router, usePathname: () => "/admin/team", useSearchParams: () => params };
});
vi.mock("@/lib/api", async (actual) => (await import("../testing")).offline(await actual<typeof import("@/lib/api")>()));
vi.mock("@/lib/sales-api", async (actual) => (await import("../testing")).offline(await actual<typeof import("@/lib/sales-api")>()));
vi.mock("@/lib/company-api", async (actual) => (await import("../testing")).offline(await actual<typeof import("@/lib/company-api")>()));
vi.mock("@/lib/support-api", async (actual) => (await import("../testing")).offline(await actual<typeof import("@/lib/support-api")>()));

import * as desk from "@/lib/company-api";

const text = ar.platform.team;
const mona = member("mona", { name: "Mona" });
const salary = (id: string, month: string, minor: number) => ({ id: `pay-${id}-${month}`, member_id: id, month: `${month}-01`, amount_minor: minor, paid_at: "2026-12-20T10:00:00Z", paid_by_name: null });
const row = (name: string) => screen.getByText(name).closest("tr")!;

beforeEach(() => {
  quietDay();
  vi.mocked(desk.getCompany).mockResolvedValue(company({ team_mode: true, members: [mona, member("left", { name: "Left", active: false })] }));
});

it("pays a salary once, says when, and can take it back", async () => {
  vi.mocked(desk.paySalary).mockResolvedValue(company({ team_mode: true, members: [mona], salaries: [salary("mona", "2026-12", 700_000)] }));
  vi.mocked(desk.undoSalary).mockResolvedValue(company({ team_mode: true, members: [mona] }));
  openPanel(<TeamScreen />);
  await screen.findByText("Mona");
  expect(screen.getByTestId("salaries-total")).toHaveTextContent("7,000 ج.م");
  expect(screen.getByTestId("pay-left")).toBeDisabled();

  await userEvent.click(screen.getByTestId("pay-mona"));
  expect(screen.getByTestId("pay-form")).toHaveTextContent("Mona • 7,000 ج.م • ديسمبر 2026");
  await userEvent.click(screen.getByTestId("form-submit"));
  await waitFor(() => expect(row("Mona")).toHaveTextContent("صُرف 20 ديسمبر"));
  expect(desk.paySalary).toHaveBeenCalledWith("mona", "2026-12");

  await userEvent.click(screen.getByTestId("undo-mona"));
  await userEvent.click(screen.getByTestId("form-submit"));
  await waitFor(() => expect(row("Mona")).toHaveTextContent(text.owed));
  expect(desk.undoSalary).toHaveBeenCalledWith("pay-mona-2026-12");
});

it("counts no salaries for someone who works alone, and asks before the way of working changes", async () => {
  vi.mocked(desk.getCompany).mockResolvedValue(company({ members: [mona] }));
  vi.mocked(desk.setTeamMode).mockResolvedValue(company({ team_mode: true, members: [mona] }));
  openPanel(<TeamScreen />);
  await screen.findByText("Mona");
  expect(screen.getByTestId("pay-mona")).toBeDisabled();
  expect(screen.getByTestId("salaries-total")).toHaveTextContent("0 ج.م");

  await userEvent.click(screen.getByTestId("team-mode"));
  expect(desk.setTeamMode).not.toHaveBeenCalled();
  await userEvent.click(screen.getByTestId("form-submit"));
  await waitFor(() => expect(screen.getByTestId("pay-mona")).toBeEnabled());
  expect(desk.setTeamMode).toHaveBeenCalledWith(true);
});

it("adds someone with a salary, and refuses a name already here", async () => {
  vi.mocked(desk.addMember).mockResolvedValue(company({ members: [mona, member("omar", { name: "Omar" })] }));
  openPanel(<TeamScreen />);
  await screen.findByText("Mona");
  await userEvent.click(screen.getByTestId("member-new"));
  const form = within(screen.getByTestId("member-form"));
  const [name, pay] = [form.getByRole("textbox"), form.getByRole("spinbutton")];
  await userEvent.type(name, " mona ");
  await userEvent.click(form.getByTestId("form-submit"));
  expect(form.getByRole("alert")).toHaveTextContent(text.nameTaken);

  await userEvent.clear(name);
  await userEvent.type(name, "Omar");
  await userEvent.clear(pay);
  await userEvent.type(pay, "8500");
  await userEvent.click(form.getByTestId("form-submit"));
  await screen.findByText("Omar");
  expect(desk.addMember).toHaveBeenCalledWith({ name: "Omar", role: "SUPPORT", salary_minor: 850_000 });
});

it("changes a salary from here on", async () => {
  vi.mocked(desk.changeMember).mockResolvedValue(company({ members: [{ ...mona, salary_minor: 900_000 }] }));
  openPanel(<TeamScreen />);
  await screen.findByText("Mona");
  await userEvent.click(screen.getByTestId("salary-mona"));
  const field = within(screen.getByTestId("salary-form")).getByRole("spinbutton");
  await userEvent.clear(field);
  await userEvent.type(field, "9000");
  await userEvent.click(screen.getByTestId("form-submit"));
  await waitFor(() => expect(row("Mona")).toHaveTextContent("9,000 ج.م"));
  expect(desk.changeMember).toHaveBeenCalledWith("mona", { salary_minor: 900_000 });
});

it("opens the months back to the first one paid, each at what it paid then", () => {
  const book = company({ team_mode: true, members: [mona, member("left", { active: false })], salaries: [salary("left", "2026-10", 500_000), salary("mona", "2026-11", 600_000)] });
  expect(payMonths(book)).toEqual(["2026-12", "2026-11", "2026-10"]);
  expect(payMonths(company({ today: "2027-01-03" }))).toEqual(["2027-01", "2026-12"]);
  expect(payRows(book, "2026-11").map((one) => [one.member.id, one.amount, one.paid !== null])).toEqual([["mona", 600_000, true]]);
  expect(payRows(book, "2026-10").map((one) => one.member.id)).toEqual(["mona", "left"]);
});

it("says it is loading until the team's read fails, and then offers another try", async () => {
  let fail: (reason: Error) => void = () => {};
  vi.mocked(desk.getCompany).mockReturnValue(new Promise((_, reject) => (fail = reject)));
  openPanel(<TeamScreen />);
  expect(screen.getByTestId("team-page")).toHaveTextContent(ar.platform.loading);
  expect(screen.queryByText(text.unread)).toBeNull();
  fail(new Error("offline"));
  expect(await screen.findByText(text.unread)).toBeInTheDocument();
  vi.mocked(desk.getCompany).mockResolvedValue(company({ members: [mona] }));
  await userEvent.click(screen.getByRole("button", { name: ar.platform.today.retry }));
  expect(await screen.findByText("Mona")).toBeInTheDocument();
});
