import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { makeSession, withAuth } from "@/test/auth";
import { quizFixture, resultsFixture } from "@/components/studio/quizzes/testing";
import { STUDIO_CAPABILITIES, TRAINER_PERMISSIONS } from "@/components/studio/testing";
import { LmsQuizResultsScreen } from "./[id]/screen";
import { LmsQuizzesScreen } from "./screen";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/lib/api", async (importActual) => ({
  ...(await importActual<typeof import("@/lib/api")>()),
  listQuizzes: vi.fn(),
  getQuizResults: vi.fn(),
}));

import * as api from "@/lib/api";

const show = (ui: React.ReactNode, capabilities: string[]) =>
  render(
    withAuth(makeSession("ACADEMY_OWNER", { permissions: TRAINER_PERMISSIONS, capabilities }), ui),
  );

beforeEach(() => {
  vi.mocked(api.listQuizzes).mockResolvedValue({ quizzes: [quizFixture()] });
  vi.mocked(api.getQuizResults).mockResolvedValue(resultsFixture());
});

describe("who gets which quiz pages", () => {
  it("gives a course platform the studio's list and results", async () => {
    show(<LmsQuizzesScreen />, STUDIO_CAPABILITIES);
    expect(await screen.findByTestId("studio-quizzes-table")).toBeInTheDocument();
    show(<LmsQuizResultsScreen quizId="q1" />, STUDIO_CAPABILITIES);
    expect(await screen.findByTestId("studio-quiz-results")).toBeInTheDocument();
  });

  it("leaves a school the pages it has, where editing opens the course", async () => {
    show(<LmsQuizzesScreen />, ["lms"]);
    expect(await screen.findByRole("link", { name: /Unit test/ })).toBeInTheDocument();
    expect(document.querySelector('a[href="/lms/courses/c1"]')).not.toBeNull();
    expect(screen.queryByTestId("studio-quizzes")).toBeNull();
    show(<LmsQuizResultsScreen quizId="q1" />, ["lms"]);
    expect(await screen.findByText("Mona Adel")).toBeInTheDocument();
    expect(screen.queryByTestId("studio-quiz-results")).toBeNull();
  });
});
