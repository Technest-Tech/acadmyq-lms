import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ToastProvider } from "@/components/ui/toast";
import { setAcademyClock } from "@/lib/academy-clock";
import { ApiError } from "@/lib/api";
import enMessages from "../../../messages/en.json";
import { TasksPage } from "./tasks-page";
import { isoOf, whenOf } from "./when-picker";

vi.mock("@/lib/tasks-api", async (importActual) => ({
  ...(await importActual<typeof import("@/lib/tasks-api")>()),
  getOpenTasks: vi.fn(),
  getDoneTasks: vi.fn(),
  createTask: vi.fn(),
  updateTask: vi.fn(),
  finishTask: vi.fn(),
  reopenTask: vi.fn(),
  deleteTask: vi.fn(),
}));

import * as api from "@/lib/tasks-api";

const T = enMessages.tasks;
const inHours = (h: number) => new Date(Date.now() + h * 3_600_000).toISOString();

const task = (over: Partial<api.AcademyTask> = {}): api.AcademyTask => ({
  id: "t1",
  title: "Ask Ahmed about his times",
  note: null,
  due_at: null,
  created_by: "Eman",
  created_at: inHours(-2),
  done_at: null,
  done_by: null,
  ...over,
});

const listOf = (rows: api.AcademyTask[], done = 0): api.TaskList => ({ rows, counts: { waiting: 0, later: 0, done }, more: false });

const show = () =>
  render(
    <NextIntlClientProvider locale="en" messages={enMessages}>
      <ToastProvider>
        <TasksPage />
      </ToastProvider>
    </NextIntlClientProvider>,
  );

const titles = () => screen.queryAllByTestId("task-row").map((row) => row.querySelector("p")?.textContent);

beforeEach(() => {
  vi.clearAllMocks();
  setAcademyClock("Africa/Cairo");
  vi.mocked(api.getDoneTasks).mockResolvedValue(listOf([]));
});

afterEach(() => setAcademyClock(null));

describe("TasksPage", () => {
  it("opens on what waits now, and keeps a task put off until later on its own list", async () => {
    vi.mocked(api.getOpenTasks).mockResolvedValue(
      listOf([task(), task({ id: "t2", title: "Its time has come", due_at: inHours(-1) }), task({ id: "t3", title: "Tomorrow", due_at: inHours(24) })], 4),
    );
    show();

    await waitFor(() => expect(titles()).toEqual(["Ask Ahmed about his times", "Its time has come"]));
    expect(within(screen.getByTestId("segment-tasks-waiting")).getByText("2")).toBeInTheDocument();
    expect(within(screen.getByTestId("segment-tasks-later")).getByText("1")).toBeInTheDocument();
    expect(within(screen.getByTestId("segment-tasks-done")).getByText("4")).toBeInTheDocument();

    await userEvent.click(screen.getByTestId("segment-tasks-later"));
    expect(titles()).toEqual(["Tomorrow"]);
  });

  it("adds a task for now with Enter, and tells the menu's badge", async () => {
    vi.mocked(api.getOpenTasks).mockResolvedValue(listOf([]));
    vi.mocked(api.createTask).mockResolvedValue(task({ title: "Call the parent" }));
    const badge = vi.fn();
    window.addEventListener("tasks:changed", badge);
    show();
    await screen.findByTestId("tasks-empty");

    await userEvent.type(screen.getByLabelText(T.add.label), "  Call the parent {Enter}");

    await waitFor(() => expect(api.createTask).toHaveBeenCalledWith({ title: "Call the parent", note: null, due_at: null }));
    await waitFor(() => expect(badge).toHaveBeenCalled());
    expect(screen.getByLabelText(T.add.label)).toHaveValue("");
    window.removeEventListener("tasks:changed", badge);
  });

  it("keeps what was typed when the task could not be saved", async () => {
    vi.mocked(api.getOpenTasks).mockResolvedValue(listOf([]));
    vi.mocked(api.createTask).mockRejectedValue(new ApiError(500, "down"));
    show();
    await screen.findByTestId("tasks-empty");
    await userEvent.type(screen.getByLabelText(T.add.label), "Call the parent{Enter}");
    expect(await screen.findByText(T.failed)).toBeInTheDocument();
    expect(screen.getByLabelText(T.add.label)).toHaveValue("Call the parent");
  });

  it("moves a task to another time without touching its words", async () => {
    vi.mocked(api.getOpenTasks).mockResolvedValue(listOf([task()]));
    vi.mocked(api.updateTask).mockResolvedValue(task({ due_at: inHours(24) }));
    show();

    await userEvent.click(await screen.findByRole("button", { name: T.row.move }));
    await userEvent.click(within(screen.getByTestId("task-edit")).getByRole("button", { name: T.when.tomorrow }));
    await userEvent.click(screen.getByTestId("task-save"));

    await waitFor(() => expect(api.updateTask).toHaveBeenCalledTimes(1));
    const [id, input] = vi.mocked(api.updateTask).mock.calls[0]!;
    expect(id).toBe("t1");
    expect(Object.keys(input)).toEqual(["due_at"]);
    // Ten in the morning in Cairo, whatever this machine's own zone is.
    expect(whenOf(input.due_at!)).toMatch(/T10:00$/);
    await waitFor(() => expect(screen.queryByTestId("task-edit")).not.toBeInTheDocument());
  });

  it("finishes a task, and puts a finished one back", async () => {
    vi.mocked(api.getOpenTasks).mockResolvedValueOnce(listOf([task()])).mockResolvedValue(listOf([], 1));
    vi.mocked(api.finishTask).mockResolvedValue(task({ done_at: inHours(0) }));
    vi.mocked(api.reopenTask).mockResolvedValue(task());
    vi.mocked(api.getDoneTasks).mockResolvedValue(listOf([task({ done_at: inHours(-1), done_by: "Mahmoud" })], 1));
    show();

    await userEvent.click(await screen.findByRole("checkbox"));
    expect(api.finishTask).toHaveBeenCalledWith("t1");
    await screen.findByTestId("tasks-empty");

    await userEvent.click(screen.getByTestId("segment-tasks-done"));
    expect(await screen.findByText(/Finished by Mahmoud/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("checkbox"));
    await waitFor(() => expect(api.reopenTask).toHaveBeenCalledWith("t1"));
  });

  it("asks before deleting", async () => {
    vi.mocked(api.getOpenTasks).mockResolvedValue(listOf([task()]));
    vi.mocked(api.deleteTask).mockResolvedValue({ ok: true });
    show();
    await userEvent.click(await screen.findByRole("button", { name: T.row.remove }));
    expect(api.deleteTask).not.toHaveBeenCalled();
    await userEvent.click(screen.getByTestId("task-remove-yes"));
    await waitFor(() => expect(api.deleteTask).toHaveBeenCalledWith("t1"));
  });

  it("says so when the list cannot be read, and tries again", async () => {
    vi.mocked(api.getOpenTasks).mockRejectedValueOnce(new ApiError(500, "down")).mockResolvedValue(listOf([task()]));
    show();
    await userEvent.click(await screen.findByRole("button", { name: T.retry }));
    await waitFor(() => expect(titles()).toEqual(["Ask Ahmed about his times"]));
    expect(screen.queryByText(T.loadFailed)).not.toBeInTheDocument();
  });
});

describe("a typed time", () => {
  it("is the academy's clock, both ways", () => {
    expect(isoOf("2026-12-25T10:00")).toBe("2026-12-25T08:00:00.000Z");
    expect(whenOf("2026-12-25T08:00:00+00:00")).toBe("2026-12-25T10:00");
    expect(isoOf("")).toBeNull();
    expect(whenOf(null)).toBe("");
  });
});
