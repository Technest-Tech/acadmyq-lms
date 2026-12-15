"use client";

import { CalendarDays, ExternalLink, FileText, Link2, NotebookPen, Paperclip, Plus, Trash2, Users } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";
import { apiErrorMessage } from "@/components/groups/group-form";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import {
  createStudyItem,
  deleteStudyItem,
  listStudyItems,
  setStudyStatus,
  type StudyItem,
  type StudyKind,
  type StudyStatus,
  type StudyTarget,
} from "@/lib/study-api";

const inputClass =
  "border-input bg-background focus:border-primary focus:ring-primary/15 w-full rounded-xl border px-3.5 py-2.5 text-sm outline-none transition-colors focus:ring-3";

const STATUSES: StudyStatus[] = ["ASSIGNED", "DONE", "PARTIAL", "NOT_DONE"];

const STATUS_TONE: Record<StudyStatus, string> = {
  ASSIGNED: "border-input",
  DONE: "border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300",
  PARTIAL: "border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-300",
  NOT_DONE: "border-rose-300 bg-rose-50 text-rose-800 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-300",
};

/** 20 MB — the server's own ceiling (StudyItems::MAX_FILE_KB); checked here to answer before the upload. */
const MAX_FILE_BYTES = 20 * 1024 * 1024;

/**
 * الواجبات والمواد — what a teacher hands a student (or a whole group) to do and to study from: a
 * homework with its due day and, once checked, how it went; a material as a file or a link. The
 * parent reads all of it on their page (`/p/{token}`).
 *
 * One panel for both doors: the student's file and the group's page. On a student it also lists
 * what the student's groups were given, marked with the group's name — those have no single
 * student's result, so they carry no result picker.
 */
export function StudyItemsPanel({ target }: { target: StudyTarget }) {
  const t = useTranslations("studyItems");
  const locale = useLocale();
  const studentId = "studentId" in target ? target.studentId : null;
  const groupId = "groupId" in target ? target.groupId : null;
  const forGroup = groupId !== null;

  const [items, setItems] = useState<StudyItem[] | null>(null);
  const [canWrite, setCanWrite] = useState(false);
  const [adding, setAdding] = useState<StudyKind | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  // `target` is a fresh object on every render of the caller; its id is what identifies it.
  const load = useCallback(async () => {
    try {
      const res = await listStudyItems(studentId !== null ? { studentId } : { groupId: groupId ?? "" });
      setItems(res.items);
      setCanWrite(res.can_write);
    } catch (err) {
      setItems([]);
      setError(apiErrorMessage(err, t("failed")));
    }
  }, [studentId, groupId, t]);

  useEffect(() => {
    setItems(null);
    setAdding(null);
    void load();
  }, [load]);

  async function changeStatus(item: StudyItem, status: StudyStatus) {
    setBusy(item.id);
    setError(null);
    try {
      const updated = await setStudyStatus(item.id, status);
      setItems((prev) => (prev ?? []).map((i) => (i.id === item.id ? { ...i, status: updated.status, status_at: updated.status_at } : i)));
    } catch (err) {
      setError(apiErrorMessage(err, t("failed")));
    } finally {
      setBusy(null);
    }
  }

  async function remove(item: StudyItem) {
    setBusy(item.id);
    setError(null);
    try {
      await deleteStudyItem(item.id);
      setItems((prev) => (prev ?? []).filter((i) => i.id !== item.id));
    } catch (err) {
      setError(apiErrorMessage(err, t("failed")));
    } finally {
      setBusy(null);
      setConfirming(null);
    }
  }

  const homework = (items ?? []).filter((i) => i.kind === "HOMEWORK");
  const materials = (items ?? []).filter((i) => i.kind === "MATERIAL");
  const date = (ymd: string) =>
    new Date(`${ymd}T00:00:00Z`).toLocaleDateString(locale, { timeZone: "UTC", weekday: "short", day: "numeric", month: "long" });

  return (
    <div className="space-y-5" data-testid="study-items-panel">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="flex items-center gap-2 text-base font-bold">
            <NotebookPen className="text-primary size-4" aria-hidden />
            {t("title")}
          </h3>
          <p className="text-muted-foreground mt-0.5 text-sm">{forGroup ? t("groupHint") : t("hint")}</p>
        </div>
        {canWrite && adding === null && (
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="sm" className="gap-1.5" onClick={() => setAdding("HOMEWORK")} data-testid="study-add-homework">
              <Plus className="size-4" aria-hidden />
              {t("addHomework")}
            </Button>
            <Button type="button" size="sm" variant="outline" className="gap-1.5" onClick={() => setAdding("MATERIAL")} data-testid="study-add-material">
              <Paperclip className="size-4" aria-hidden />
              {t("addMaterial")}
            </Button>
          </div>
        )}
      </div>

      {error && (
        <p role="alert" className="text-destructive text-sm font-medium" data-testid="study-error">
          {error}
        </p>
      )}

      {adding !== null && (
        <AddForm
          kind={adding}
          target={target}
          onCancel={() => setAdding(null)}
          onSaved={(item) => {
            setItems((prev) => [item, ...(prev ?? [])]);
            setAdding(null);
          }}
        />
      )}

      {items === null ? (
        <div className="bg-muted h-24 animate-pulse rounded-xl" />
      ) : (
        <>
          <section>
            <h4 className="mb-2 text-sm font-semibold">{t("homework")}</h4>
            {homework.length === 0 ? (
              <p className="text-muted-foreground rounded-xl border border-dashed px-4 py-5 text-center text-sm">{t("emptyHomework")}</p>
            ) : (
              <ul className="space-y-2">
                {homework.map((item) => (
                  <Row key={item.id} item={item} confirming={confirming === item.id} busy={busy === item.id} canWrite={canWrite} forGroup={forGroup}
                    onAskDelete={() => setConfirming(item.id)} onCancelDelete={() => setConfirming(null)} onDelete={() => void remove(item)}>
                    {item.due_on && (
                      <span className="text-muted-foreground inline-flex items-center gap-1 text-xs">
                        <CalendarDays className="size-3.5" aria-hidden />
                        {t("due", { date: date(item.due_on) })}
                      </span>
                    )}
                    {/* A group's homework has no single student's result. */}
                    {item.group_id === null &&
                      (canWrite ? (
                        <select
                          aria-label={t("statusLabel")}
                          value={item.status}
                          disabled={busy === item.id}
                          onChange={(e) => void changeStatus(item, e.target.value as StudyStatus)}
                          className={cn("rounded-lg border px-2 py-1 text-xs font-semibold outline-none", STATUS_TONE[item.status])}
                          data-testid="study-status"
                        >
                          {STATUSES.map((s) => (
                            <option key={s} value={s}>
                              {t(`status.${s}`)}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <span className={cn("rounded-lg border px-2 py-1 text-xs font-semibold", STATUS_TONE[item.status])}>{t(`status.${item.status}`)}</span>
                      ))}
                  </Row>
                ))}
              </ul>
            )}
          </section>

          <section>
            <h4 className="mb-2 text-sm font-semibold">{t("materials")}</h4>
            {materials.length === 0 ? (
              <p className="text-muted-foreground rounded-xl border border-dashed px-4 py-5 text-center text-sm">{t("emptyMaterials")}</p>
            ) : (
              <ul className="space-y-2">
                {materials.map((item) => (
                  <Row key={item.id} item={item} confirming={confirming === item.id} busy={busy === item.id} canWrite={canWrite} forGroup={forGroup}
                    onAskDelete={() => setConfirming(item.id)} onCancelDelete={() => setConfirming(null)} onDelete={() => void remove(item)} />
                ))}
              </ul>
            )}
          </section>
        </>
      )}
    </div>
  );
}

/** One homework or material: its title and details, what it carries, who added it, and the way to remove it. */
function Row({
  item,
  confirming,
  busy,
  canWrite,
  forGroup,
  onAskDelete,
  onCancelDelete,
  onDelete,
  children,
}: {
  item: StudyItem;
  confirming: boolean;
  busy: boolean;
  canWrite: boolean;
  /** On a group's own page every row is the group's, so the badge would only repeat the page. */
  forGroup: boolean;
  onAskDelete: () => void;
  onCancelDelete: () => void;
  onDelete: () => void;
  children?: React.ReactNode;
}) {
  const t = useTranslations("studyItems");

  return (
    <li className="bg-card rounded-xl border px-4 py-3" data-testid="study-item">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm font-semibold break-words">{item.title}</p>
          {item.body && <p className="text-muted-foreground mt-0.5 text-sm whitespace-pre-line">{item.body}</p>}
        </div>
        {canWrite && !confirming && (
          <button
            type="button"
            onClick={onAskDelete}
            aria-label={t("delete")}
            className="text-muted-foreground hover:text-destructive hover:bg-destructive/10 shrink-0 rounded-lg p-1.5 transition-colors"
            data-testid="study-delete"
          >
            <Trash2 className="size-4" aria-hidden />
          </button>
        )}
      </div>

      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-2">
        {children}
        {item.file && (
          <a href={item.file.url} target="_blank" rel="noopener noreferrer" className="text-primary inline-flex max-w-full items-center gap-1 text-xs font-semibold hover:underline" data-testid="study-file">
            <FileText className="size-3.5 shrink-0" aria-hidden />
            <span className="truncate">{item.file.name}</span>
          </a>
        )}
        {item.link_url && (
          <a href={item.link_url} target="_blank" rel="noopener noreferrer" className="text-primary inline-flex items-center gap-1 text-xs font-semibold hover:underline" data-testid="study-link">
            <ExternalLink className="size-3.5 shrink-0" aria-hidden />
            {t("openLink")}
          </a>
        )}
        {item.group_name && !forGroup && (
          <span className="bg-muted text-muted-foreground inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs">
            <Users className="size-3" aria-hidden />
            {t("groupBadge", { name: item.group_name })}
          </span>
        )}
        {item.teacher_name && <span className="text-muted-foreground text-xs">{t("by", { name: item.teacher_name })}</span>}
      </div>

      {confirming && (
        <div className="border-destructive/30 bg-destructive/5 mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2">
          <p className="text-sm">{t("deleteConfirm")}</p>
          <div className="flex gap-2">
            <Button type="button" size="sm" variant="destructive" disabled={busy} onClick={onDelete} data-testid="study-delete-yes">
              {t("yes")}
            </Button>
            <Button type="button" size="sm" variant="outline" disabled={busy} onClick={onCancelDelete}>
              {t("no")}
            </Button>
          </div>
        </div>
      )}
    </li>
  );
}

function AddForm({
  kind,
  target,
  onCancel,
  onSaved,
}: {
  kind: StudyKind;
  target: StudyTarget;
  onCancel: () => void;
  onSaved: (item: StudyItem) => void;
}) {
  const t = useTranslations("studyItems");
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [dueOn, setDueOn] = useState("");
  const [link, setLink] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (title.trim() === "") return setError(t("titleRequired"));
    if (kind === "MATERIAL" && !file && link.trim() === "") return setError(t("needFileOrLink"));
    if (file && file.size > MAX_FILE_BYTES) return setError(t("tooBig"));

    setSaving(true);
    setError(null);
    try {
      onSaved(
        await createStudyItem(target, {
          kind,
          title: title.trim(),
          body: body.trim() || undefined,
          due_on: kind === "HOMEWORK" && dueOn ? dueOn : undefined,
          link_url: link.trim() || undefined,
          file,
        }),
      );
    } catch (err) {
      setError(apiErrorMessage(err, t("failed")));
      setSaving(false);
    }
  }

  return (
    <form onSubmit={(e) => void submit(e)} className="bg-muted/40 space-y-3 rounded-xl border p-4" data-testid="study-form">
      <p className="text-sm font-bold">{kind === "HOMEWORK" ? t("newHomework") : t("newMaterial")}</p>

      <label className="block space-y-1.5">
        <span className="text-sm font-medium">{t("fieldTitle")}</span>
        <input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          maxLength={200}
          placeholder={kind === "HOMEWORK" ? t("titlePlaceholderHomework") : t("titlePlaceholderMaterial")}
          className={inputClass}
          data-testid="study-title"
        />
      </label>

      <label className="block space-y-1.5">
        <span className="text-sm font-medium">{t("fieldBody")}</span>
        <textarea value={body} onChange={(e) => setBody(e.target.value)} maxLength={5000} rows={3} placeholder={t("bodyPlaceholder")} className={inputClass} data-testid="study-body" />
      </label>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {kind === "HOMEWORK" && (
          <label className="block space-y-1.5">
            <span className="flex items-center gap-1.5 text-sm font-medium">
              <CalendarDays className="text-muted-foreground size-3.5" aria-hidden />
              {t("fieldDue")}
            </span>
            <input type="date" value={dueOn} onChange={(e) => setDueOn(e.target.value)} className={inputClass} data-testid="study-due" />
          </label>
        )}
        <label className="block space-y-1.5">
          <span className="flex items-center gap-1.5 text-sm font-medium">
            <Link2 className="text-muted-foreground size-3.5" aria-hidden />
            {t("fieldLink")}
          </span>
          <input type="url" dir="ltr" value={link} onChange={(e) => setLink(e.target.value)} placeholder={t("linkPlaceholder")} className={inputClass} data-testid="study-link-input" />
        </label>
      </div>

      <label className="block space-y-1.5">
        <span className="flex items-center gap-1.5 text-sm font-medium">
          <Paperclip className="text-muted-foreground size-3.5" aria-hidden />
          {t("fieldFile")}
        </span>
        <input
          type="file"
          accept=".pdf,.jpg,.jpeg,.png,.webp,.gif,.doc,.docx,.ppt,.pptx,.xls,.xlsx,.txt,.mp3,.m4a,.ogg,.wav,.mp4"
          onChange={(e) => setFile(e.target.files?.[0] ?? null)}
          className="file:bg-primary/10 file:text-primary block w-full text-sm file:me-3 file:rounded-lg file:border-0 file:px-3 file:py-2 file:text-sm file:font-semibold"
          data-testid="study-file-input"
        />
        <span className="text-muted-foreground block text-xs">{t("fileHint")}</span>
      </label>

      {error && (
        <p role="alert" className="text-destructive text-sm font-medium" data-testid="study-form-error">
          {error}
        </p>
      )}

      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={saving} data-testid="study-save">
          {saving ? t("saving") : t("save")}
        </Button>
        <Button type="button" variant="outline" disabled={saving} onClick={onCancel}>
          {t("cancel")}
        </Button>
      </div>
    </form>
  );
}
