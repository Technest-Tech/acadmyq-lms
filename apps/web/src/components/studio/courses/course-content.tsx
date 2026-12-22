"use client";

import { ChevronDown, ChevronUp, Ellipsis, Eye, GripVertical, Layers, ListChecks, Pencil, Plus, Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState, type DragEvent, type ReactNode } from "react";
import type { CourseEditorState } from "@/components/courses/use-course-editor";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { CourseSection, Lesson } from "@/lib/api";
import { cn } from "@/lib/utils";
import { StudioButton, StudioIconButton } from "../button";
import { StudioDialog } from "../dialog";
import { StudioChip, StudioEmpty } from "../feedback";
import { StudioPanel } from "../panel";
import { fieldClass, StudioField } from "./fields";
import { LESSON_ICON } from "./lesson-kind";

/** A section longer than this opens on its first lessons, with the rest one press away. */
const FOLD = 6;

type Dragged = { list: string; index: number };
type Direction = "up" | "down";

/** The list the sections themselves are in, beside each section's own list of lessons. */
const SECTIONS = "sections";

const NONE: CourseSection[] = [];

/**
 * The course's content: sections, and the lessons in each. Everything here is stored as it changes,
 * apart from the "save" bar. Order changes by dragging a row, or by its up and down buttons, which
 * keep the keyboard's place on the row they moved and say where it went.
 */
export function CourseContent({
  editor,
  onAddFirst,
  onLesson,
  onQuestions,
}: {
  editor: CourseEditorState;
  onAddFirst: () => void;
  onLesson: (section: CourseSection, lesson?: Lesson) => void;
  onQuestions: (lesson: Lesson) => void;
}) {
  const t = useTranslations("courses");
  const tStudio = useTranslations("studio.courses.content");
  const { canManage, data, busy } = editor;
  const sections = data?.sections ?? NONE;

  const [newSection, setNewSection] = useState("");
  const [renaming, setRenaming] = useState<{ id: string; title: string } | null>(null);
  const [unfolded, setUnfolded] = useState<ReadonlySet<string>>(new Set());
  const [dragged, setDragged] = useState<Dragged | null>(null);
  const [over, setOver] = useState<number | null>(null);
  const [said, setSaid] = useState("");

  const root = useRef<HTMLDivElement>(null);
  const refocus = useRef<{ id: string; direction: Direction } | null>(null);
  const counts = useRef<Record<string, number>>({});

  // After a move the browser drops the focus of the row that travelled: hand it back, to the same
  // button, or to the other one when the row reached the end of its list.
  useEffect(() => {
    const target = refocus.current;
    refocus.current = null;
    if (target !== null) {
      const button = (direction: Direction) =>
        root.current?.querySelector<HTMLButtonElement>(`[data-move="${target.id}:${direction}"]:not(:disabled)`);
      (button(target.direction) ?? button(target.direction === "up" ? "down" : "up"))?.focus();
    }
  }, [sections]);

  // A lesson just added at the end of a folded section is not hidden behind "show all".
  useEffect(() => {
    const before = counts.current;
    const grown = sections.filter((s) => before[s.id] !== undefined && s.lessons.length > before[s.id]!).map((s) => s.id);
    counts.current = Object.fromEntries(sections.map((s) => [s.id, s.lessons.length]));
    if (grown.length > 0) setUnfolded((current) => new Set([...current, ...grown]));
  }, [sections]);

  const unfold = (id: string) => setUnfolded((current) => new Set([...current, id]));

  /** One move, whichever way it was asked for. `list` is SECTIONS, or the section the lesson is in. */
  function move(list: string, from: number, to: number, focus?: { id: string; direction: Direction }) {
    const items: readonly { title: string }[] = list === SECTIONS ? sections : (sections.find((s) => s.id === list)?.lessons ?? []);
    const item = items[from];
    if (item === undefined || from === to || to < 0 || to >= items.length) return;
    if (focus !== undefined) refocus.current = focus;
    if (list === SECTIONS) {
      editor.moveSection(from, to);
    } else {
      if (to >= FOLD) unfold(list);
      editor.moveLesson(list, from, to);
    }
    setSaid(tStudio("moved", { title: item.title, position: to + 1, total: items.length }));
  }

  /** What makes a row draggable within its own list, and a place to drop on. */
  const dragProps = (list: string, index: number) =>
    canManage
      ? {
          draggable: true,
          onDragStart: (e: DragEvent) => {
            e.stopPropagation();
            e.dataTransfer.effectAllowed = "move";
            // Firefox starts no drag without data.
            e.dataTransfer.setData("text/plain", String(index));
            setDragged({ list, index });
          },
          onDragEnd: () => {
            setDragged(null);
            setOver(null);
          },
        }
      : {};
  const dropProps = (list: string, index: number) =>
    dragged?.list === list
      ? {
          onDragOver: (e: DragEvent) => {
            e.preventDefault();
            if (over !== index) setOver(index);
          },
          onDrop: (e: DragEvent) => {
            e.preventDefault();
            move(list, dragged.index, index);
            setDragged(null);
            setOver(null);
          },
        }
      : {};
  const dropMark = (list: string, index: number) =>
    dragged?.list === list && over === index && dragged.index !== index
      ? "bg-studio-tint outline-studio-blue outline-2 outline-dashed -outline-offset-2"
      : dragged?.list === list && dragged.index === index
        ? "opacity-50"
        : "";

  const moveButtons = (list: string, id: string, title: string, index: number, total: number) =>
    (["up", "down"] as const).map((direction) => {
      const to = direction === "up" ? index - 1 : index + 1;
      const last = to < 0 || to >= total;
      return (
        <StudioIconButton
          key={direction}
          icon={direction === "up" ? ChevronUp : ChevronDown}
          label={tStudio(direction === "up" ? "moveUp" : "moveDown", { title })}
          data-move={`${id}:${direction}`}
          disabled={last}
          onClick={() => move(list, index, to, { id, direction })}
          // The place is kept, so the buttons of every row stay in one column.
          className={cn(last && "invisible", total < 2 && "hidden")}
        />
      );
    });

  return (
    <StudioPanel
      id="course-content"
      data-testid="course-content"
      title={tStudio("title")}
      aside={<span className="text-studio-muted text-[13px]">{t("lessonCount", { count: editor.lessonCount })}</span>}
    >
      <div ref={root} className="grid grid-cols-1 gap-5">
        <p role="status" className="sr-only">
          {said}
        </p>

        {sections.length === 0 ? (
          <StudioEmpty
            compact
            icon={Layers}
            title={tStudio("empty")}
            hint={canManage ? tStudio("emptyHint") : undefined}
            action={
              canManage ? (
                <StudioButton kind="soft" icon={Plus} disabled={busy} onClick={onAddFirst} data-testid="add-first-lesson">
                  {tStudio("addFirst")}
                </StudioButton>
              ) : undefined
            }
          />
        ) : (
          sections.map((section, si) => {
            const foldable = section.lessons.length > FOLD;
            const hidden = section.lessons.slice(FOLD);
            // A video that failed is never folded away: it needs its trainer.
            const open = !foldable || unfolded.has(section.id) || hidden.some((l) => l.media_status === "FAILED");
            const shown = open ? section.lessons : section.lessons.slice(0, FOLD);
            return (
              <section key={section.id} data-testid="course-section" aria-label={section.title} className="min-w-0">
                <header
                  {...dragProps(SECTIONS, si)}
                  {...dropProps(SECTIONS, si)}
                  className={cn(
                    "bg-studio-sunken rounded-studio-control flex min-h-12 items-center gap-1 ps-3 pe-1",
                    canManage && "cursor-grab",
                    dropMark(SECTIONS, si),
                  )}
                >
                  {canManage && sections.length > 1 && <Grip />}
                  <h3 className="text-studio-ink min-w-0 flex-1 py-2 text-sm leading-[1.6] font-bold [overflow-wrap:anywhere]">
                    {section.title}
                    <span className="text-studio-muted ms-2 text-[13px] font-normal whitespace-nowrap">
                      {t("lessonCount", { count: section.lessons.length })}
                    </span>
                  </h3>
                  {canManage && (
                    <div className="flex shrink-0 items-center">
                      {moveButtons(SECTIONS, section.id, section.title, si, sections.length)}
                      <RowMenu label={tStudio("options", { title: section.title })}>
                        <DropdownMenuItem onClick={() => setRenaming({ id: section.id, title: section.title })}>
                          <Pencil aria-hidden />
                          {t("editor.renameSection")}
                        </DropdownMenuItem>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem destructive onClick={() => editor.askDeleteSection(section.id)}>
                          <Trash2 aria-hidden />
                          {t("editor.deleteSection")}
                        </DropdownMenuItem>
                      </RowMenu>
                    </div>
                  )}
                </header>

                {section.lessons.length === 0 ? (
                  <p className="text-studio-muted py-3 text-sm">{t("editor.noLessons")}</p>
                ) : (
                  <ul className="divide-studio-rule border-studio-rule divide-y border-b">
                    {shown.map((lesson, li) => (
                      <li
                        key={lesson.id}
                        data-testid="lesson-row"
                        {...dragProps(section.id, li)}
                        {...dropProps(section.id, li)}
                        className={cn("flex min-h-14 flex-wrap items-center gap-x-2 gap-y-1 py-1.5 sm:gap-x-2.5", canManage && "cursor-grab", dropMark(section.id, li))}
                      >
                        {canManage && <Grip />}
                        <LessonLine
                          lesson={lesson}
                          canManage={canManage}
                          onOpen={() => onLesson(section, lesson)}
                          onQuestions={() => onQuestions(lesson)}
                        />
                        {canManage && (
                          <div className="ms-auto flex shrink-0 items-center">
                            {moveButtons(section.id, lesson.id, lesson.title, li, section.lessons.length)}
                            <StudioIconButton
                              icon={Trash2}
                              label={tStudio("deleteNamed", { title: lesson.title })}
                              onClick={() => editor.askDeleteLesson(lesson.id)}
                              className="hidden xl:inline-flex"
                            />
                            <RowMenu label={tStudio("options", { title: lesson.title })}>
                              <DropdownMenuItem onClick={() => onLesson(section, lesson)}>
                                <Pencil aria-hidden />
                                {t("lesson.editTitle")}
                              </DropdownMenuItem>
                              {canAskQuestions(lesson) && (
                                <DropdownMenuItem onClick={() => onQuestions(lesson)}>
                                  <ListChecks aria-hidden />
                                  {lesson.type === "QUIZ"
                                    ? t("quiz.title")
                                    : (lesson.question_count ?? 0) > 0
                                      ? t("quiz.editQuestions")
                                      : t("quiz.addQuestions")}
                                </DropdownMenuItem>
                              )}
                              <DropdownMenuSeparator />
                              <DropdownMenuItem destructive onClick={() => editor.askDeleteLesson(lesson.id)}>
                                <Trash2 aria-hidden />
                                {t("editor.deleteLesson")}
                              </DropdownMenuItem>
                            </RowMenu>
                          </div>
                        )}
                      </li>
                    ))}
                  </ul>
                )}

                <div className="flex flex-wrap items-center gap-2 pt-2">
                  {canManage && (
                    <StudioButton
                      kind="soft"
                      size="sm"
                      icon={Plus}
                      onClick={() => onLesson(section)}
                      aria-label={tStudio("addLessonTo", { section: section.title })}
                    >
                      {t("editor.addLesson")}
                    </StudioButton>
                  )}
                  {!open && (
                    <StudioButton kind="quiet" size="sm" icon={ChevronDown} onClick={() => unfold(section.id)}>
                      {tStudio("showAll", { count: section.lessons.length })}
                    </StudioButton>
                  )}
                </div>
              </section>
            );
          })
        )}

        {canManage && sections.length > 0 && (
          <form
            className="border-studio-rule flex flex-wrap items-end gap-2.5 border-t pt-5"
            onSubmit={(e) => {
              e.preventDefault();
              if (busy || newSection.trim() === "") return;
              void editor.createSection(newSection).then((id) => {
                if (id !== null) setNewSection("");
              });
            }}
          >
            <StudioField label={tStudio("newSection")} className="flex-1 basis-52">
              {(field) => (
                <input
                  {...field}
                  value={newSection}
                  maxLength={255}
                  onChange={(e) => setNewSection(e.target.value)}
                  placeholder={tStudio("newSectionPlaceholder")}
                  className={fieldClass}
                />
              )}
            </StudioField>
            <StudioButton type="submit" icon={Plus} disabled={busy || newSection.trim() === ""} className="min-h-12">
              {t("editor.addSection")}
            </StudioButton>
          </form>
        )}
      </div>

      <StudioDialog
        open={renaming !== null}
        onClose={() => setRenaming(null)}
        title={tStudio("renameSection")}
        size="sm"
        footer={
          <>
            <StudioButton kind="quiet" onClick={() => setRenaming(null)} disabled={busy}>
              {t("form.cancel")}
            </StudioButton>
            <StudioButton kind="primary" type="submit" form="rename-section" disabled={busy || !renaming?.title.trim()}>
              {t("form.save")}
            </StudioButton>
          </>
        }
      >
        <form
          id="rename-section"
          onSubmit={(e) => {
            e.preventDefault();
            if (busy || !renaming?.title.trim()) return;
            void editor.renameSection(renaming.id, renaming.title).then((done) => {
              if (done) setRenaming(null);
            });
          }}
        >
          <StudioField label={t("editor.sectionTitle")}>
            {(field) => (
              <input
                {...field}
                maxLength={255}
                value={renaming?.title ?? ""}
                onChange={(e) => setRenaming((r) => (r ? { ...r, title: e.target.value } : r))}
                className={fieldClass}
              />
            )}
          </StudioField>
        </form>
      </StudioDialog>
    </StudioPanel>
  );
}

/** A quiz lesson is answered through its quiz; every other lesson may carry a few questions. */
const canAskQuestions = (lesson: Lesson) => lesson.type !== "QUIZ" || lesson.quiz_id !== null;

/** Shows that a row can be dragged. The buttons beside it do the same for a keyboard or a finger. */
function Grip() {
  return <GripVertical className="text-studio-subtle size-[18px] shrink-0" aria-hidden strokeWidth={1.85} data-testid="grip" />;
}

function RowMenu({ label, children }: { label: string; children: ReactNode }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger>
        <StudioIconButton icon={Ellipsis} label={label} />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="studio min-w-52 [&_[role=menuitem]]:min-h-10">
        {children}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** A lesson's name (which opens it), its kind, and what a trainer has to know without opening it. */
function LessonLine({
  lesson,
  canManage,
  onOpen,
  onQuestions,
}: {
  lesson: Lesson;
  canManage: boolean;
  onOpen: () => void;
  onQuestions: () => void;
}) {
  const t = useTranslations("courses");
  const tStudio = useTranslations("studio.courses.content");
  const Icon = LESSON_ICON[lesson.type] ?? LESSON_ICON.TEXT;
  const questions = lesson.question_count ?? 0;
  const emptyQuiz = lesson.type === "QUIZ" && questions === 0;

  return (
    <>
      <Icon className="text-studio-blue size-[18px] shrink-0 max-sm:hidden" aria-hidden strokeWidth={1.85} />
      <div className="min-w-0 flex-1 basis-28">
        {canManage ? (
          <button
            type="button"
            onClick={onOpen}
            className="studio-focus text-studio-ink hover:text-studio-blue block min-h-6 max-w-full rounded-[4px] text-start text-sm leading-[1.6] max-sm:min-h-10 [overflow-wrap:anywhere]"
          >
            {lesson.title}
          </button>
        ) : (
          <p className="text-studio-ink text-sm leading-[1.6] [overflow-wrap:anywhere]">{lesson.title}</p>
        )}
        <p className="text-studio-muted flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] leading-[1.7]">
          <span>{t(`lesson.types.${lesson.type}`)}</span>
          {questions > 0 && <span>{t("quiz.questionCount", { n: questions })}</span>}
          {lesson.is_preview && (
            <StudioChip tone="info" dot={false} className="gap-1 px-2 py-0.5">
              <Eye className="size-3.5" aria-hidden />
              {t("editor.preview")}
            </StudioChip>
          )}
          {lesson.media_status === "PROCESSING" && <StudioChip tone="wait">{t("editor.mediaProcessing")}</StudioChip>}
          {lesson.media_status === "FAILED" && <StudioChip tone="bad">{t("editor.mediaFailed")}</StudioChip>}
        </p>
        {canManage && lesson.media_status === "FAILED" && (
          <StudioButton kind="outline" size="sm" onClick={onOpen} className="mt-1.5" data-testid="fix-video">
            {tStudio("fixVideo")}
          </StudioButton>
        )}
        {canManage && emptyQuiz && canAskQuestions(lesson) && (
          <StudioButton kind="outline" size="sm" icon={ListChecks} onClick={onQuestions} className="mt-1.5">
            {t("quiz.build")}
          </StudioButton>
        )}
      </div>
    </>
  );
}
