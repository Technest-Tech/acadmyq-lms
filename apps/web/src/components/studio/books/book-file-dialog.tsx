"use client";

import { useTranslations } from "next-intl";
import { useId, useState } from "react";
import type { ProductFile, ProductFileInput } from "@/lib/api";
import { StudioButton } from "../button";
import { fieldClass, StudioField, StudioSwitch } from "../courses/fields";
import { StudioDialog } from "../dialog";
import { StudioNote } from "../feedback";
import { useUnsavedDialog } from "../unsaved";
import { FileUpload } from "./file-upload";

/** "intro_chapter-1.pdf" reads as "intro chapter 1" in the buyer's list. */
function nameFromFile(filename: string): string {
  return filename
    .replace(/\.[^.]+$/, "")
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 200);
}

/**
 * Add a file to a book, or change one: the file itself, the name the buyer reads, and whether anyone
 * may open it before buying. The upload finishes before the file is added, so a half-sent file never
 * becomes something a buyer can press.
 */
export function BookFileDialog({
  file,
  busy,
  error,
  onClose,
  onSubmit,
}: {
  /** Left out for a new file. */
  file?: ProductFile;
  busy: boolean;
  error: string | null;
  onClose: () => void;
  onSubmit: (input: ProductFileInput) => Promise<void>;
}) {
  const t = useTranslations("studio.books.files");
  const tFiles = useTranslations("books.files");
  const tForm = useTranslations("books.form");
  const formId = useId();
  const [title, setTitle] = useState(file?.title ?? "");
  /** A name the person typed is theirs; one taken from the file follows the next file picked. */
  const [named, setNamed] = useState(file !== undefined);
  const [assetId, setAssetId] = useState<string | null>(null);
  const [isPreview, setIsPreview] = useState(file?.is_preview ?? false);
  const [uploading, setUploading] = useState(false);
  const [replacing, setReplacing] = useState(false);

  const changed =
    assetId !== null ||
    uploading ||
    (file === undefined
      ? title.trim() !== ""
      : title !== file.title || isPreview !== file.is_preview);
  const unsaved = useUnsavedDialog(changed, onClose);
  const ready =
    !busy && !uploading && title.trim() !== "" && (file !== undefined ? changed : assetId !== null);
  const showUpload = file === undefined || replacing;

  return (
    <StudioDialog
      open
      onClose={unsaved.close}
      size="lg"
      title={file === undefined ? tFiles("add") : t("editTitle")}
      footer={
        unsaved.asking ? (
          unsaved.actions
        ) : (
          <>
            <StudioButton kind="quiet" onClick={unsaved.close} disabled={busy}>
              {tForm("cancel")}
            </StudioButton>
            <StudioButton
              kind="primary"
              type="submit"
              form={formId}
              disabled={!ready}
              data-testid="save-book-file"
            >
              {file === undefined ? tFiles("add") : tForm("save")}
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
          if (!ready) return;
          void onSubmit({
            title: title.trim(),
            is_preview: isPreview,
            ...(assetId !== null ? { media_asset_id: assetId } : {}),
          });
        }}
      >
        {unsaved.asking && uploading ? (
          <StudioNote tone="wait">{t("uploadWarning")}</StudioNote>
        ) : (
          unsaved.note
        )}
        {error !== null && <StudioNote tone="bad">{error}</StudioNote>}

        {showUpload ? (
          <div role="group" aria-label={tFiles("newFile")}>
            <FileUpload
              onChange={setAssetId}
              onUploadingChange={setUploading}
              onPicked={(picked) => {
                if (!named) setTitle(nameFromFile(picked.name));
              }}
            />
          </div>
        ) : (
          <div className="border-studio-rule rounded-studio-control flex flex-wrap items-center gap-3 border px-4 py-3">
            <span
              className="text-studio-ink min-w-0 flex-1 basis-40 text-sm font-bold [overflow-wrap:anywhere]"
              dir="auto"
            >
              {file.original_filename ?? file.title}
            </span>
            <StudioButton size="sm" onClick={() => setReplacing(true)}>
              {t("replace")}
            </StudioButton>
          </div>
        )}

        <StudioField label={t("name")} hint={t("nameHint")}>
          {(field) => (
            <input
              {...field}
              required
              maxLength={200}
              value={title}
              onChange={(e) => {
                setNamed(e.target.value.trim() !== "");
                setTitle(e.target.value);
              }}
              placeholder={tFiles("newTitlePlaceholder")}
              className={fieldClass}
            />
          )}
        </StudioField>

        <div className="border-studio-rule border-t pt-2">
          <StudioSwitch
            checked={isPreview}
            onChange={setIsPreview}
            label={tFiles("markPreview")}
            hint={t("sampleHint")}
          />
        </div>
      </form>
    </StudioDialog>
  );
}
