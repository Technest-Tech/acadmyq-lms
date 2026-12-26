import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/api", () => ({ apiFetch: vi.fn().mockResolvedValue({}) }));

import { apiFetch } from "@/lib/api";
import * as tasks from "./tasks-api";

// apiFetch adds the origin only: a path without /api reaches the website, not the API.
describe("tasks API addresses", () => {
  beforeEach(() => vi.mocked(apiFetch).mockClear());

  it("asks the API's own addresses", async () => {
    await tasks.getOpenTasks();
    await tasks.getDoneTasks(2);
    await tasks.getTaskSummary();
    await tasks.createTask({ title: "x", note: null, due_at: null });
    await tasks.updateTask("a", { due_at: null });
    await tasks.finishTask("a");
    await tasks.reopenTask("a");
    await tasks.deleteTask("a");
    expect(vi.mocked(apiFetch).mock.calls.map(([url, init]) => `${init?.method ?? "GET"} ${url}`)).toEqual([
      "GET /api/tasks",
      "GET /api/tasks?view=done&page=2",
      "GET /api/tasks/summary",
      "POST /api/tasks",
      "PATCH /api/tasks/a",
      "POST /api/tasks/a/done",
      "POST /api/tasks/a/reopen",
      "DELETE /api/tasks/a",
    ]);
  });
});
