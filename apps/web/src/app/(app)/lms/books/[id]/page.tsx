import { BookEditorScreen } from "./screen";

interface PageProps {
  params: Promise<{ id: string }>;
}

export default async function BookEditorPage({ params }: PageProps) {
  const { id } = await params;
  return <BookEditorScreen bookId={id} />;
}
