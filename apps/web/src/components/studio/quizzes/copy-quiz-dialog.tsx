"use client";

import { Copy, Library } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { useCoursePick } from "@/components/courses/use-learner-intake";
import { CATEGORY_LENGTH, useQuizCopies } from "@/components/courses/use-question-bank";
import type { QuizRow } from "@/lib/api";
import { StudioButton } from "../button";
import { fieldClass, StudioField } from "../courses/fields";
import { StudioDialog } from "../dialog";
import { StudioNote } from "../feedback";

/**
 * A quiz used again. `to="course"`: the whole of it, as a new quiz lesson at the end of another course.
 * `to="bank"`: its questions, copied into the question bank. Either way the first quiz stays as it is.
 */
export function CopyQuizDialog({
  quiz,
  name,
  to,
  onClose,
  onDone,
}: {
  quiz: QuizRow;
  name: string;
  to: "course" | "bank";
  onClose: () => void;
  /** What to tell the trainer, once it is done. */
  onDone: (message: string) => void;
}) {
  const t = useTranslations(`studio.quizzes.copy.${to}`);
  const tQuiz = useTranslations("courses.quiz");
  const copies = useQuizCopies();
  const { courses, failed } = useCoursePick();
  const [courseId, setCourseId] = useState("");
  const [category, setCategory] = useState("");
  // Somewhere else: a second copy in its own course is made from the course editor.
  const others = (courses ?? []).filter((course) => course.id !== quiz.course_id);

  async function submit() {
    if (to === "course") {
      const made = await copies.toCourse(quiz.id, courseId);
      const course = others.find((c) => c.id === courseId);
      if (made !== null) onDone(t("done", { course: course?.title ?? "" }));
    } else {
      const made = await copies.toBank(quiz.id, category);
      if (made !== null) onDone(made.added === 0 ? t("nothing") : t("done", made));
    }
  }

  return (
    <StudioDialog
      open
      size="md"
      onClose={onClose}
      title={t("title")}
      description={name}
      footer={
        <>
          <StudioButton kind="quiet" disabled={copies.busy} onClick={onClose}>
            {tQuiz("cancel")}
          </StudioButton>
          <StudioButton
            kind="primary"
            icon={to === "course" ? Copy : Library}
            disabled={copies.busy || (to === "course" && courseId === "")}
            onClick={() => void submit()}
            data-testid="copy-quiz-submit"
          >
            {t("submit")}
          </StudioButton>
        </>
      }
    >
      <div className="grid grid-cols-1 gap-4" data-testid="copy-quiz">
        {copies.error !== null && <StudioNote tone="bad">{copies.error}</StudioNote>}
        <p className="text-studio-muted text-sm leading-[1.8]">{t("hint")}</p>
        {to === "course" ? (
          failed ? (
            <StudioNote tone="bad">{t("coursesFailed")}</StudioNote>
          ) : courses !== null && others.length === 0 ? (
            <StudioNote>{t("noCourses")}</StudioNote>
          ) : (
            <StudioField label={t("course")}>
              {(field) => (
                <select
                  {...field}
                  value={courseId}
                  disabled={courses === null}
                  onChange={(e) => setCourseId(e.target.value)}
                  className={fieldClass}
                >
                  <option value="">{t("pick")}</option>
                  {others.map((course) => (
                    <option key={course.id} value={course.id}>
                      {course.title}
                    </option>
                  ))}
                </select>
              )}
            </StudioField>
          )
        ) : (
          <StudioField label={t("category")} hint={t("categoryHint")} optional={t("optional")}>
            {(field) => (
              <input
                {...field}
                maxLength={CATEGORY_LENGTH}
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className={fieldClass}
              />
            )}
          </StudioField>
        )}
      </div>
    </StudioDialog>
  );
}
