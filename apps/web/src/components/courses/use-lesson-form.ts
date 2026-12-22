"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import {
  addLesson,
  AUTHORABLE_LESSON_TYPES,
  updateLesson,
  type Lesson,
  type LessonInput,
  type LessonType,
} from "@/lib/api";

/**
 * Adding or editing one lesson, whoever draws the form (the school's `LessonModal`, the studio's
 * `LessonDialog`): what each kind of lesson needs, whether it is enough to save on, and the save.
 */
export function useLessonForm({
  courseId,
  sectionId,
  lesson,
  defaultType = "YOUTUBE",
  onSaved,
}: {
  courseId: string;
  sectionId: string;
  lesson?: Lesson;
  /** The kind a new lesson starts as. */
  defaultType?: LessonType;
  onSaved: () => void;
}) {
  const t = useTranslations("courses");

  const [title, setTitle] = useState(lesson?.title ?? "");
  const [type, setType] = useState<LessonType>(
    lesson && AUTHORABLE_LESSON_TYPES.includes(lesson.type) ? lesson.type : defaultType,
  );
  const [isPreview, setIsPreview] = useState(lesson?.is_preview ?? false);
  const [youtubeUrl, setYoutubeUrl] = useState(
    lesson?.youtube_video_id ? `https://www.youtube.com/watch?v=${lesson.youtube_video_id}` : "",
  );
  const [body, setBody] = useState(lesson?.body ?? "");
  const [url, setUrl] = useState(lesson?.attachment_path ?? "");
  // The lesson holds the asset, so reopening it reads the video's state from the server.
  const savedAssetId = lesson?.type === "VIDEO_UPLOAD" ? (lesson.media_asset_id ?? null) : null;
  const [mediaAssetId, setMediaAssetId] = useState<string | null>(savedAssetId);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function payload(): LessonInput {
    const base: LessonInput = { section_id: sectionId, type, title: title.trim() };
    if (type === "YOUTUBE") base.youtube_url = youtubeUrl.trim();
    if (type === "TEXT") base.body = body;
    if (type === "PDF" || type === "AUDIO") base.url = url.trim();
    if (type === "VIDEO_UPLOAD" && mediaAssetId) base.media_asset_id = mediaAssetId;
    base.is_preview = isPreview;
    return base;
  }

  const valid =
    title.trim() !== "" &&
    // QUIZ needs nothing but a title: its questions are authored in the builder afterwards.
    (type === "QUIZ" ||
      (type === "YOUTUBE" && youtubeUrl.trim() !== "") ||
      (type === "TEXT" && body.trim() !== "") ||
      ((type === "PDF" || type === "AUDIO") && url.trim() !== "") ||
      (type === "VIDEO_UPLOAD" && mediaAssetId != null));

  async function submit() {
    if (!valid) return;
    setBusy(true);
    setError(null);
    try {
      if (lesson !== undefined) {
        await updateLesson(courseId, lesson.id, payload());
      } else {
        await addLesson(courseId, payload());
      }
      onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : t("alerts.failed"));
    } finally {
      setBusy(false);
    }
  }

  return {
    editing: lesson !== undefined,
    title,
    setTitle,
    type,
    setType,
    isPreview,
    setIsPreview,
    youtubeUrl,
    setYoutubeUrl,
    body,
    setBody,
    url,
    setUrl,
    savedAssetId,
    setMediaAssetId,
    valid,
    busy,
    error,
    submit,
  };
}
