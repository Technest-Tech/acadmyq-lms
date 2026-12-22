"use client";

import { ArrowDown, ArrowUp, Eye, FileText, Pencil, Plus, Trash2 } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import type { BookEditorState } from "@/components/courses/use-books";
import type { ProductFile } from "@/lib/api";
import { StudioButton, StudioIconButton } from "../button";
import { ConfirmDialog } from "../courses/confirm-dialog";
import { StudioChip, StudioEmpty } from "../feedback";
import { formatBytes } from "../format";
import { StudioList } from "../list";
import { StudioPanel } from "../panel";
import { BookFileDialog } from "./book-file-dialog";

/**
 * What the buyer downloads, in order. Every change here is saved the moment it is made, so nothing
 * that was uploaded depends on the page's own "save".
 */
export function BookFiles({
  editor,
  error,
  clearError,
  onChanged,
}: {
  editor: BookEditorState;
  /** Why the last change was refused, for the dialog that asked for it. */
  error: string | null;
  clearError: () => void;
  /** A file came, went or changed. */
  onChanged: () => void;
}) {
  const t = useTranslations("studio.books.files");
  const tFiles = useTranslations("books.files");
  const tContent = useTranslations("studio.courses.content");
  const tBooks = useTranslations("books");
  const locale = useLocale();
  const { files, fileBusy, canManage, product } = editor;
  const [editing, setEditing] = useState<ProductFile | "new" | null>(null);
  const [removing, setRemoving] = useState<ProductFile | null>(null);
  const [moved, setMoved] = useState("");
  /** The file just moved and which way: its button was off while the order was stored, and lost the focus. */
  const [refocus, setRefocus] = useState<{ id: string; way: "up" | "down" } | null>(null);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (refocus === null || fileBusy) return;
    const button = (way: string) =>
      list.current?.querySelector<HTMLButtonElement>(
        `[data-move="${way}:${refocus.id}"]:not(:disabled)`,
      );
    (button(refocus.way) ?? button(refocus.way === "up" ? "down" : "up"))?.focus();
    setRefocus(null);
  }, [refocus, fileBusy]);
  // A published book keeps one file: the server refuses to take the last, so the page says it first.
  const lastPublished = product?.status === "PUBLISHED" && files.length === 1;

  function open(what: ProductFile | "new") {
    clearError();
    setEditing(what);
  }

  const add = (kind: "primary" | "soft") => (
    <StudioButton
      kind={kind}
      size="sm"
      icon={Plus}
      disabled={fileBusy}
      onClick={() => open("new")}
      data-testid="add-book-file"
    >
      {tFiles("add")}
    </StudioButton>
  );

  async function move(file: ProductFile, from: number, to: number) {
    if (await editor.moveFile(from, to)) {
      setRefocus({ id: file.id, way: to < from ? "up" : "down" });
      setMoved(tContent("moved", { title: file.title, position: to + 1, total: files.length }));
    }
  }

  return (
    <StudioPanel
      title={tFiles("title")}
      aside={canManage && files.length > 0 ? add("soft") : undefined}
      data-testid="book-files"
    >
      <p className="text-studio-muted -mt-1 mb-2 text-[13px] leading-[1.7]">{t("hint")}</p>
      {files.length === 0 ? (
        <StudioEmpty
          icon={FileText}
          compact
          title={t("empty")}
          hint={canManage ? t("emptyHint") : undefined}
          action={canManage ? add("primary") : undefined}
        />
      ) : (
        <div ref={list}>
          <StudioList>
            {files.map((file, index) => (
              <li
                key={file.id}
                className="grid grid-cols-1 gap-1.5 py-3 sm:flex sm:items-center sm:gap-3"
              >
                <div className="min-w-0 flex-1">
                  {file.url !== null ? (
                    <a
                      href={file.url}
                      target="_blank"
                      rel="noreferrer"
                      aria-label={t("open", { title: file.title })}
                      className="studio-focus text-studio-ink hover:text-studio-blue inline-flex min-h-10 items-center rounded-[4px] text-sm leading-[1.6] font-bold [overflow-wrap:anywhere]"
                    >
                      <bdi>{file.title}</bdi>
                    </a>
                  ) : (
                    <p className="text-studio-ink text-sm leading-[1.6] font-bold [overflow-wrap:anywhere]">
                      <bdi>{file.title}</bdi>
                    </p>
                  )}
                  <p className="text-studio-muted flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px]">
                    {file.format !== null && <bdi>{file.format}</bdi>}
                    {file.size_bytes !== null && file.size_bytes > 0 && (
                      <span>{formatBytes(file.size_bytes, locale)}</span>
                    )}
                    {file.is_preview && (
                      <StudioChip tone="info" dot={false}>
                        <Eye className="size-3.5" aria-hidden />
                        {tFiles("previewBadge")}
                      </StudioChip>
                    )}
                  </p>
                </div>
                {canManage && (
                  <span className="-ms-2.5 flex items-center sm:ms-0">
                    {files.length > 1 && (
                      <>
                        <StudioIconButton
                          icon={ArrowUp}
                          label={tContent("moveUp", { title: file.title })}
                          disabled={fileBusy || index === 0}
                          data-move={`up:${file.id}`}
                          onClick={() => void move(file, index, index - 1)}
                          className="disabled:opacity-40"
                        />
                        <StudioIconButton
                          icon={ArrowDown}
                          label={tContent("moveDown", { title: file.title })}
                          disabled={fileBusy || index === files.length - 1}
                          data-move={`down:${file.id}`}
                          onClick={() => void move(file, index, index + 1)}
                          className="disabled:opacity-40"
                        />
                      </>
                    )}
                    <StudioIconButton
                      icon={Pencil}
                      label={t("edit", { title: file.title })}
                      disabled={fileBusy}
                      onClick={() => open(file)}
                    />
                    <StudioIconButton
                      icon={Trash2}
                      label={tContent("deleteNamed", { title: file.title })}
                      disabled={fileBusy || lastPublished}
                      onClick={() => {
                        clearError();
                        setRemoving(file);
                      }}
                      className="hover:text-studio-bad disabled:opacity-40"
                    />
                  </span>
                )}
              </li>
            ))}
          </StudioList>
        </div>
      )}
      {canManage && files.length > 0 && (lastPublished || !files.some((f) => f.is_preview)) && (
        <div className="text-studio-muted border-studio-rule grid grid-cols-1 gap-1 border-t pt-3 text-[13px] leading-[1.7]">
          {!files.some((f) => f.is_preview) && <p>{t("noSample")}</p>}
          {lastPublished && <p data-testid="book-last-file">{t("removeLast")}</p>}
        </div>
      )}
      <span role="status" className="sr-only">
        {moved}
      </span>

      {editing !== null && (
        <BookFileDialog
          file={editing === "new" ? undefined : editing}
          busy={fileBusy}
          error={error}
          onClose={() => setEditing(null)}
          onSubmit={async (input) => {
            const done =
              editing === "new"
                ? await editor.addFile(input)
                : await editor.updateFile(editing.id, input);
            if (!done) return;
            setEditing(null);
            onChanged();
          }}
        />
      )}

      <ConfirmDialog
        open={removing !== null}
        title={t("removeTitle")}
        body={
          <>
            <strong className="text-studio-ink [overflow-wrap:anywhere]">
              <bdi>{removing?.title}</bdi>
            </strong>
            <br />
            {product !== null && product.owner_count > 0
              ? t("removeOwned", { count: product.owner_count })
              : t("removeBody")}
          </>
        }
        confirmLabel={tBooks("delete")}
        busy={fileBusy}
        error={error}
        onCancel={() => setRemoving(null)}
        onConfirm={() =>
          void (async () => {
            if (removing === null || !(await editor.removeFile(removing.id))) return;
            setRemoving(null);
            onChanged();
          })()
        }
      />
    </StudioPanel>
  );
}
