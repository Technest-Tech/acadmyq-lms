import type { QuizDetail, QuizResults, QuizRow } from "@/lib/api";

/** Fixtures for the quiz screens' own tests. Test-only; nothing in the app imports this. */

export function quizFixture(overrides: Partial<QuizRow> = {}): QuizRow {
  return {
    id: "q1",
    title: null,
    pass_mark: 60,
    max_attempts: null,
    created_at: "2026-12-01T00:00:00Z",
    course_id: "c1",
    course_title: "Tajweed basics",
    course_status: "PUBLISHED",
    lesson_id: "l1",
    lesson_title: "Unit test",
    lesson_type: "QUIZ",
    question_count: 4,
    total_points: 6,
    attempt_count: 8,
    learner_count: 5,
    passed_count: 6,
    avg_score: 71,
    ...overrides,
  };
}

/** Two questions: one with a single answer, one with several. */
export const quizDetailFixture = (): QuizDetail => ({
  quiz: { id: "q1", course_id: "c1", title: null, pass_mark: 70, max_attempts: 3 },
  questions: [
    {
      id: "x1",
      prompt: "2 + 2?",
      type: "SINGLE",
      points: 1,
      options: [
        { id: "o1", text: "3", is_correct: false },
        { id: "o2", text: "4", is_correct: true },
      ],
    },
    {
      id: "x2",
      prompt: "Which are prime?",
      type: "MULTIPLE",
      points: 2,
      options: [
        { id: "o3", text: "2", is_correct: true },
        { id: "o4", text: "5", is_correct: true },
        { id: "o5", text: "9", is_correct: false },
      ],
    },
  ],
});

export function resultsFixture(overrides: Partial<QuizResults> = {}): QuizResults {
  return {
    quiz: {
      id: "q1",
      title: null,
      pass_mark: 60,
      max_attempts: null,
      course_id: "c1",
      course_title: "Tajweed basics",
      lesson_title: "Unit test",
      lesson_type: "QUIZ",
    },
    summary: {
      attempts: 4,
      learners: 3,
      passed: 3,
      passed_learners: 2,
      avg_score: 75,
      best_score: 100,
      worst_score: 50,
    },
    attempts: [
      {
        id: "a1",
        learner_id: "p1",
        learner_name: "Mona Adel",
        learner_email: "mona@example.com",
        score: 100,
        passed: true,
        started_at: "2026-12-20T21:00:00Z",
        // 01:30 on the 21st in the academy's Cairo.
        submitted_at: "2026-12-20T23:30:00Z",
      },
      {
        id: "a2",
        learner_id: "p2",
        learner_name: "Omar Samy",
        learner_email: "omar@example.com",
        score: 50,
        passed: false,
        started_at: null,
        submitted_at: "2026-12-19T10:00:00Z",
      },
    ],
    attempts_truncated: true,
    questions: [
      {
        id: "x1",
        prompt: "2 + 2?",
        type: "SINGLE",
        points: 1,
        correct_count: 3,
        attempts: 4,
        correct_rate: 75,
      },
    ],
    ...overrides,
  };
}
