import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import arMessages from "../../../messages/ar.json";
import type { LessonPolicyState } from "@/lib/lesson-policy";
import { makeSession, withAuth } from "@/test/auth";
import { LessonPolicyCard } from "./lesson-policy-card";

/**
 * Settings → سياسة الحصص: off until the owner switches it on; the table shows only then, and
 * nothing is saved until asked — the answers decide money on every lesson recorded afterwards.
 */

const getLessonPolicy = vi.fn();
const saveLessonPolicy = vi.fn();
vi.mock("@/lib/lesson-policy", async (original) => ({
  ...(await original<typeof import("@/lib/lesson-policy")>()),
  getLessonPolicy: () => getLessonPolicy(),
  saveLessonPolicy: (body: unknown) => saveLessonPolicy(body),
}));

const ar = arMessages.settings.lessonPolicy;

const state = (enabled = false): LessonPolicyState => ({
  enabled,
  rules: {
    ABSENT_UNEXCUSED: { student: true, teacher: 0 },
    ABSENT_EXCUSED: { student: false, teacher: 0 },
    CANCELLED_BY_STUDENT: { student: false, teacher: 0 },
    CANCELLED_BY_TEACHER: { student: false, teacher: 0 },
  },
});

beforeEach(() => vi.clearAllMocks());

describe("LessonPolicyCard", () => {
  it("opens switched off with no table, and saves the academy's answers only when asked", async () => {
    getLessonPolicy.mockResolvedValue(state());
    saveLessonPolicy.mockImplementation((body: LessonPolicyState) => Promise.resolve(body));
    const session = makeSession("ACADEMY_OWNER");
    const user = userEvent.setup();
    render(withAuth(session, <LessonPolicyCard />));

    expect(await screen.findByText(ar.disabledHint)).toBeInTheDocument();
    expect(screen.queryByTestId("lesson-policy-ABSENT_UNEXCUSED")).toBeNull();
    expect(screen.getByTestId("lesson-policy-save")).toBeDisabled();

    await user.click(screen.getByTestId("lesson-policy-enabled"));
    expect(screen.getByText(ar.notes.forward)).toBeInTheDocument();

    // An unexcused absence: still on the student (the starting answer), half a lesson to the teacher.
    await user.click(within(screen.getByTestId("lesson-policy-ABSENT_UNEXCUSED")).getByTestId("teacher-share-50"));
    // A student's cancellation: counted on the student.
    await user.click(within(screen.getByTestId("lesson-policy-CANCELLED_BY_STUDENT")).getByText(arMessages.attendance.cancelBilling.yes));
    expect(saveLessonPolicy).not.toHaveBeenCalled();

    await user.click(screen.getByTestId("lesson-policy-save"));

    expect(saveLessonPolicy).toHaveBeenCalledWith({
      enabled: true,
      rules: {
        ABSENT_UNEXCUSED: { student: true, teacher: 50 },
        ABSENT_EXCUSED: { student: false, teacher: 0 },
        CANCELLED_BY_STUDENT: { student: true, teacher: 0 },
        CANCELLED_BY_TEACHER: { student: false, teacher: 0 },
      },
    });
    expect(await screen.findByTestId("lesson-policy-saved")).toBeInTheDocument();
    expect(screen.getByTestId("lesson-policy-save")).toBeDisabled();
  });

  it("shows a saved policy's table, and switching it off hides the table without losing it", async () => {
    getLessonPolicy.mockResolvedValue({ ...state(true), rules: { ...state().rules, CANCELLED_BY_TEACHER: { student: false, teacher: 100 } } });
    saveLessonPolicy.mockImplementation((body: LessonPolicyState) => Promise.resolve(body));
    const user = userEvent.setup();
    render(withAuth(makeSession("ACADEMY_OWNER"), <LessonPolicyCard />));

    const row = await screen.findByTestId("lesson-policy-CANCELLED_BY_TEACHER");
    expect(within(row).getByTestId("teacher-share-100")).toHaveAttribute("aria-checked", "true");

    await user.click(screen.getByTestId("lesson-policy-enabled"));
    expect(screen.queryByTestId("lesson-policy-CANCELLED_BY_TEACHER")).toBeNull();
    await user.click(screen.getByTestId("lesson-policy-save"));

    expect(saveLessonPolicy).toHaveBeenCalledWith(
      expect.objectContaining({ enabled: false, rules: expect.objectContaining({ CANCELLED_BY_TEACHER: { student: false, teacher: 100 } }) }),
    );
  });
});
