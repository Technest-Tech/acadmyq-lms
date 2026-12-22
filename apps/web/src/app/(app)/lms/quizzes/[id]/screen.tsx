"use client";

import { useAuth } from "@/components/auth-provider";
import { QuizResultsScreen } from "@/components/courses/quiz-results";
import { isStudioAccount } from "@/components/studio/account";
import { StudioQuizResults } from "@/components/studio/quizzes/quiz-results-screen";

/** How learners did on one quiz, in the workspace's own drawing. */
export function LmsQuizResultsScreen({ quizId }: { quizId: string }) {
  const { session } = useAuth();

  return isStudioAccount(session) ? (
    <StudioQuizResults quizId={quizId} />
  ) : (
    <QuizResultsScreen quizId={quizId} />
  );
}
