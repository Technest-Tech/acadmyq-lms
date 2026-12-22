"use client";

import { Archive, ArrowRight, Clapperboard, Globe, Lock, RotateCcw, Trash2, Undo2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { useAuth } from "@/components/auth-provider";
import { QuizBuilder } from "@/components/courses/quiz-builder";
import { useCourseEditor, type CourseEditorState } from "@/components/courses/use-course-editor";
import { COURSE_LEVELS, ensureLessonQuestions, type CourseLevel, type CourseSection, type Lesson } from "@/lib/api";
import { formatMoney } from "@/lib/money";
import { cn } from "@/lib/utils";
import { StudioButton, StudioIconButton } from "../button";
import { StudioEmpty, StudioNote, StudioSkeleton } from "../feedback";
import { StudioPageHeader, StudioPanel } from "../panel";
import { useStudioData } from "../studio-data";
import { ConfirmDialog } from "./confirm-dialog";
import { CourseContent } from "./course-content";
import { CourseStanding } from "./course-standing";
import { CoverArt } from "./cover-art";
import { fieldClass, StudioDisclosure, StudioField, StudioLines, StudioSwitch, textareaFieldClass } from "./fields";
import { LessonDialog } from "./lesson-dialog";
import { PriceInput } from "./price-field";
import { CoverUpload } from "./uploads";

/** How often a course with a video still in processing is read again, so its row settles by itself. */
const PROCESSING_POLL_MS = 15_000;

/** The three sales lists and how many lines each may hold (the API's own limits). */
const SALES_LISTS = [
  ["outcomes", 12],
  ["audience", 8],
  ["requirements", 8],
] as const;

/**
 * `/lms/courses/[id]` in the studio: the approved editor on the real course.
 *
 *   back + "edit course"
 *   where the course stands with a buyer   (CourseStanding)
 *   name, description      |  cover, with the name and price as a card shows them
 *   content                |  price, and under it how the course is opened
 *   the sales page (closed)|  archive and delete (closed)
 *   the bar that stays: what happened, save, publish
 *
 * Loading, saving, the outline and the publishing rules are `useCourseEditor`, shared with the
 * school's own editor. Someone without `course.manage` reads the same page with nothing to press.
 */
export function StudioCourseEditor({ courseId }: { courseId: string }) {
  const t = useTranslations("courses");
  const { can } = useAuth();
  return can("course.read") ? <Editor courseId={courseId} /> : <StudioEmpty icon={Lock} title={t("noAccess")} />;
}

function Editor({ courseId }: { courseId: string }) {
  const t = useTranslations("courses");
  const tStudio = useTranslations("studio.courses");
  const locale = useLocale();
  const router = useRouter();
  const { refresh: refreshStudio } = useStudioData();
  const editor = useCourseEditor(courseId);
  const { canManage, data, form, patchForm, busy, dirty, refresh, alert } = editor;

  const [lessonOpen, setLessonOpen] = useState<{ section: Pick<CourseSection, "id" | "title">; lesson?: Lesson } | null>(null);
  const [questionsOf, setQuestionsOf] = useState<Lesson | null>(null);
  const [leaving, setLeaving] = useState(false);

  const processing = data?.sections.some((s) => s.lessons.some((l) => l.media_status === "PROCESSING")) ?? false;
  useEffect(() => {
    if (!processing) return;
    const id = setInterval(() => {
      if (document.visibilityState !== "hidden") void refresh({ quiet: true });
    }, PROCESSING_POLL_MS);
    return () => clearInterval(id);
  }, [processing, refresh]);

  if (editor.notFound) {
    return (
      <StudioEmpty
        icon={Clapperboard}
        title={t("notFound")}
        hint={t("notFoundHint")}
        action={<StudioButton href="/lms/courses">{t("back")}</StudioButton>}
      />
    );
  }
  if (data === null) {
    return editor.loadFailed ? (
      <StudioNote
        tone="bad"
        data-testid="course-failed"
        action={
          <StudioButton size="sm" onClick={() => void refresh()}>
            {tStudio("retry")}
          </StudioButton>
        }
      >
        {tStudio("courseFailed")}
      </StudioNote>
    ) : (
      <EditorSkeleton />
    );
  }

  const { course, sections } = data;

  const back = () => (dirty ? setLeaving(true) : router.push("/lms/courses"));

  /** The first lesson needs a section to live in: one is made for it, and can be renamed later. */
  async function addLesson() {
    const last = sections[sections.length - 1];
    if (last !== undefined) {
      setLessonOpen({ section: last });
      return;
    }
    const title = tStudio("content.firstSection");
    const id = await editor.createSection(title);
    if (id !== null) setLessonOpen({ section: { id, title } });
  }

  async function publish() {
    // What is on screen is what gets published: unsaved edits are saved first, and a save that
    // fails stops here with its reason.
    if (dirty && !(await editor.saveDetails())) return;
    if (await editor.changeStatus("PUBLISHED", "alerts.published")) refreshStudio();
  }

  const price =
    form.price_minor === 0
      ? t("price.free")
      : formatMoney({ amount: form.price_minor, currency: course.currency }, locale, { trimZeroDecimals: true });
  const coverCaption = (
    <div className="flex items-start justify-between gap-3 text-[15px] leading-[1.7]">
      <strong className="text-studio-ink min-w-0 [overflow-wrap:anywhere]">{form.title.trim() || tStudio("name")}</strong>
      <b className="text-studio-blue shrink-0 whitespace-nowrap" data-testid="cover-price">
        {price}
      </b>
    </div>
  );
  const optional = t("form.optional");
  const written = SALES_LISTS.filter(([key]) => form[key].some((line) => line.trim() !== "")).length;
  const salesFilled = [form.subtitle.trim(), form.level, form.category.trim()].filter(Boolean).length + written;

  return (
    <div data-testid="studio-course-editor">
      <div className="flex items-start gap-1">
        <StudioIconButton icon={ArrowRight} label={t("back")} onClick={back} className="-ms-2 mt-[-3px] md:mt-px ltr:[&_svg]:rotate-180" />
        <StudioPageHeader title={canManage ? tStudio("editTitle") : course.title} className="flex-1" />
      </div>

      <CourseStanding editor={editor} onAddLesson={() => void addLesson()} />

      <div className="grid grid-cols-1 items-start gap-[14px] md:gap-5 lg:grid-cols-[minmax(0,1.55fr)_minmax(280px,1fr)] xl:grid-cols-[minmax(0,1.83fr)_minmax(300px,1fr)]">
        <div className="grid min-w-0 grid-cols-1 gap-[14px] md:gap-5">
          <StudioPanel title={t("editor.details")} data-testid="course-details">
            <div className="grid grid-cols-1 gap-5">
              <StudioField label={tStudio("name")}>
                {(field) => (
                  <input
                    {...field}
                    maxLength={255}
                    value={form.title}
                    disabled={!canManage}
                    onChange={(e) => patchForm({ title: e.target.value })}
                    placeholder={t("form.titlePlaceholder")}
                    className={fieldClass}
                  />
                )}
              </StudioField>
              <StudioField label={tStudio("description")}>
                {(field) => (
                  <textarea
                    {...field}
                    rows={4}
                    value={form.description}
                    disabled={!canManage}
                    onChange={(e) => patchForm({ description: e.target.value })}
                    placeholder={t("form.descriptionPlaceholder")}
                    className={textareaFieldClass}
                  />
                )}
              </StudioField>
            </div>
          </StudioPanel>

          <CourseContent
            editor={editor}
            onAddFirst={() => void addLesson()}
            onLesson={(section, lesson) => setLessonOpen({ section, lesson })}
            onQuestions={setQuestionsOf}
          />

          <StudioDisclosure
            data-testid="course-sales"
            title={t("sales.label")}
            summary={salesFilled > 0 ? tStudio("sales.filled", { count: salesFilled }) : tStudio("sales.none")}
          >
            <p className="text-studio-muted -mt-2 text-[13px] leading-[1.7]">{t("sales.hint")}</p>
            <StudioField label={t("form.subtitle")} optional={optional}>
              {(field) => (
                <input
                  {...field}
                  maxLength={255}
                  value={form.subtitle}
                  disabled={!canManage}
                  onChange={(e) => patchForm({ subtitle: e.target.value })}
                  placeholder={t("form.subtitlePlaceholder")}
                  className={fieldClass}
                />
              )}
            </StudioField>
            <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
              <StudioField label={t("sales.level")} optional={optional}>
                {(field) => (
                  <select
                    {...field}
                    value={form.level}
                    disabled={!canManage}
                    onChange={(e) => patchForm({ level: e.target.value as "" | CourseLevel })}
                    className={fieldClass}
                  >
                    <option value="">{t("sales.levelNone")}</option>
                    {COURSE_LEVELS.map((level) => (
                      <option key={level} value={level}>
                        {t(`sales.levels.${level}`)}
                      </option>
                    ))}
                  </select>
                )}
              </StudioField>
              <StudioField label={t("sales.category")} optional={optional} hint={t("sales.categoryHint")}>
                {(field) => (
                  <input
                    {...field}
                    maxLength={80}
                    value={form.category}
                    disabled={!canManage}
                    onChange={(e) => patchForm({ category: e.target.value })}
                    className={fieldClass}
                  />
                )}
              </StudioField>
            </div>
            {SALES_LISTS.map(([key, max]) => (
              <StudioLines
                key={key}
                label={t(`sales.${key}`)}
                hint={t(`sales.${key}Hint`)}
                optional={optional}
                items={form[key]}
                onChange={(items) => patchForm({ [key]: items })}
                disabled={!canManage}
                placeholder={t(`sales.${key}Placeholder`)}
                addLabel={t("sales.add")}
                removeLabel={(n) => tStudio("sales.remove", { n })}
                max={max}
                maxLabel={t("sales.max")}
              />
            ))}
          </StudioDisclosure>
        </div>

        <div className="grid min-w-0 grid-cols-1 gap-[14px] md:gap-5">
          <StudioPanel title={tStudio("cover.title")} data-testid="course-cover">
            {canManage ? (
              <CoverUpload url={course.cover_image_path} onChange={editor.setCover} onBusyChange={editor.setCoverUploading}>
                {coverCaption}
              </CoverUpload>
            ) : (
              <div className="grid grid-cols-1 gap-4">
                <div className="rounded-studio-control bg-studio-sunken relative aspect-[2.1] w-full overflow-hidden">
                  <CoverArt url={course.cover_image_path} />
                </div>
                {coverCaption}
              </div>
            )}
          </StudioPanel>

          <StudioPanel title={tStudio("price.title")} data-testid="course-price-panel">
            <PriceInput
              key={editor.formSeed}
              defaultMinor={course.price_minor}
              currency={course.currency}
              disabled={!canManage}
              onChange={(minor) => patchForm({ price_minor: minor })}
            />
            {/* Only a priced course has a door to choose: a free one is one press for anyone. */}
            {form.price_minor > 0 && (
              <div className="border-studio-rule mt-5 border-t pt-3">
                <h3 className="text-studio-ink pt-1 text-sm font-bold">{tStudio("channels.title")}</h3>
                <div className="divide-studio-rule divide-y">
                  <StudioSwitch
                    checked={form.checkout_enabled}
                    disabled={!canManage}
                    onChange={(checkout_enabled) => patchForm({ checkout_enabled })}
                    label={tStudio("channels.checkout")}
                    hint={
                      // `sells_online` is false for a saved free course too: only a priced one can say
                      // that the missing piece is the payment method.
                      !course.is_free && course.checkout_enabled && course.sells_online === false && form.checkout_enabled
                        ? tStudio("channels.noMethods")
                        : tStudio("channels.checkoutHint")
                    }
                  />
                  <StudioSwitch
                    checked={form.code_enabled}
                    disabled={!canManage}
                    onChange={(code_enabled) => patchForm({ code_enabled })}
                    label={t("channels.code")}
                    hint={tStudio("channels.codeHint")}
                  />
                </div>
                {!form.checkout_enabled && !form.code_enabled && (
                  <StudioNote tone="wait" data-testid="no-channel">
                    {tStudio("channels.noneWarning")}
                  </StudioNote>
                )}
              </div>
            )}
          </StudioPanel>

          {canManage && (
            <StudioDisclosure title={tStudio("manage.title")} summary={tStudio("manage.summary")} data-testid="course-manage">
              {course.status !== "ARCHIVED" && (
                <div className="grid grid-cols-1 gap-2.5">
                  <p className="text-studio-muted text-[13px] leading-[1.8]">{t("editor.statusHint.ARCHIVED")}</p>
                  <StudioButton icon={Archive} block disabled={busy} onClick={() => void editor.changeStatus("ARCHIVED", "alerts.archived")}>
                    {t("editor.archive")}
                  </StudioButton>
                </div>
              )}
              <StudioButton kind="danger" icon={Trash2} block disabled={busy} onClick={editor.askDeleteCourse}>
                {t("editor.deleteCourse")}
              </StudioButton>
            </StudioDisclosure>
          )}
        </div>
      </div>

      {canManage && <SaveBar editor={editor} onPublish={() => void publish()} />}

      {lessonOpen !== null && (
        <LessonDialog
          courseId={courseId}
          sectionId={lessonOpen.section.id}
          sectionTitle={lessonOpen.section.title}
          lesson={lessonOpen.lesson}
          onClose={() => setLessonOpen(null)}
          onSaved={() => {
            const added = lessonOpen.lesson === undefined;
            setLessonOpen(null);
            void refresh();
            editor.showAlert("success", added ? t("alerts.lessonAdded") : t("alerts.saved"));
          }}
        />
      )}

      {questionsOf !== null && (
        <QuizBuilder
          courseId={courseId}
          quizId={questionsOf.quiz_id}
          lessonTitle={questionsOf.type === "QUIZ" ? undefined : questionsOf.title}
          ensureQuizId={
            questionsOf.type === "QUIZ"
              ? undefined
              : async () => (await ensureLessonQuestions(courseId, questionsOf.id)).quizId
          }
          onClose={() => setQuestionsOf(null)}
          onSaved={() => {
            setQuestionsOf(null);
            // Each row shows its question count, so the outline is read again.
            void refresh();
            editor.showAlert("success", t("alerts.saved"));
          }}
        />
      )}

      <ConfirmDialog
        open={editor.confirm !== null}
        title={editor.confirm?.message ?? ""}
        body={t("confirm.irreversible")}
        confirmLabel={t("delete")}
        busy={busy}
        error={alert?.variant === "error" ? alert.message : null}
        onCancel={() => {
          editor.dismissAlert();
          editor.cancelConfirm();
        }}
        onConfirm={() => void editor.runConfirm()}
      />

      <ConfirmDialog
        open={leaving}
        title={tStudio("leave.title")}
        body={tStudio("leave.body")}
        confirmLabel={tStudio("leave.confirm")}
        busy={false}
        onCancel={() => setLeaving(false)}
        onConfirm={() => router.push("/lms/courses")}
      />
    </div>
  );
}

/**
 * The bar that stays at the foot of the page. At its start, the one thing worth saying now: what
 * went wrong, what was just done, or what is still unsaved. At its end, save and publish: one of
 * them is the page's main action, by where the course is.
 */
function SaveBar({ editor, onPublish }: { editor: CourseEditorState; onPublish: () => void }) {
  const t = useTranslations("courses");
  const tStudio = useTranslations("studio.courses.bar");
  const { data, alert, dirty, busy, canSave, canPublish, form, coverUploading } = editor;
  if (data === null) return null;
  const { status } = data.course;
  const published = status === "PUBLISHED";

  const line =
    alert !== null
      ? { tone: alert.variant === "error" ? "bad" : "ok", text: alert.message }
      : form.title.trim() === ""
        ? { tone: "bad", text: tStudio("needsName") }
        : coverUploading
          ? { tone: "muted", text: tStudio("coverUploading") }
          : dirty
            ? { tone: "wait", text: tStudio("unsaved") }
            : !published && !canPublish
              ? { tone: "muted", text: t("editor.publishHint") }
              : null;

  const save = (kind: "primary" | "outline") => (
    <StudioButton
      kind={kind}
      disabled={busy || !dirty || !canSave}
      onClick={() => void editor.saveDetails()}
      className="max-sm:flex-1"
      data-testid="save-course"
    >
      {status === "DRAFT" ? tStudio("saveDraft") : t("form.save")}
    </StudioButton>
  );

  return (
    <div
      data-testid="save-bar"
      className="bg-studio-surface border-studio-rule sticky bottom-3 z-10 mt-[14px] flex flex-wrap items-center justify-end gap-2.5 rounded-[14px] border p-[13px] md:mt-5"
    >
      <p
        role={line?.tone === "bad" ? "alert" : "status"}
        className={cn(
          "min-w-0 flex-1 basis-52 text-sm leading-[1.7] font-bold empty:hidden",
          line?.tone === "bad" && "text-studio-bad",
          line?.tone === "ok" && "text-studio-ok",
          line?.tone === "wait" && "text-studio-wait",
          line?.tone === "muted" && "text-studio-muted font-normal",
        )}
      >
        {line?.text}
      </p>
      {published ? (
        <>
          <StudioButton icon={Undo2} disabled={busy} onClick={() => void editor.changeStatus("DRAFT", "alerts.unpublished")} className="max-sm:flex-1">
            {t("editor.unpublish")}
          </StudioButton>
          {save("primary")}
        </>
      ) : (
        <>
          {status === "ARCHIVED" && (
            <StudioButton icon={RotateCcw} disabled={busy} onClick={() => void editor.changeStatus("DRAFT", "alerts.unpublished")} className="max-sm:flex-1">
              {t("editor.restore")}
            </StudioButton>
          )}
          {(status === "DRAFT" || dirty) && save("outline")}
          <StudioButton
            kind="primary"
            icon={Globe}
            disabled={busy || !canPublish || !canSave}
            onClick={onPublish}
            className="max-sm:flex-1"
            data-testid="publish-course"
          >
            {tStudio("publish")}
          </StudioButton>
        </>
      )}
    </div>
  );
}

function EditorSkeleton() {
  return (
    <div data-testid="course-loading" className="grid grid-cols-1 gap-5">
      <StudioSkeleton className="h-10 w-52" />
      <StudioSkeleton className="rounded-studio h-28 w-full" />
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1.55fr)_minmax(280px,1fr)]">
        <StudioSkeleton className="rounded-studio h-96 w-full" />
        <StudioSkeleton className="rounded-studio h-72 w-full" />
      </div>
    </div>
  );
}
