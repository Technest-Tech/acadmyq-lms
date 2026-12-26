"use client";

import {
  AlarmClock,
  BellRing,
  CalendarClock,
  Check,
  CheckCheck,
  ListTodo,
  Loader2,
  Pencil,
  Plus,
  RotateCcw,
  Trash2,
  type LucideIcon,
} from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useCallback, useEffect, useMemo, useState } from "react";
import { EmptyState } from "@/components/admin/empty-state";
import { Field, fieldClass } from "@/components/admin/field";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { SegmentTile, type TileTone } from "@/components/ui/segment-tile";
import { useToast } from "@/components/ui/toast";
import { academyNow } from "@/lib/academy-clock";
import { ApiError } from "@/lib/api";
import { formatNumber } from "@/lib/money";
import {
  TASK_NOTE_MAX,
  TASK_TITLE_MAX,
  createTask,
  deleteTask,
  finishTask,
  getDoneTasks,
  getOpenTasks,
  reopenTask,
  updateTask,
  type AcademyTask,
} from "@/lib/tasks-api";
import { formatLocalDateTime, formatRelativeTime } from "@/lib/time";
import { cn } from "@/lib/utils";
import { WhenPicker, isoOf, whenOf, type When } from "./when-picker";

type View = "waiting" | "later" | "done";

const noteClass = cn(fieldClass, "h-auto min-h-20 resize-y py-2 leading-relaxed");

/** Tells the menu's badge to read again: a task was added, moved or finished. */
function announceTasksChange() {
  if (typeof window !== "undefined") window.dispatchEvent(new Event("tasks:changed"));
}

const waitsAt = (task: AcademyTask, now: number) => task.due_at === null || new Date(task.due_at).getTime() <= now;

/**
 * متابعة المهام (/tasks): whatever the office has to come back to, in one list everyone in management
 * and supervision shares. A task waits until someone finishes it; given a later time it steps aside
 * and comes back by itself when that time arrives, on this page and on the menu's badge.
 */
export function TasksPage() {
  const t = useTranslations("tasks");
  const locale = useLocale();
  const toast = useToast();

  const [open, setOpen] = useState<AcademyTask[] | null>(null);
  const [done, setDone] = useState<{ rows: AcademyTask[]; page: number; more: boolean } | null>(null);
  const [doneCount, setDoneCount] = useState(0);
  const [error, setError] = useState(false);
  const [view, setView] = useState<View>("waiting");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ task: AcademyTask; focus: "words" | "when" } | null>(null);
  const [removing, setRemoving] = useState<AcademyTask | null>(null);
  const [now, setNow] = useState(() => academyNow().getTime());

  const load = useCallback(async () => {
    try {
      const list = await getOpenTasks();
      setOpen(list.rows);
      setDoneCount(list.counts.done);
      setNow(academyNow().getTime());
      setError(false);
    } catch {
      setError(true);
    }
  }, []);

  const loadDone = useCallback(async (page: number) => {
    try {
      const list = await getDoneTasks(page);
      setDone((prev) => ({ rows: page === 1 || prev === null ? list.rows : [...prev.rows, ...list.rows], page, more: list.more }));
      setDoneCount(list.counts.done);
      setError(false);
    } catch {
      setError(true);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (view === "done") void loadDone(1);
  }, [view, loadDone]);

  // Others work the same list, and a later task's time comes while the page sits open.
  useEffect(() => {
    const id = setInterval(() => {
      if (document.visibilityState !== "hidden") void load();
    }, 60_000);
    return () => clearInterval(id);
  }, [load]);

  const waiting = useMemo(() => (open ?? []).filter((task) => waitsAt(task, now)), [open, now]);
  const later = useMemo(() => (open ?? []).filter((task) => !waitsAt(task, now)), [open, now]);
  const rows = view === "waiting" ? waiting : view === "later" ? later : (done?.rows ?? []);
  const loading = view === "done" ? done === null : open === null;

  const changed = async () => {
    announceTasksChange();
    await Promise.all([load(), view === "done" ? loadDone(1) : Promise.resolve()]);
  };

  const run = async (id: string, work: () => Promise<unknown>, said: string) => {
    setBusyId(id);
    try {
      await work();
      toast.success(said);
      await changed();
      return true;
    } catch (e) {
      toast.error(e instanceof ApiError && e.status === 404 ? t("gone") : t("failed"));
      if (e instanceof ApiError && e.status === 404) await changed();
      return false;
    } finally {
      setBusyId(null);
    }
  };

  const tiles: { key: View; icon: LucideIcon; tone: TileTone; value: number | null }[] = [
    { key: "waiting", icon: BellRing, tone: "rose", value: open === null ? null : waiting.length },
    { key: "later", icon: AlarmClock, tone: "gold", value: open === null ? null : later.length },
    { key: "done", icon: CheckCheck, tone: "teal", value: open === null ? null : doneCount },
  ];

  return (
    <div className="space-y-5" data-testid="tasks-page">
      <h1 className="sr-only">{t("title")}</h1>

      {/* Three across leaves no room for the words beside their icons on a phone. */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 [&>*:first-child]:col-span-2 sm:[&>*:first-child]:col-span-1">
        {tiles.map((tile) => (
          <SegmentTile
            key={tile.key}
            testKey={`tasks-${tile.key}`}
            icon={tile.icon}
            label={t(`tiles.${tile.key}`)}
            value={tile.value}
            share={null}
            tone={tile.tone}
            selected={view === tile.key}
            onSelect={() => setView(tile.key)}
            format={(v) => formatNumber(v, locale)}
          />
        ))}
      </div>

      <AddTask
        onAdd={async (input) => {
          try {
            const task = await createTask(input);
            toast.success(t("added"));
            // Land on the list that now holds it, so nobody wonders where it went.
            setView(waitsAt(task, academyNow().getTime()) ? "waiting" : "later");
            await changed();
            return true;
          } catch {
            toast.error(t("failed"));
            return false;
          }
        }}
      />

      {error && (
        <p role="alert" className="text-destructive flex flex-wrap items-center gap-2 text-sm">
          {t("loadFailed")}
          <Button type="button" size="sm" variant="outline" onClick={() => void (view === "done" ? loadDone(1) : load())}>
            {t("retry")}
          </Button>
        </p>
      )}

      {loading ? (
        !error && (
          <div className="flex justify-center py-16">
            <Loader2 className="text-muted-foreground size-5 animate-spin" aria-label={t("loading")} />
          </div>
        )
      ) : rows.length === 0 ? (
        <EmptyState icon={ListTodo} message={t(`empty.${view}`)} testId="tasks-empty" />
      ) : (
        <ul className="space-y-2" data-testid="tasks-list">
          {rows.map((task) => (
            <TaskRow
              key={task.id}
              task={task}
              late={view === "waiting" && task.due_at !== null}
              busy={busyId === task.id}
              onDone={() => void run(task.id, () => finishTask(task.id), t("finished"))}
              onReopen={() => void run(task.id, () => reopenTask(task.id), t("reopened"))}
              onMove={() => setEditing({ task, focus: "when" })}
              onEdit={() => setEditing({ task, focus: "words" })}
              onRemove={() => setRemoving(task)}
            />
          ))}
        </ul>
      )}

      {view === "done" && done?.more && (
        <div className="flex justify-center">
          <Button type="button" variant="outline" onClick={() => void loadDone(done.page + 1)}>
            {t("more")}
          </Button>
        </div>
      )}

      {editing !== null && (
        <EditTask
          key={editing.task.id}
          task={editing.task}
          onlyWhen={editing.focus === "when"}
          busy={busyId === editing.task.id}
          onClose={() => setEditing(null)}
          onSave={async (input) => {
            if (await run(editing.task.id, () => updateTask(editing.task.id, input), t("saved"))) setEditing(null);
          }}
        />
      )}

      <Modal open={removing !== null} onClose={() => setRemoving(null)} title={t("remove.title")} closeLabel={t("close")} size="sm">
        {removing !== null && (
          <div className="space-y-4">
            <p className="text-sm font-medium break-words">{removing.title}</p>
            <p className="text-muted-foreground text-sm">{t("remove.body")}</p>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setRemoving(null)}>
                {t("cancel")}
              </Button>
              <Button
                type="button"
                variant="destructive"
                disabled={busyId === removing.id}
                data-testid="task-remove-yes"
                onClick={async () => {
                  if (await run(removing.id, () => deleteTask(removing.id), t("removed"))) setRemoving(null);
                }}
              >
                {t("remove.yes")}
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}

/** Type it, choose when, press Enter. The details are there for whoever wants them. */
function AddTask({ onAdd }: { onAdd: (input: { title: string; note: string | null; due_at: string | null }) => Promise<boolean> }) {
  const t = useTranslations("tasks");
  const [title, setTitle] = useState("");
  const [note, setNote] = useState("");
  const [when, setWhen] = useState<When>("");
  const [withNote, setWithNote] = useState(false);
  const [busy, setBusy] = useState(false);

  return (
    <form
      className="bg-card space-y-3 rounded-xl p-4 shadow-sm ring-1 ring-foreground/[0.06]"
      data-testid="task-add"
      onSubmit={async (e) => {
        e.preventDefault();
        if (title.trim() === "" || busy) return;
        setBusy(true);
        if (await onAdd({ title: title.trim(), note: note.trim() || null, due_at: isoOf(when) })) {
          setTitle("");
          setNote("");
          setWhen("");
          setWithNote(false);
        }
        setBusy(false);
      }}
    >
      <div className="flex gap-2">
        <input
          aria-label={t("add.label")}
          placeholder={t("add.placeholder")}
          value={title}
          maxLength={TASK_TITLE_MAX}
          onChange={(e) => setTitle(e.target.value)}
          className={cn(fieldClass, "h-10")}
        />
        <Button type="submit" disabled={busy || title.trim() === ""} className="h-10 shrink-0 px-4">
          {busy ? <Loader2 className="animate-spin" aria-hidden /> : <Plus aria-hidden />}
          {t("add.submit")}
        </Button>
      </div>
      {withNote && (
        <textarea
          aria-label={t("note")}
          placeholder={t("notePlaceholder")}
          value={note}
          maxLength={TASK_NOTE_MAX}
          rows={3}
          onChange={(e) => setNote(e.target.value)}
          className={noteClass}
        />
      )}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <span className="text-muted-foreground text-xs font-medium">{t("when.label")}</span>
        <WhenPicker value={when} onChange={setWhen} />
        {!withNote && (
          <button type="button" onClick={() => setWithNote(true)} className="text-primary h-9 text-xs font-medium hover:underline sm:h-8">
            {t("add.withNote")}
          </button>
        )}
      </div>
    </form>
  );
}

function TaskRow({
  task,
  late,
  busy,
  onDone,
  onReopen,
  onMove,
  onEdit,
  onRemove,
}: {
  task: AcademyTask;
  /** It was put off until a time, and that time has come. */
  late: boolean;
  busy: boolean;
  onDone: () => void;
  onReopen: () => void;
  onMove: () => void;
  onEdit: () => void;
  onRemove: () => void;
}) {
  const t = useTranslations("tasks");
  const locale = useLocale();
  const finished = task.done_at !== null;

  return (
    <li
      data-testid="task-row"
      className={cn("bg-card flex items-start gap-3 rounded-xl p-3.5 shadow-sm ring-1 ring-foreground/[0.06] sm:p-4", late && "ring-rose-500/30")}
    >
      <button
        type="button"
        role="checkbox"
        aria-checked={finished}
        aria-label={t(finished ? "row.reopen" : "row.done", { title: task.title })}
        title={t(finished ? "row.reopenShort" : "row.doneShort")}
        disabled={busy}
        onClick={finished ? onReopen : onDone}
        className={cn(
          "group mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full border-2 transition-colors disabled:opacity-60",
          finished
            ? "border-emerald-500 bg-emerald-500 text-white"
            : "border-muted-foreground/35 hover:border-emerald-500 hover:bg-emerald-500/10",
        )}
      >
        {busy ? (
          <Loader2 className="size-3.5 animate-spin" aria-hidden />
        ) : (
          <Check className={cn("size-4", !finished && "text-emerald-600 opacity-0 group-hover:opacity-100")} aria-hidden />
        )}
      </button>

      <div className="min-w-0 flex-1">
        <p className={cn("font-semibold break-words", finished && "text-muted-foreground line-through")}>{task.title}</p>
        {task.note !== null && (
          <p className="text-muted-foreground mt-1 text-sm leading-relaxed break-words whitespace-pre-wrap">{task.note}</p>
        )}
        <p className="text-muted-foreground mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
          {!finished && task.due_at !== null && (
            <span
              className={cn(
                "inline-flex items-center gap-1 font-medium",
                late ? "text-rose-600 dark:text-rose-400" : "text-amber-700 dark:text-amber-400",
              )}
            >
              <CalendarClock className="size-3.5" aria-hidden />
              {t(late ? "row.cameUp" : "row.comesUp", { when: formatLocalDateTime(task.due_at, locale) })}
            </span>
          )}
          {finished && task.done_at !== null && (
            <span title={formatLocalDateTime(task.done_at, locale)}>
              {task.done_by !== null
                ? t("row.doneBy", { name: task.done_by, when: formatRelativeTime(task.done_at, locale) })
                : t("row.doneAt", { when: formatRelativeTime(task.done_at, locale) })}
            </span>
          )}
          <span title={formatLocalDateTime(task.created_at, locale)}>
            {task.created_by !== null
              ? t("row.addedBy", { name: task.created_by, when: formatRelativeTime(task.created_at, locale) })
              : t("row.addedAt", { when: formatRelativeTime(task.created_at, locale) })}
          </span>
        </p>
        {!finished && (
          <div className="mt-2.5 flex flex-wrap gap-1.5">
            <Button type="button" size="sm" variant="outline" className="h-8" disabled={busy} onClick={onMove}>
              <CalendarClock aria-hidden />
              {t("row.move")}
            </Button>
            <Button type="button" size="sm" variant="ghost" className="h-8" disabled={busy} onClick={onEdit}>
              <Pencil aria-hidden />
              {t("row.edit")}
            </Button>
            <Button type="button" size="sm" variant="ghost" className="text-muted-foreground h-8" disabled={busy} onClick={onRemove}>
              <Trash2 aria-hidden />
              {t("row.remove")}
            </Button>
          </div>
        )}
        {finished && (
          <button
            type="button"
            disabled={busy}
            onClick={onReopen}
            className="text-primary mt-2 inline-flex h-8 items-center gap-1 text-xs font-medium hover:underline"
          >
            <RotateCcw className="size-3.5" aria-hidden />
            {t("row.reopenShort")}
          </button>
        )}
      </div>
    </li>
  );
}

function EditTask({
  task,
  onlyWhen,
  busy,
  onClose,
  onSave,
}: {
  task: AcademyTask;
  onlyWhen: boolean;
  busy: boolean;
  onClose: () => void;
  onSave: (input: { title?: string; note?: string | null; due_at?: string | null }) => Promise<void>;
}) {
  const t = useTranslations("tasks");
  const [title, setTitle] = useState(task.title);
  const [note, setNote] = useState(task.note ?? "");
  const [when, setWhen] = useState<When>(whenOf(task.due_at));

  return (
    <Modal open onClose={onClose} title={t(onlyWhen ? "edit.move" : "edit.title")} closeLabel={t("close")}>
      <form
        className="space-y-4"
        data-testid="task-edit"
        onSubmit={(e) => {
          e.preventDefault();
          const due_at = isoOf(when);
          void onSave(onlyWhen ? { due_at } : { title: title.trim(), note: note.trim() || null, due_at });
        }}
      >
        {onlyWhen ? (
          <p className="text-sm font-semibold break-words">{task.title}</p>
        ) : (
          <>
            <Field label={t("add.label")}>
              <input value={title} maxLength={TASK_TITLE_MAX} onChange={(e) => setTitle(e.target.value)} className={fieldClass} />
            </Field>
            <Field label={t("note")}>
              <textarea value={note} maxLength={TASK_NOTE_MAX} rows={4} onChange={(e) => setNote(e.target.value)} className={noteClass} />
            </Field>
          </>
        )}
        <div>
          <span className="mb-1.5 block text-xs font-medium">{t("when.label")}</span>
          <WhenPicker value={when} onChange={setWhen} />
          <p className="text-muted-foreground mt-2 text-xs">{t("when.hint")}</p>
        </div>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose}>
            {t("cancel")}
          </Button>
          <Button type="submit" disabled={busy || title.trim() === ""} data-testid="task-save">
            {t("save")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
