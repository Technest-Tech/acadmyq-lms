"use client";

import { useAuth } from "@/components/auth-provider";
import { BlogPostEditor } from "@/components/courses/blog-post-editor";
import { isStudioAccount } from "@/components/studio/account";
import { StudioPostEditor } from "@/components/studio/blog/post-editor-screen";

/** Writing one article: the studio's page, or the school's own. */
export function BlogPostScreen({ postId }: { postId: string }) {
  const { session } = useAuth();

  return isStudioAccount(session) ? (
    <StudioPostEditor postId={postId} />
  ) : (
    <BlogPostEditor postId={postId} />
  );
}
