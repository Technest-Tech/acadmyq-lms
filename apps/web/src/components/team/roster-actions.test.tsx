import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AuthContext } from "@/components/auth-provider";
import { StaffList } from "@/components/staff/staff-list";
import { TeachersList } from "@/components/teachers/teachers-list";
import { authValue, makeSession } from "@/test/auth";
import enMessages from "../../../messages/en.json";

const api = vi.hoisted(() => ({
  listTeachers: vi.fn(),
  listStaff: vi.fn(),
  deactivateTeacher: vi.fn(),
  reactivateTeacher: vi.fn(),
  deleteTeacher: vi.fn(),
  deactivateStaff: vi.fn(),
  reactivateStaff: vi.fn(),
  removeStaff: vi.fn(),
}));
vi.mock("@/lib/api", async (importActual) => ({
  ...(await importActual<typeof import("@/lib/api")>()),
  ...api,
  listStaffDepartments: vi.fn().mockResolvedValue({ departments: [] }),
}));

import { ApiError } from "@/lib/api";
import { RosterActions } from "./roster-actions";

const ALL = ["teacher.read", "teacher.deactivate", "staff.read", "staff.update", "staff.deactivate"];
const show = (ui: ReactNode, capabilities = ["roster_archive"], permissions = ALL) =>
  render(
    <NextIntlClientProvider locale="en" messages={enMessages}>
      <AuthContext.Provider value={authValue(makeSession("ACADEMY_OWNER", { capabilities, permissions }))}>{ui}</AuthContext.Provider>
    </NextIntlClientProvider>,
  );
const person = (over: object) => ({ id: "x1", full_name: "Doaa", department: "HR", currency: "EGP", deleted_at: null, created_at: "2026-01-01T00:00:00Z", availability: [], ...over });

describe("archive, bring back, delete for good (`roster_archive`, 2026-12-24)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    for (const fn of Object.values(api)) fn.mockResolvedValue({ ok: true });
  });

  it.each([
    ["teacher", api.deactivateTeacher, api.reactivateTeacher, api.deleteTeacher],
    ["staff", api.deactivateStaff, api.reactivateStaff, api.removeStaff],
  ] as const)("does each of the three for a %s, after asking", async (kind, archive, restore, remove) => {
    const changed = vi.fn();
    const active = show(<RosterActions kind={kind} id="x1" name="Doaa" archived={false} onChanged={changed} />);
    expect(screen.queryByTestId(`restore-${kind}`)).not.toBeInTheDocument();
    await userEvent.click(screen.getByTestId(`archive-${kind}`));
    expect(archive).not.toHaveBeenCalled();
    await userEvent.click(await screen.findByTestId("confirm-archive"));
    await waitFor(() => expect(changed).toHaveBeenCalledWith("archive", "Doaa is archived."));
    expect(archive).toHaveBeenCalledWith("x1");
    active.unmount();

    show(<RosterActions kind={kind} id="x1" name="Doaa" archived onChanged={changed} />);
    expect(screen.queryByTestId(`archive-${kind}`)).not.toBeInTheDocument();
    await userEvent.click(screen.getByTestId(`restore-${kind}`));
    await userEvent.click(await screen.findByTestId("confirm-restore"));
    await waitFor(() => expect(restore).toHaveBeenCalledWith("x1"));
    await userEvent.click(screen.getByTestId(`remove-${kind}`));
    await userEvent.click(await screen.findByTestId("confirm-remove"));
    await waitFor(() => expect(remove).toHaveBeenCalledWith("x1"));
  });

  it("says what a teacher still has instead of letting them go", async () => {
    api.deleteTeacher.mockRejectedValue(new ApiError(422, "no", { code: "teacher_still_teaching", groups: 1, students: 0, upcoming: 4 }));
    const changed = vi.fn();
    show(<RosterActions kind="teacher" id="x1" name="Doaa" archived={false} onChanged={changed} />);
    await userEvent.click(screen.getByTestId("remove-teacher"));
    await userEvent.click(await screen.findByTestId("confirm-remove"));

    const still = await screen.findByTestId("still-teaching");
    expect(still).toHaveTextContent("1 active group");
    expect(still).toHaveTextContent("4 lessons to come");
    expect(still).not.toHaveTextContent("assigned student");
    expect(screen.queryByTestId("confirm-remove")).not.toBeInTheDocument();
    expect(changed).not.toHaveBeenCalled();
  });

  it("says the subscription is full when one cannot come back", async () => {
    const payload = { error: "plan_limit_reached", resource: "teachers", limit: 5, current: 5, plan: null, message_en: "", message_ar: "" };
    api.reactivateTeacher.mockRejectedValue(new ApiError(422, "raw", { errors: { teachers: [JSON.stringify(payload)] } }));
    show(<RosterActions kind="teacher" id="x1" name="Doaa" archived onChanged={() => {}} />);
    await userEvent.click(screen.getByTestId("restore-teacher"));
    await userEvent.click(await screen.findByTestId("confirm-restore"));
    expect(await screen.findByTestId("plan-limit-teachers")).toBeInTheDocument();
  });

  it("shows only what the signed-in person may do", () => {
    show(<RosterActions kind="staff" id="x1" name="Doaa" archived onChanged={() => {}} />, ["roster_archive"], ["staff.read", "staff.update"]);
    expect(screen.getByTestId("restore-staff")).toBeInTheDocument();
    expect(screen.queryByTestId("remove-staff")).not.toBeInTheDocument();
  });

  it("puts them on the rows with the switch, without opening the person's page", async () => {
    api.listTeachers.mockResolvedValue({ rows: [person({ deleted_at: "2026-12-01T00:00:00Z" })], total: 1, page: 1, pageSize: 25 });
    const open = vi.fn();
    const changed = vi.fn();
    show(<TeachersList onNew={() => {}} onOpen={open} onDelete={() => {}} onRosterChanged={changed} />);
    await userEvent.click((await screen.findAllByTestId("restore-teacher"))[0]!);
    await userEvent.click(await screen.findByTestId("confirm-restore"));
    await waitFor(() => expect(changed).toHaveBeenCalled());
    expect(open).not.toHaveBeenCalled();
    expect(screen.queryByTestId("delete-teacher")).not.toBeInTheDocument();
    expect(screen.getAllByText("Archived").length).toBeGreaterThan(0);
  });

  it("leaves both lists as they were without the switch", async () => {
    api.listTeachers.mockResolvedValue({ rows: [person({}), person({ id: "x2", deleted_at: "2026-12-01T00:00:00Z" })], total: 2, page: 1, pageSize: 25 });
    api.listStaff.mockResolvedValue({ rows: [person({}), person({ id: "x2", deleted_at: "2026-12-01T00:00:00Z" })], total: 2, page: 1, pageSize: 25 });
    const ask = vi.fn();
    const teachers = show(<TeachersList onNew={() => {}} onOpen={() => {}} onDelete={ask} />, []);
    await userEvent.click((await screen.findAllByTestId("delete-teacher"))[0]!);
    expect(ask).toHaveBeenCalledWith("x1", "Doaa");
    expect(screen.queryByTestId("archive-teacher")).not.toBeInTheDocument();
    expect(screen.queryByTestId("restore-teacher")).not.toBeInTheDocument();
    expect(screen.queryByText("Archived")).not.toBeInTheDocument();
    teachers.unmount();

    show(<StaffList onNew={() => {}} onOpen={() => {}} onDeactivate={ask} />, []);
    await userEvent.click((await screen.findAllByTestId("deactivate-staff"))[0]!);
    expect(ask).toHaveBeenCalledTimes(2);
    expect(screen.queryByTestId("archive-staff")).not.toBeInTheDocument();
    expect(screen.queryByText("Archived")).not.toBeInTheDocument();
  });
});
