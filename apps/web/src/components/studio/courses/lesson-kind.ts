import { FileText, FileType, ListChecks, Music, Play, SquarePlay, type LucideIcon } from "lucide-react";
import type { LessonType } from "@/lib/api";

/** Each kind of lesson by its icon. One colour for all: the kind is said in words beside it. */
export const LESSON_ICON: Record<LessonType, LucideIcon> = {
  VIDEO_UPLOAD: Play,
  YOUTUBE: SquarePlay,
  TEXT: FileText,
  PDF: FileType,
  AUDIO: Music,
  QUIZ: ListChecks,
};
