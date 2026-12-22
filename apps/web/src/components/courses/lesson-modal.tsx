"use client";

import { useTranslations } from "next-intl";
import { CheckOption, Field, inputClass, textareaClass } from "@/components/courses/form-bits";
import { LESSON_STYLE, lmsColor } from "@/components/courses/lms-ui";
import { MediaUpload } from "@/components/courses/media-upload";
import { AlertBanner } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { AUTHORABLE_LESSON_TYPES, type Lesson, type LessonType } from "@/lib/api";
import { cn } from "@/lib/utils";
import { useLessonForm } from "./use-lesson-form";

/**
 * Add or edit a lesson. The `type` picker offers the authorable kinds (YouTube / uploaded video /
 * text / PDF / audio / quiz) as icon tiles, and the chosen kind decides which single payload field
 * shows — so the form never asks for more than the one thing that lesson needs. QUIZ shows no
 * payload field at all: saving mints an empty quiz, built from the editor's "Build quiz" action.
 */
export function LessonModal({
  courseId,
  sectionId,
  lesson,
  onClose,
  onSaved,
}: {
  courseId: string;
  sectionId: string;
  lesson?: Lesson;
  onClose: () => void;
  onSaved: () => void;
}) {
  const t = useTranslations("courses");
  const {
    editing,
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
  } = useLessonForm({ courseId, sectionId, lesson, onSaved });

  return (
    <Modal
      open
      onClose={onClose}
      title={editing ? t("lesson.editTitle") : t("lesson.add")}
      description={t("lesson.hint")}
      size="lg"
    >
      <form
        className="space-y-5"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        {error && <AlertBanner variant="error" message={error} />}

        <Field label={t("lesson.title")}>
          <input
            autoFocus
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder={t("lesson.titlePlaceholder")}
            className={inputClass}
            required
          />
        </Field>

        <div className="space-y-2">
          <span className="text-sm font-medium">{t("lesson.type")}</span>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {AUTHORABLE_LESSON_TYPES.map((ty) => (
              <TypeTile
                key={ty}
                type={ty}
                active={type === ty}
                label={t(`lesson.types.${ty}`)}
                onSelect={() => setType(ty)}
              />
            ))}
          </div>
          <p className="text-muted-foreground text-xs">{t("lesson.typeHint")}</p>
        </div>

        {type === "YOUTUBE" && (
          <Field label={t("lesson.youtubeUrl")} hint={t("lesson.youtubeHint")}>
            <input
              value={youtubeUrl}
              onChange={(e) => setYoutubeUrl(e.target.value)}
              placeholder={t("lesson.youtubePlaceholder")}
              className={inputClass}
            />
          </Field>
        )}
        {type === "TEXT" && (
          <Field label={t("lesson.body")}>
            <textarea
              value={body}
              onChange={(e) => setBody(e.target.value)}
              placeholder={t("lesson.bodyPlaceholder")}
              rows={8}
              className={textareaClass}
            />
          </Field>
        )}
        {(type === "PDF" || type === "AUDIO") && (
          <Field label={t("lesson.url")}>
            <input
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder={t("lesson.urlPlaceholder")}
              className={inputClass}
            />
          </Field>
        )}
        {type === "VIDEO_UPLOAD" && (
          <Field label={t("lesson.video")}>
            {/* The lesson holds the asset, so reopening it reads the video's state from the server;
                and a video still being processed is enough to save on — nobody waits here for it. */}
            <MediaUpload
              kind="VIDEO"
              accept="video/*"
              assetId={savedAssetId}
              acceptProcessing
              onChange={setMediaAssetId}
            />
          </Field>
        )}

        <CheckOption
          checked={isPreview}
          onChange={setIsPreview}
          label={t("lesson.isPreview")}
          hint={t("lesson.isPreviewHint")}
        />

        <div className="flex justify-end gap-2 border-t pt-4">
          <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
            {t("form.cancel")}
          </Button>
          <Button type="submit" disabled={busy || !valid}>
            {editing ? t("lesson.save") : t("lesson.add")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

/** One kind of lesson, as a selectable tile — icon, label, and a clear selected state. */
function TypeTile({
  type,
  active,
  label,
  onSelect,
}: {
  type: LessonType;
  active: boolean;
  label: string;
  onSelect: () => void;
}) {
  const style = LESSON_STYLE[type];
  const c = lmsColor(style.color);
  const Icon = style.Icon;

  return (
    <button
      type="button"
      onClick={onSelect}
      aria-pressed={active}
      className={cn(
        "flex items-center gap-2.5 rounded-xl border p-2.5 text-start transition-all",
        active
          ? "border-primary/50 bg-primary/5 ring-primary/20 shadow-sm ring-1"
          : "border-input hover:bg-muted/60",
      )}
    >
      <span
        className={cn(
          "flex size-8 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br text-white shadow-sm transition-opacity",
          c.chip,
          !active && "opacity-70",
        )}
      >
        <Icon className="size-4" />
      </span>
      <span className="min-w-0 truncate text-sm font-medium">{label}</span>
    </button>
  );
}
