"use client";

import { notFound } from "next/navigation";
import { useAuth } from "@/components/auth-provider";
import { isStudioAccount } from "@/components/studio/account";
import { StudioQuestionBankScreen } from "@/components/studio/quizzes/bank-screen";

/** The question bank belongs to the course platforms: a school that also sells courses has no such page. */
export function LmsQuestionBankScreen() {
  const { session } = useAuth();

  if (session !== null && !isStudioAccount(session)) notFound();
  return <StudioQuestionBankScreen />;
}
