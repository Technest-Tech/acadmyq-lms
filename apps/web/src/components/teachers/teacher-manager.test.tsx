import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AuthContext } from "@/components/auth-provider";
import { authValue, makeSession } from "@/test/auth";
import enMessages from "../../../messages/en.json";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), prefetch: vi.fn() }) }));
vi.mock("@/components/teachers/teachers-list", () => ({
  TeachersList: ({ onDelete }: { onDelete: (id: string, name: string) => void }) => (
    <button type="button" onClick={() => onDelete("t1", "Doaa")}>
      ask to delete
    </button>
  ),
}));
vi.mock("@/lib/api", async (importActual) => ({
  ...(await importActual<typeof import("@/lib/api")>()),
  listTeachers: vi.fn().mockResolvedValue({ rows: [], total: 0, page: 1, pageSize: 1 }),
  deleteTeacher: vi.fn(),
  deactivateTeacher: vi.fn(),
}));

import { ApiError, deactivateTeacher, deleteTeacher } from "@/lib/api";
import { TeacherManager } from "./teacher-manager";

const D = enMessages.teachers.detail;

const askToDelete = async () => {
  render(
    <NextIntlClientProvider locale="en" messages={enMessages}>
      <AuthContext.Provider value={authValue(makeSession("ACADEMY_OWNER", { permissions: ["teacher.read", "teacher.deactivate"] }))}>
        <TeacherManager />
      </AuthContext.Provider>
    </NextIntlClientProvider>,
  );
  await userEvent.click(screen.getByText("ask to delete"));
  await userEvent.click(screen.getByTestId("confirm-delete-teacher"));
};

const refuse = (body: object) => vi.mocked(deleteTeacher).mockRejectedValue(new ApiError(422, "no", body));

describe("deleting a teacher whose lessons are other people's record too", () => {
  beforeEach(() => vi.clearAllMocks());

  it("says why, and offers to deactivate them instead", async () => {
    refuse({ code: "teacher_has_group_lessons", groups: 0, lessons: 22 });
    vi.mocked(deactivateTeacher).mockResolvedValue({ ok: true });
    await askToDelete();

    expect(await screen.findByText(/taught 22 group lessons/)).toBeInTheDocument();
    await userEvent.click(screen.getByTestId("deactivate-teacher-instead"));
    await waitFor(() => expect(deactivateTeacher).toHaveBeenCalledWith("t1"));
    expect(await screen.findByText(D.deactivated)).toBeInTheDocument();
  });

  it("asks for another teacher first while they still lead a running group", async () => {
    refuse({ code: "teacher_has_group_lessons", groups: 1, lessons: 3 });
    await askToDelete();
    expect(await screen.findByText(/still leads 1 active group\./)).toBeInTheDocument();
    expect(screen.queryByTestId("deactivate-teacher-instead")).not.toBeInTheDocument();
  });

  it("keeps the plain message for any other failure", async () => {
    vi.mocked(deleteTeacher).mockRejectedValue(new ApiError(500, "down"));
    await askToDelete();
    expect(await screen.findByText(D.deleteFailed)).toBeInTheDocument();
  });
});
