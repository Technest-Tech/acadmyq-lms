import { LmsQuizResultsScreen } from "./screen";

interface PageProps {
  params: Promise<{ id: string }>;
}

export default async function LmsQuizResultsPage({ params }: PageProps) {
  const { id } = await params;
  return <LmsQuizResultsScreen quizId={id} />;
}
