import type { Metadata } from "next";
import { fetchLearnCourse } from "@/lib/learn-server";
import { itemMetadata } from "@/lib/learn-share";
import { CourseScreen } from "./course-screen";

/**
 * A course's sales page (docs/lms/09). The server half exists for the link itself: a course link
 * mostly travels over WhatsApp, and a chat app reads only the first response, so the course's name,
 * summary and cover have to be in it. The screen loads its own data, as it always did.
 */

type Props = { params: Promise<{ academy: string; slug: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { academy, slug } = await params;
  const course = await fetchLearnCourse(academy, slug);

  return itemMetadata(academy, `/c/${slug}`, course && {
    title: course.title,
    description: course.subtitle || course.description,
    image: course.share_image_url,
  });
}

export default function CoursePage() {
  return <CourseScreen />;
}
