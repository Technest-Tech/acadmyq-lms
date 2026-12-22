"use client";

import { useTranslations } from "next-intl";
import { useId, useState } from "react";
import { useLessonForm } from "@/components/courses/use-lesson-form";
import { AUTHORABLE_LESSON_TYPES, type Lesson } from "@/lib/api";
import { cn } from "@/lib/utils";
import { StudioButton } from "../button";
import { StudioDialog } from "../dialog";
import { StudioNote } from "../feedback";
import { fieldClass, StudioField, StudioSwitch, textareaFieldClass } from "./fields";
import { LESSON_ICON } from "./lesson-kind";
import { VideoUpload } from "./uploads";

/**
 * Add or edit one lesson: its name, its kind, the one thing that kind needs, and whether anyone may
 * watch it before buying. A new lesson starts as an uploaded video, which is what this platform is
 * for. The rules and the save are `useLessonForm`, shared with the school's own lesson form.
 */
export function LessonDialog({
  courseId,
  sectionId,
  sectionTitle,
  lesson,
  onClose,
  onSaved,
}: {
  courseId: string;
  sectionId: string;
  sectionTitle: string;
  lesson?: Lesson;
  onClose: () => void;
  onSaved: () => void;
}) {
  const t = useTranslations("courses");
  const tStudio = useTranslations("studio.courses.lesson");
  const formId = useId();
  const form = useLessonForm({ courseId, sectionId, lesson, defaultType: "VIDEO_UPLOAD", onSaved });
  const { type } = form;
  const [uploading, setUploading] = useState(false);
  const [leaving, setLeaving] = useState(false);

  // A stray press outside the dialog must not throw away a file that is still being sent.
  const close = () => (uploading ? setLeaving(true) : onClose());
  const asking = leaving && uploading;

  return (
    <StudioDialog
      open
      onClose={close}
      size="lg"
      title={form.editing ? t("lesson.editTitle") : t("lesson.add")}
      description={tStudio("inSection", { section: sectionTitle })}
      footer={
        asking ? (
          <>
            <StudioButton kind="danger" onClick={onClose} data-testid="lesson-stop-upload">
              {tStudio("stopUpload")}
            </StudioButton>
            <StudioButton kind="outline" onClick={() => setLeaving(false)}>
              {tStudio("keepUploading")}
            </StudioButton>
          </>
        ) : (
          <>
            <StudioButton kind="quiet" onClick={close} disabled={form.busy}>
              {t("form.cancel")}
            </StudioButton>
            <StudioButton kind="primary" type="submit" form={formId} disabled={form.busy || !form.valid} data-testid="save-lesson">
              {form.editing ? t("lesson.save") : t("lesson.add")}
            </StudioButton>
          </>
        )
      }
    >
      <form
        id={formId}
        className="grid grid-cols-1 gap-5"
        onSubmit={(e) => {
          e.preventDefault();
          if (!form.busy) void form.submit();
        }}
      >
        {asking && <StudioNote tone="wait">{tStudio("uploadWarning")}</StudioNote>}
        {form.error !== null && <StudioNote tone="bad">{form.error}</StudioNote>}

        <StudioField label={t("lesson.title")}>
          {(field) => (
            <input
              {...field}
              required
              maxLength={255}
              value={form.title}
              onChange={(e) => form.setTitle(e.target.value)}
              placeholder={tStudio("titlePlaceholder")}
              className={fieldClass}
            />
          )}
        </StudioField>

        <div role="group" aria-label={t("lesson.type")} className="grid grid-cols-1 gap-2">
          <span aria-hidden className="text-studio-ink text-sm font-bold">
            {t("lesson.type")}
          </span>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {AUTHORABLE_LESSON_TYPES.map((kind) => {
              const Icon = LESSON_ICON[kind];
              const on = kind === type;
              return (
                <button
                  key={kind}
                  type="button"
                  aria-pressed={on}
                  // Another kind would take the upload off the screen half way.
                  disabled={uploading && !on}
                  onClick={() => form.setType(kind)}
                  className={cn(
                    "studio-focus studio-press rounded-studio-control flex min-h-12 min-w-0 items-center gap-2.5 border px-3 text-start text-[13px] font-bold disabled:cursor-default disabled:opacity-50 sm:text-sm",
                    on
                      ? "border-studio-blue bg-studio-tint text-studio-blue-ink"
                      : "border-studio-rule-strong text-studio-subtle hover:bg-studio-sunken hover:text-studio-blue-ink",
                  )}
                >
                  <Icon className="size-[18px] shrink-0" aria-hidden strokeWidth={1.85} />
                  <span className="min-w-0 [overflow-wrap:anywhere]">{t(`lesson.types.${kind}`)}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Hidden, not removed, for another kind: a video already sent is still there on the way back. */}
        <div role="group" aria-label={t("lesson.video")} hidden={type !== "VIDEO_UPLOAD"} className="grid grid-cols-1 gap-2">
          <span aria-hidden className="text-studio-ink text-sm font-bold">
            {t("lesson.video")}
          </span>
          <VideoUpload assetId={form.savedAssetId} onChange={form.setMediaAssetId} onUploadingChange={setUploading} />
        </div>
        {type === "YOUTUBE" && (
          <StudioField label={t("lesson.youtubeUrl")} hint={t("lesson.youtubeHint")}>
            {(field) => (
              <input
                {...field}
                inputMode="url"
                dir="ltr"
                value={form.youtubeUrl}
                onChange={(e) => form.setYoutubeUrl(e.target.value)}
                placeholder={t("lesson.youtubePlaceholder")}
                className={fieldClass}
              />
            )}
          </StudioField>
        )}
        {type === "TEXT" && (
          <StudioField label={t("lesson.body")}>
            {(field) => (
              <textarea
                {...field}
                rows={8}
                value={form.body}
                onChange={(e) => form.setBody(e.target.value)}
                placeholder={t("lesson.bodyPlaceholder")}
                className={textareaFieldClass}
              />
            )}
          </StudioField>
        )}
        {(type === "PDF" || type === "AUDIO") && (
          <StudioField label={t("lesson.url")} hint={tStudio("urlHint")}>
            {(field) => (
              <input
                {...field}
                inputMode="url"
                dir="ltr"
                value={form.url}
                onChange={(e) => form.setUrl(e.target.value)}
                placeholder={type === "PDF" ? t("lesson.urlPlaceholder") : "https://…/audio.mp3"}
                className={fieldClass}
              />
            )}
          </StudioField>
        )}
        {type === "QUIZ" && <StudioNote>{tStudio("quizNext")}</StudioNote>}

        <div className="border-studio-rule border-t pt-2">
          <StudioSwitch checked={form.isPreview} onChange={form.setIsPreview} label={tStudio("preview")} hint={tStudio("previewHint")} />
        </div>
      </form>
    </StudioDialog>
  );
}
