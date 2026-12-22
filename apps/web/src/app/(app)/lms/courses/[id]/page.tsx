import { CourseEditorScreen } from "./screen";

interface PageProps {
  params: Promise<{ id: string }>;
}

export default async function CourseEditorPage({ params }: PageProps) {
  const { id } = await params;
  return <CourseEditorScreen courseId={id} />;
}
