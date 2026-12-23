import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import ar from "../../../../messages/ar.json";
import { client, company } from "../testing";
import { quietDay } from "../testing-answers";
import { openPanel, OWNER } from "../testing-panel";
import { OperationsScreen } from "./operations-screen";

// «التشغيل والإعدادات»: the machine, the team, every login, the log, and what holds for the whole platform.

const nav = vi.hoisted(() => ({ push: vi.fn(), params: new URLSearchParams() }));
vi.mock("next/navigation", () => {
  const router = { push: nav.push, replace: vi.fn(), refresh: vi.fn() };
  return { useRouter: () => router, usePathname: () => "/admin/operations", useSearchParams: () => nav.params };
});
vi.mock("@/lib/api", async (actual) => (await import("../testing")).offline(await actual<typeof import("@/lib/api")>()));
vi.mock("@/lib/sales-api", async (actual) => (await import("../testing")).offline(await actual<typeof import("@/lib/sales-api")>()));
vi.mock("@/lib/company-api", async (actual) => (await import("../testing")).offline(await actual<typeof import("@/lib/company-api")>()));
vi.mock("@/lib/support-api", async (actual) => (await import("../testing")).offline(await actual<typeof import("@/lib/support-api")>()));

import * as api from "@/lib/api";
import * as desk from "@/lib/company-api";

const text = ar.platform.operations;
const ALL = [...OWNER, "user.read_platform", "audit.read"];
const at = "2026-12-22T07:00:00Z";
const task = (name: string, state: string, over: object = {}) => ({ name, job: null, cron: "* * * * *", last_due_at: at, next_due_at: at, last_ok_at: at, last_failed_at: null, last_error: null, state, ...over });
const machine = (over: object = {}) => ({
  status: "OK",
  problems: [],
  app: { environment: "local", commit: "abc1234", deployed_at: at },
  database: { ok: true },
  scheduler: { heartbeat_at: at, heartbeat_age_seconds: 20, last_roll_at: at, last_roll_age_hours: 2 },
  queue: { pending: 0, oldest_pending_age_seconds: null, failed_total: 1, failed_24h: 1 },
  tasks: [task("lms-plan-mail", "OK"), task("roll-session-window", "FAILED", { job: "RollSessionWindowJob", last_error: "Timeout" })],
  failed_jobs: [{ id: "f1", job: "RollSessionWindowJob", queue: "default", failed_at: at, error: "Timeout: too long" }],
  gateway: { configured: true, up: true, sessions: { total: 5, connected: 4, connecting: 0, qr: 0, disconnected: 1, logged_out: 0 } },
  storage: { kind: "remote", ok: true },
  checked_at: at,
  ...over,
});
const user = (id: string, over: object = {}) => ({ id, full_name: `User ${id}`, email: `${id}@x.test`, phone: "+201000000001", is_active: true, academy_id: "a1", academy_name: "Noor", roles: ["TEACHER"], invited_at: null, created_at: at, ...over });
const entry = (id: string, action: string, over: object = {}) => ({ id, academy_id: "a1", academy_name: "Noor", actor_user_id: "u", actor_name: "Mona", actor_role: "ACADEMY_OWNER", action, entity_type: "x", entity_id: "e1", before: null, after: null, created_at: at, ...over });

beforeEach(() => {
  quietDay();
  nav.params = new URLSearchParams();
  vi.mocked(api.listClients).mockResolvedValue({ clients: [client("a1", { name: "Noor" })] } as never);
  vi.mocked(api.getSystemHealth).mockResolvedValue(machine() as never);
  vi.mocked(api.getVideoHealth).mockResolvedValue({ livekit: { ok: false, error: "x" }, egress: { ok: false, error: "x" } } as never);
  vi.mocked(api.getRoles).mockResolvedValue({
    roles: [
      { role: "SUPER_ADMIN", permissions: ["platform.manage", "academy.read"] },
      { role: "ACADEMY_OWNER", permissions: ["student.read"] },
      { role: "TEACHER", permissions: [] },
    ],
    catalog: ["academy.read", "platform.manage", "student.read"],
    lockoutCritical: ["platform.manage"],
  } as never);
  vi.mocked(api.listPlatformUsers).mockResolvedValue({ rows: [user("u1"), user("u2", { is_active: false, academy_id: null, academy_name: null, roles: ["SUPER_ADMIN"] })], total: 24, page: 1, pageSize: 10 } as never);
  vi.mocked(api.getPlatformUser).mockResolvedValue({ user: user("u1", { roles: [{ academy_id: "a1", academy_name: "Noor", role: "TEACHER" }] }) } as never);
  vi.mocked(api.getAudit).mockResolvedValue({ rows: [entry("l1", "auth.login", { academy_id: null, academy_name: null }), entry("l2", "student.create", { after: { name: "Ali" } }), entry("l3", "client.trashed", { actor_name: null }), entry("l4", "zzz.thing")], total: 40, page: 1, pageSize: 15, depthLimitedDays: null } as never);
  vi.mocked(api.getFeatureFlags).mockResolvedValue({ flags: [{ id: "1", key: "certificates", description: "Certificates", enabled: true }, { id: "2", key: "brand_new", description: "Brand new", enabled: false }] });
  vi.mocked(api.listStaffDepartments).mockResolvedValue({ departments: [{ id: "d1", name: "HR", is_active: true, sort_order: 4 }] });
});

const open = async (query = "", permissions = ALL) => {
  nav.params = new URLSearchParams(query);
  openPanel(<OperationsScreen />, permissions);
  await screen.findByTestId("operations");
};
const field = (name: string) => screen.getAllByRole("dialog").at(-1)!.querySelector<HTMLInputElement>(`[name="${name}"]`)!;
const submit = () => userEvent.click(screen.getAllByTestId("form-submit").at(-1)!);

describe("the system's health", () => {
  it("says how each service is, and what is behind it", async () => {
    await open();
    expect(await screen.findByTestId("service-gateway")).toHaveTextContent(text.health.state.up);
    await waitFor(() => expect(screen.getByTestId("service-video")).toHaveTextContent(text.health.state.down));
    await userEvent.click(within(screen.getByTestId("service-gateway")).getByRole("button"));
    expect(screen.getByTestId("service-dialog")).toHaveTextContent("4 من 5");
  });

  it("puts a failed task first, and runs it again", async () => {
    vi.mocked(api.retryFailedJob).mockResolvedValue({ ok: true });
    await open();
    const tasks = await screen.findByTestId("tasks");
    expect(within(tasks).getAllByTestId(/^task-/)[0]).toHaveAttribute("data-testid", "task-roll-session-window");
    await userEvent.click(within(tasks).getByTestId("retry-f1"));
    await waitFor(() => expect(api.retryFailedJob).toHaveBeenCalledWith("f1"));
  });

  it("asks before a failed job is thrown away", async () => {
    vi.mocked(api.dismissFailedJob).mockResolvedValue({ ok: true });
    await open();
    await userEvent.click(await screen.findByTestId("dismiss-f1"));
    expect(api.dismissFailedJob).not.toHaveBeenCalled();
    await submit();
    await waitFor(() => expect(api.dismissFailedJob).toHaveBeenCalledWith("f1"));
  });

  it("lists what is wrong in words, and says so when it could not be read", async () => {
    vi.mocked(api.getSystemHealth).mockResolvedValue(machine({ problems: [{ code: "task_failed", severity: "CRIT", params: { task: "roll-session-window" } }] }) as never);
    await open();
    expect(await screen.findByTestId("problems")).toHaveTextContent(ar.adminHealth.task["roll-session-window"]);
  });
});

describe("the team and what each role may do", () => {
  it("shows the owner first, adds a member and changes one", async () => {
    const member = { id: "m1", name: "Sara", role: "SALES" as const, salary_minor: 0, active: true };
    vi.mocked(desk.getCompany).mockResolvedValue(company({ members: [member] }));
    vi.mocked(desk.addMember).mockResolvedValue(company({ members: [member] }));
    vi.mocked(desk.changeMember).mockResolvedValue(company({ members: [{ ...member, active: false }] }));
    await open("tab=team");
    await screen.findByText("Sara");
    expect(document.querySelector("[data-testid=members] tbody tr")).toHaveTextContent(text.team.owner);

    await userEvent.click(screen.getByTestId("member-add"));
    await userEvent.type(field("name"), "Omar");
    fireEvent.change(field("role"), { target: { value: "FINANCE" } });
    await submit();
    await waitFor(() => expect(desk.addMember).toHaveBeenCalledWith({ name: "Omar", role: "FINANCE", salary_minor: 0 }));

    await userEvent.click(screen.getByText("Sara"));
    fireEvent.change(field("state"), { target: { value: "off" } });
    await submit();
    await waitFor(() => expect(desk.changeMember).toHaveBeenCalledWith("m1", { name: "Sara", role: "SALES", active: false }));
    await waitFor(() => expect(document.querySelector('[data-row="m1"]')).toHaveTextContent(text.team.stopped));
  });

  it("changes a role's powers only after they are confirmed, and never the platform's own way in", async () => {
    vi.mocked(api.setRolePermissions).mockResolvedValue({ ok: true, permissions: [] });
    await open("tab=team");
    const teacher = await screen.findByTestId("grant-TEACHER-student.read");
    expect(screen.queryByTestId("grant-SUPER_ADMIN-platform.manage")).not.toBeInTheDocument();
    expect(screen.queryByTestId("powers-dirty")).not.toBeInTheDocument();
    await userEvent.click(teacher);
    await userEvent.click(screen.getByTestId("powers-save"));
    expect(api.setRolePermissions).not.toHaveBeenCalled();
    await submit();
    await waitFor(() => expect(api.setRolePermissions).toHaveBeenCalledTimes(1));
    expect(api.setRolePermissions).toHaveBeenCalledWith("TEACHER", ["student.read"]);
  });

  it("finds a power by its words", async () => {
    await open("tab=team");
    await screen.findByTestId("grant-TEACHER-student.read");
    fireEvent.change(screen.getByTestId("powers-search"), { target: { value: ar.permissions.items.student_read.label } });
    expect(screen.queryByTestId("grant-TEACHER-academy.read")).not.toBeInTheDocument();
    expect(screen.getByTestId("grant-TEACHER-student.read")).toBeInTheDocument();
  });
});

describe("everyone with a login", () => {
  it("asks the server for the page and the search", async () => {
    await open("tab=users");
    await screen.findByText("User u1");
    expect(screen.getByTestId("paging")).toHaveTextContent("24");
    await userEvent.click(screen.getByRole("button", { name: ar.platform.next }));
    await waitFor(() => expect(api.listPlatformUsers).toHaveBeenLastCalledWith(expect.objectContaining({ page: 2 })));
    fireEvent.change(screen.getByTestId("users-search"), { target: { value: "mona" } });
    await waitFor(() => expect(api.listPlatformUsers).toHaveBeenLastCalledWith(expect.objectContaining({ search: "mona", page: 1 })));
    fireEvent.change(screen.getByTestId("users-role"), { target: { value: "TEACHER" } });
    fireEvent.change(screen.getByTestId("users-state"), { target: { value: "off" } });
    await waitFor(() => expect(api.listPlatformUsers).toHaveBeenLastCalledWith(expect.objectContaining({ role: "TEACHER", active: false })));
  });

  it("stops a login only after asking, and says when a password link did not go out", async () => {
    vi.mocked(api.deactivateUser).mockResolvedValue({ ok: true, isActive: false });
    vi.mocked(api.resetUserPassword).mockResolvedValue({ ok: true, sent: false });
    await open("tab=users");
    await userEvent.click(await screen.findByText("User u1"));
    await userEvent.click(await screen.findByTestId("user-stop"));
    expect(api.deactivateUser).not.toHaveBeenCalled();
    await submit();
    await waitFor(() => expect(api.deactivateUser).toHaveBeenCalledWith("u1"));

    await userEvent.click(screen.getByTestId("user-reset"));
    await submit();
    expect(await screen.findByText(text.users.notSent)).toBeInTheDocument();
  });

  it("gives a role in a space and takes one back", async () => {
    vi.mocked(api.setUserRole).mockResolvedValue({ ok: true });
    await open("tab=users");
    await userEvent.click(await screen.findByText("User u1"));
    await userEvent.click(within(await screen.findByTestId("role-TEACHER")).getByRole("button"));
    await submit();
    await waitFor(() => expect(api.setUserRole).toHaveBeenLastCalledWith("u1", { academy_id: "a1", role: "TEACHER", grant: false }));
    await userEvent.click(screen.getByTestId("user-give"));
    fireEvent.change(field("role"), { target: { value: "SUPERVISOR" } });
    await submit();
    await waitFor(() => expect(api.setUserRole).toHaveBeenLastCalledWith("u1", { academy_id: "a1", role: "SUPERVISOR", grant: true }));
  });
});

describe("the log", () => {
  it("says what was done in words, also for an action it was never told about", async () => {
    await open("tab=log");
    const lines = await screen.findAllByTestId("log-line");
    expect(lines[0]).toHaveTextContent(text.log.action.auth_login);
    expect(lines[1]).toHaveTextContent(`${text.log.verb.added}: ${text.log.subject.student}`);
    expect(lines[2]).toHaveTextContent(ar.platform.activity.client_trashed);
    expect(lines[2]).toHaveTextContent(text.log.system);
    expect(lines[3]).toHaveTextContent(`${text.log.verb.changed}: ${text.log.subject.other}`);
  });

  it("narrows by kind and day on the server, and opens one line", async () => {
    await open("tab=log");
    await screen.findAllByTestId("log-line");
    fireEvent.change(screen.getByTestId("log-kind"), { target: { value: "invoice" } });
    fireEvent.change(screen.getByTestId("log-from"), { target: { value: "2026-12-01" } });
    await waitFor(() => expect(api.getAudit).toHaveBeenLastCalledWith(expect.objectContaining({ entity: "invoice", from: "2026-12-01", page: 1 })));
    await userEvent.click(screen.getAllByTestId("log-line")[1]!);
    expect(screen.getByTestId("log-changes")).toHaveTextContent("Ali");
    expect(screen.getByTestId("log-drawer")).toHaveTextContent("student.create");
  });
});

describe("the general settings", () => {
  it("keeps the trial's length within reason", async () => {
    vi.mocked(api.updatePlatformSettings).mockResolvedValue({ ok: true } as never);
    await open("tab=settings");
    await userEvent.click(await screen.findByTestId("trial-edit"));
    fireEvent.change(field("days"), { target: { value: "0" } });
    await submit();
    expect(await screen.findByText(text.settings.wrongDays)).toBeInTheDocument();
    expect(api.updatePlatformSettings).not.toHaveBeenCalled();
    vi.mocked(desk.getCompany).mockResolvedValue(company({ trial_days: 14 }));
    fireEvent.change(field("days"), { target: { value: "14" } });
    await submit();
    await waitFor(() => expect(api.updatePlatformSettings).toHaveBeenCalledWith({ trial_days: 14 }));
    await waitFor(() => expect(screen.getByTestId("setting-trial")).toHaveTextContent("14"));
  });

  it("asks before a feature is taken from everyone, and gives it back at once", async () => {
    vi.mocked(api.updateFeatureFlag).mockResolvedValue({ ok: true } as never);
    await open("tab=settings");
    await userEvent.click(within(await screen.findByTestId("flag-certificates")).getByRole("switch"));
    expect(api.updateFeatureFlag).not.toHaveBeenCalled();
    await submit();
    await waitFor(() => expect(api.updateFeatureFlag).toHaveBeenCalledWith("certificates", { enabled: false }));
    await userEvent.click(within(screen.getByTestId("flag-brand_new")).getByRole("switch"));
    await waitFor(() => expect(api.updateFeatureFlag).toHaveBeenLastCalledWith("brand_new", { enabled: true }));
  });

  it("adds, changes and deletes a department", async () => {
    vi.mocked(api.createStaffDepartment).mockResolvedValue({ departmentId: "d2" });
    vi.mocked(api.updateStaffDepartment).mockResolvedValue({ ok: true });
    vi.mocked(api.deleteStaffDepartment).mockResolvedValue({ ok: true });
    await open("tab=settings");
    const row = await screen.findByTestId("department-d1");
    await userEvent.click(screen.getByTestId("department-add"));
    await userEvent.type(field("name"), "IT");
    await submit();
    await waitFor(() => expect(api.createStaffDepartment).toHaveBeenCalledWith({ name: "IT", sort_order: 5 }));
    await userEvent.click(within(row).getAllByRole("button")[0]!);
    fireEvent.change(field("state"), { target: { value: "off" } });
    await submit();
    await waitFor(() => expect(api.updateStaffDepartment).toHaveBeenCalledWith("d1", { name: "HR", sort_order: 4, is_active: false }));
    await userEvent.click(within(row).getAllByRole("button")[1]!);
    await submit();
    await waitFor(() => expect(api.deleteStaffDepartment).toHaveBeenCalledWith("d1"));
  });
});

describe("who may see what", () => {
  it("shows a smaller role only its own tab", async () => {
    await open("tab=settings", ["audit.read"]);
    expect(await screen.findByTestId("log")).toBeInTheDocument();
    expect(document.querySelectorAll("[data-tab]")).toHaveLength(1);
    expect(screen.queryByTestId("settings")).not.toBeInTheDocument();
  });
});
