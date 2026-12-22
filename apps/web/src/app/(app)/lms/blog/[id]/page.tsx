import { BlogPostScreen } from "./screen";

interface PageProps {
  params: Promise<{ id: string }>;
}

export default async function BlogPostEditorPage({ params }: PageProps) {
  const { id } = await params;
  return <BlogPostScreen postId={id} />;
}
