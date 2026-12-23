import { NEW_QUIZ } from "@/components/courses/use-quiz-builder";
import type {
  BankPage,
  BankQuestion,
  QuestionImportPreview,
  QuizAttemptDetail,
  QuizDetail,
  QuizResults,
  QuizRow,
  WaitingPaper,
} from "@/lib/api";

/** Fixtures for the quiz screens' own tests. Test-only; nothing in the app imports this. */

export function quizFixture(overrides: Partial<QuizRow> = {}): QuizRow {
  return {
    id: "q1",
    kind: "QUIZ",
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
    drawn_count: 0,
    total_points: 6,
    attempt_count: 8,
    waiting_count: 0,
    learner_count: 5,
    passed_count: 6,
    avg_score: 71,
    ...overrides,
  };
}

/** Two questions: one with a single answer, one with several. */
export const quizDetailFixture = (): QuizDetail => ({
  quiz: { id: "q1", course_id: "c1", title: null, pass_mark: 70, max_attempts: 3, ...NEW_QUIZ, show_answers: "NEVER" },
  questions: [
    {
      id: "x1",
      prompt: "2 + 2?",
      type: "SINGLE",
      points: 1,
      explanation: null,
      media: null,
      spec: null,
      options: [
        { id: "o1", text: "3", media: null, is_correct: false },
        { id: "o2", text: "4", media: null, is_correct: true },
      ],
    },
    {
      id: "x2",
      prompt: "Which are prime?",
      type: "MULTIPLE",
      points: 2,
      explanation: "Nine is three threes.",
      media: null,
      spec: null,
      options: [
        { id: "o3", text: "2", media: null, is_correct: true },
        { id: "o4", text: "5", media: null, is_correct: true },
        { id: "o5", text: "9", media: null, is_correct: false },
      ],
    },
  ],
  draws: [],
});

export function resultsFixture(overrides: Partial<QuizResults> = {}): QuizResults {
  return {
    quiz: {
      id: "q1",
      kind: "QUIZ",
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
      waiting: 0,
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
        grading: null,
        started_at: "2026-12-20T21:00:00Z",
        // 01:30 on the 21st in the academy's Cairo.
        submitted_at: "2026-12-20T23:30:00Z",
        timed_out: false,
        has_paper: true,
      },
      {
        id: "a2",
        learner_id: "p2",
        learner_name: "Omar Samy",
        learner_email: "omar@example.com",
        score: 50,
        passed: false,
        grading: null,
        started_at: null,
        submitted_at: "2026-12-19T10:00:00Z",
        timed_out: true,
        has_paper: false,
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
        asked: 4,
        correct_rate: 75,
        drawn: false,
      },
    ],
    ...overrides,
  };
}

/** A paper of Mona's: one question right, one left empty. */
export function attemptFixture(overrides: Partial<QuizAttemptDetail> = {}): QuizAttemptDetail {
  return {
    id: "a1",
    quiz_id: "q1",
    quiz_closed: false,
    timed_out: false,
    learner: { id: "p1", name: "Mona Adel", email: "mona@example.com" },
    score: 33,
    passed: false,
    grading: null,
    started_at: "2026-12-20T21:00:00Z",
    submitted_at: "2026-12-20T23:30:00Z",
    has_paper: true,
    answers_hidden: false,
    pass_mark: 60,
    attempts_used: 3,
    attempts_left: 0,
    max_attempts: 3,
    questions: [
      {
        id: "x1",
        prompt: "2 + 2?",
        type: "SINGLE",
        points: 1,
        points_earned: 1,
        is_correct: true,
        explanation: "Two pairs make four.",
        media: null,
        parts: [],
        tolerance: null,
        text: null,
        files: [],
        comment: null,
        options: [
          { id: "o1", text: "3", media: null, correct: false, chosen: false },
          { id: "o2", text: "4", media: null, correct: true, chosen: true },
        ],
      },
      {
        id: "x2",
        prompt: "Which are prime?",
        type: "MULTIPLE",
        points: 2,
        points_earned: 0,
        is_correct: false,
        explanation: null,
        media: null,
        parts: [],
        tolerance: null,
        text: null,
        files: [],
        comment: null,
        options: [
          { id: "o3", text: "2", media: null, correct: true, chosen: false },
          { id: "o5", text: "9", media: null, correct: false, chosen: false },
        ],
      },
    ],
    ...overrides,
  };
}

/** A paper of Mona's that waits: a question that marked itself, an essay and a file to mark. */
export function pendingFixture(overrides: Partial<QuizAttemptDetail> = {}): QuizAttemptDetail {
  const [first] = attemptFixture().questions;
  const toMark = {
    points_earned: null,
    is_correct: null,
    explanation: null,
    media: null,
    parts: [],
    tolerance: null,
    options: [],
    text: null,
    files: [],
    comment: null,
  };
  return attemptFixture({
    score: null,
    passed: false,
    grading: "PENDING",
    questions: [
      first!,
      { ...toMark, id: "x2", prompt: "Why?", type: "LONG", points: 5, text: "Because it is." },
      {
        ...toMark,
        id: "x3",
        prompt: "Record yourself",
        type: "FILE",
        points: 2,
        files: [{ id: "f1", name: "mona.pdf", kind: "PDF", size_bytes: 2_400_000 }],
      },
    ],
    ...overrides,
  });
}

export function waitingFixture(overrides: Partial<WaitingPaper> = {}): WaitingPaper {
  return {
    id: "a1",
    score: null,
    passed: false,
    grading: "PENDING",
    submitted_at: "2026-12-20T23:30:00Z",
    timed_out: false,
    has_paper: true,
    learner_id: "p1",
    learner_name: "Mona Adel",
    quiz_id: "q1",
    quiz_title: null,
    kind: "QUIZ",
    lesson_title: "Unit test",
    course_title: "Tajweed basics",
    to_mark: 2,
    ...overrides,
  };
}

export function bankQuestionFixture(overrides: Partial<BankQuestion> = {}): BankQuestion {
  return {
    id: "b1",
    prompt: "Which word is a verb?",
    type: "SINGLE",
    points: 2,
    explanation: null,
    media: null,
    spec: null,
    options: [
      { id: "bo1", text: "run", media: null, is_correct: true },
      { id: "bo2", text: "blue", media: null, is_correct: false },
    ],
    category_id: "k1",
    category: "Grammar",
    difficulty: "EASY",
    ...overrides,
  };
}

/** A bank of two questions: one filed under Grammar, one under nothing. */
export function bankPageFixture(overrides: Partial<BankPage> = {}): BankPage {
  return {
    questions: [
      bankQuestionFixture(),
      bankQuestionFixture({
        id: "b2",
        prompt: "The Sun is a star.",
        type: "TRUE_FALSE",
        points: 1,
        options: [
          { id: "bo3", text: "True", media: null, is_correct: true },
          { id: "bo4", text: "False", media: null, is_correct: false },
        ],
        category_id: null,
        category: null,
        difficulty: null,
      }),
    ],
    total: 2,
    limit: 50,
    categories: [{ id: "k1", name: "Grammar", count: 1 }],
    pool: [
      { category_id: "k1", difficulty: "EASY", count: 1 },
      { category_id: null, difficulty: null, count: 1 },
    ],
    ...overrides,
  };
}

/** A file of four rows: one to add, one the bank has, one said twice, one that cannot be read. */
export function questionImportFixture(): QuestionImportPreview {
  const question = (prompt: string) => ({
    prompt,
    type: "SINGLE" as const,
    points: 1,
    explanation: null,
    options: [
      { text: "Cairo", is_correct: true },
      { text: "Aswan", is_correct: false },
    ],
    spec: null,
    category: "Geography",
    difficulty: "HARD" as const,
  });
  return {
    rows: [
      { line: 2, prompt: "Capital of Egypt?", state: "good", reason: null, same_as: null, question: question("Capital of Egypt?") },
      { line: 3, prompt: "Which word is a verb?", state: "existing", reason: null, same_as: null, question: question("Which word is a verb?") },
      { line: 4, prompt: "Capital of Egypt?", state: "duplicate", reason: null, same_as: 2, question: question("Capital of Egypt?") },
      { line: 5, prompt: "Pick one", state: "error", reason: "correct_missing", same_as: null, question: null },
    ],
    counts: { good: 1, existing: 1, duplicate: 1, error: 1 },
  };
}
