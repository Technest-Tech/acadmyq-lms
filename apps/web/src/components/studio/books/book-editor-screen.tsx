"use client";

import {
  Archive,
  ArrowRight,
  ExternalLink,
  Globe,
  Library,
  Lock,
  RotateCcw,
  Trash2,
  Undo2,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { useAuth } from "@/components/auth-provider";
import { useBookEditor, type BookEditorState } from "@/components/courses/use-books";
import { useFlash, type Flash } from "@/components/courses/use-flash";
import { formatMoney } from "@/lib/money";
import { StudioButton, StudioIconButton } from "../button";
import { StudioCopyLink } from "../copy-link";
import { ConfirmDialog } from "../courses/confirm-dialog";
import { fieldClass, StudioDisclosure, StudioField, textareaFieldClass } from "../courses/fields";
import { PriceBeforeInput, PriceInput } from "../courses/price-field";
import { CoverUpload } from "../courses/uploads";
import { StudioSaveBar, type SaveBarLine } from "../save-bar";
import { StudioEmpty, StudioNote, StudioSkeleton } from "../feedback";
import { StudioPageHeader, StudioPanel } from "../panel";
import { useStudioData } from "../studio-data";
import { useUnsavedPage } from "../unsaved";
import { BookFiles } from "./book-files";
import { BookStatusChip, isOffSale } from "./book-status";
import { useExplainBook, useSitePage } from "./use-book-words";

const SHELF = "/lms/books";

/** A status that takes the book off the site, and the line that says it is done. */
interface Hide {
  status: "DRAFT" | "ARCHIVED";
  key: "alerts.unpublished" | "alerts.archived" | "alerts.restored";
}

/**
 * `/lms/books/[id]` in the studio, laid out as the course editor is:
 *
 *   back + "edit book" + where it stands
 *   name, description  |  cover, with the name and price
 *   files              |  price
 *                      |  archive and delete (closed)
 *   the bar that stays: what happened, save, publish
 *
 * The files save as they change; the rest waits for "save". Someone without `course.manage` reads the
 * same page with nothing to press.
 */
export function StudioBookEditor({ bookId }: { bookId: string }) {
  const t = useTranslations("books");
  const { can } = useAuth();
  return can("course.read") ? (
    <Editor bookId={bookId} />
  ) : (
    <StudioEmpty icon={Lock} title={t("noAccess")} />
  );
}

function Editor({ bookId }: { bookId: string }) {
  const t = useTranslations("studio.books");
  const tBooks = useTranslations("books");
  const tTools = useTranslations("studio.tools");
  const tRetry = useTranslations("studio.courses");
  const tNext = useTranslations("studio.next");
  const locale = useLocale();
  const router = useRouter();
  const { can } = useAuth();
  const { refresh: refreshStudio } = useStudioData();
  const sitePage = useSitePage();
  const { flash, show, dismiss } = useFlash();
  const editor = useBookEditor(bookId, { say: show, explain: useExplainBook() });
  const { product, form, patch, canManage, dirty, saving, files } = editor;
  const [coverUploading, setCoverUploading] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [hiding, setHiding] = useState<Hide | null>(null);
  const unsaved = useUnsavedPage(dirty || coverUploading);

  if (editor.notFound) {
    return (
      <StudioEmpty
        icon={Library}
        title={t("notFound")}
        hint={t("notFoundHint")}
        action={<StudioButton href={SHELF}>{t("back")}</StudioButton>}
      />
    );
  }
  if (product === null || form === null) {
    return editor.loadFailed ? (
      <StudioNote
        tone="bad"
        data-testid="book-failed"
        action={
          <StudioButton size="sm" onClick={() => void editor.reload()}>
            {tRetry("retry")}
          </StudioButton>
        }
      >
        {t("bookFailed")}
      </StudioNote>
    ) : (
      <div data-testid="book-loading" className="grid grid-cols-1 gap-5">
        <StudioSkeleton className="h-10 w-52" />
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1.55fr)_minmax(280px,1fr)]">
          <StudioSkeleton className="rounded-studio h-80 w-full" />
          <StudioSkeleton className="rounded-studio h-72 w-full" />
        </div>
      </div>
    );
  }

  const title = form.title ?? "";
  const canSave = title.trim() !== "" && !coverUploading;
  const url = product.status === "PUBLISHED" ? sitePage(`/b/${product.slug}`) : null;
  const priceMinor = form.price_minor ?? 0;
  const error = flash?.variant === "error" ? flash.message : null;

  const priceOf = (minor: number) =>
    minor === 0
      ? tBooks("price.free")
      : formatMoney({ amount: minor, currency: product.currency }, locale, {
          trimZeroDecimals: true,
        });

  async function save(): Promise<boolean> {
    dismiss();
    const saved = await editor.save();
    // The status chip and the caption speak of the saved book: read it again.
    if (saved) await editor.reload();
    return saved;
  }

  async function publish() {
    // What is on screen is what gets published: a save that fails stops here with its reason.
    if (dirty && !(await save())) return;
    if (await editor.changeStatus("PUBLISHED", "alerts.published")) refreshStudio();
  }

  async function setStatus({ status, key }: Hide) {
    setHiding(null);
    if (await editor.changeStatus(status, key)) refreshStudio();
  }
  /** Off the site means nobody downloads it, the learners who already have it included: ask first. */
  const hide = (to: Hide) =>
    product.status === "PUBLISHED" && product.owner_count > 0 ? setHiding(to) : void setStatus(to);

  return (
    <div data-testid="studio-book-editor">
      <div className="flex items-start gap-1">
        <StudioIconButton
          icon={ArrowRight}
          label={t("back")}
          onClick={() => unsaved.leave(SHELF)}
          className="-ms-2 mt-[-3px] md:mt-px ltr:[&_svg]:rotate-180"
        />
        <StudioPageHeader
          title={canManage ? tBooks("form.editTitle") : product.title}
          action={<BookStatusChip book={product} />}
          className="min-w-0 flex-1"
        />
      </div>

      {isOffSale(product) && (
        <StudioNote
          tone="wait"
          className="mb-[14px] md:mb-5"
          data-testid="book-unpayable"
          action={
            can("payment_method.manage") ? (
              <StudioButton size="sm" href="/lms/payments">
                {tNext("paymentAction")}
              </StudioButton>
            ) : undefined
          }
        >
          {t("unpayable")}
        </StudioNote>
      )}

      <div className="grid grid-cols-1 items-start gap-[14px] md:gap-5 lg:grid-cols-[minmax(0,1.55fr)_minmax(280px,1fr)] xl:grid-cols-[minmax(0,1.83fr)_minmax(300px,1fr)]">
        <div className="grid min-w-0 grid-cols-1 gap-[14px] md:gap-5">
          <StudioPanel title={t("details")} data-testid="book-details">
            <div className="grid grid-cols-1 gap-5">
              <StudioField label={t("name")}>
                {(field) => (
                  <input
                    {...field}
                    maxLength={255}
                    value={title}
                    disabled={!canManage}
                    onChange={(e) => patch({ title: e.target.value })}
                    placeholder={tBooks("form.titlePlaceholder")}
                    className={fieldClass}
                  />
                )}
              </StudioField>
              <StudioField label={t("description")} optional={tBooks("form.optional")}>
                {(field) => (
                  <textarea
                    {...field}
                    rows={6}
                    maxLength={10000}
                    value={form.description ?? ""}
                    disabled={!canManage}
                    onChange={(e) => patch({ description: e.target.value })}
                    placeholder={t("descriptionPlaceholder")}
                    className={textareaFieldClass}
                  />
                )}
              </StudioField>
            </div>
          </StudioPanel>

          <BookFiles editor={editor} error={error} clearError={dismiss} onChanged={refreshStudio} />
        </div>

        <div className="grid min-w-0 grid-cols-1 gap-[14px] md:gap-5">
          <StudioPanel title={t("cover")} data-testid="book-cover">
            {canManage ? (
              <CoverUpload
                url={product.cover_image_path}
                alt={t("cover")}
                onChange={(id) => patch({ cover_media_asset_id: id })}
                onBusyChange={setCoverUploading}
              >
                <Caption title={title.trim() || t("name")} price={priceOf(priceMinor)} />
              </CoverUpload>
            ) : (
              <Caption title={product.title} price={priceOf(product.price_minor)} />
            )}
          </StudioPanel>

          <StudioPanel title={t("priceTitle")} data-testid="book-price-panel">
            <PriceInput
              key={editor.formSeed}
              defaultMinor={priceMinor}
              currency={product.currency}
              disabled={!canManage}
              hint={t("priceHint")}
              onChange={(minor) => patch({ price_minor: minor })}
            />
            {priceMinor > 0 && (
              <div className="mt-4">
                <PriceBeforeInput
                  key={editor.formSeed}
                  defaultMinor={form.compare_at_minor ?? 0}
                  priceMinor={priceMinor}
                  currency={product.currency}
                  disabled={!canManage}
                  onChange={(minor) => patch({ compare_at_minor: minor })}
                />
              </div>
            )}
          </StudioPanel>

          {url !== null && (
            <StudioPanel title={t("linkTitle")}>
              <p className="text-studio-muted mb-3 text-[13px] leading-[1.7]">{t("linkHint")}</p>
              <div className="grid grid-cols-1 gap-2">
                <StudioCopyLink url={url} title={product.title} block />
                <StudioButton kind="quiet" icon={ExternalLink} href={url} external block>
                  {tTools("openOnSite")}
                </StudioButton>
              </div>
            </StudioPanel>
          )}

          {canManage && (
            <StudioDisclosure
              title={tRetry("manage.title")}
              summary={t("manageSummary")}
              data-testid="book-manage"
            >
              {product.status !== "ARCHIVED" && (
                <div className="grid grid-cols-1 gap-2.5">
                  <p className="text-studio-muted text-[13px] leading-[1.8]">{t("archiveHint")}</p>
                  <StudioButton
                    icon={Archive}
                    block
                    disabled={saving}
                    onClick={() => hide({ status: "ARCHIVED", key: "alerts.archived" })}
                  >
                    {tBooks("card.archive")}
                  </StudioButton>
                </div>
              )}
              <StudioButton
                kind="danger"
                icon={Trash2}
                block
                disabled={saving}
                onClick={() => {
                  dismiss();
                  setDeleting(true);
                }}
              >
                {t("delete")}
              </StudioButton>
            </StudioDisclosure>
          )}
        </div>
      </div>

      {canManage && (
        <SaveBar
          editor={editor}
          flash={flash}
          canSave={canSave}
          coverUploading={coverUploading}
          hasFiles={files.length > 0}
          onSave={() => void save()}
          onPublish={() => void publish()}
          onDraft={(key) => hide({ status: "DRAFT", key })}
        />
      )}

      <ConfirmDialog
        open={hiding !== null}
        title={t("hideTitle")}
        body={t("hideOwned", { count: product.owner_count })}
        confirmLabel={t("hide")}
        busy={saving}
        onCancel={() => setHiding(null)}
        onConfirm={() => {
          if (hiding !== null) void setStatus(hiding);
        }}
      />
      <ConfirmDialog
        open={deleting}
        title={tBooks("confirm.deleteTitle")}
        body={
          product.owner_count > 0
            ? t("deleteOwned", { count: product.owner_count })
            : t("deleteBody")
        }
        confirmLabel={t("delete")}
        busy={saving}
        error={error}
        onCancel={() => setDeleting(false)}
        onConfirm={() =>
          void (async () => {
            if (!(await editor.remove())) return;
            refreshStudio();
            router.push(SHELF);
          })()
        }
      />
      {unsaved.dialog}
    </div>
  );
}

/** The book as its card on the site names it. */
function Caption({ title, price }: { title: string; price: string }) {
  return (
    <div className="flex items-start justify-between gap-3 text-[15px] leading-[1.7]">
      <strong className="text-studio-ink min-w-0 [overflow-wrap:anywhere]">
        <bdi>{title}</bdi>
      </strong>
      <b className="text-studio-blue shrink-0 whitespace-nowrap" data-testid="cover-price">
        {price}
      </b>
    </div>
  );
}

/** What is worth saying now, then save and publish: one of them is the main action, by where the book is. */
function SaveBar({
  editor,
  flash,
  canSave,
  coverUploading,
  hasFiles,
  onSave,
  onPublish,
  onDraft,
}: {
  editor: BookEditorState;
  flash: Flash | null;
  canSave: boolean;
  coverUploading: boolean;
  hasFiles: boolean;
  onSave: () => void;
  onPublish: () => void;
  onDraft: (successKey: "alerts.unpublished" | "alerts.restored") => void;
}) {
  const t = useTranslations("studio.books");
  const tBooks = useTranslations("books");
  const tBar = useTranslations("studio.courses.bar");
  const { product, form, dirty, saving } = editor;
  if (product === null || form === null) return null;
  const { status } = product;

  const line: SaveBarLine | null =
    flash !== null
      ? { tone: flash.variant === "error" ? "bad" : "ok", text: flash.message }
      : (form.title ?? "").trim() === ""
        ? { tone: "bad", text: t("needsName") }
        : coverUploading
          ? { tone: "muted", text: tBar("coverUploading") }
          : dirty
            ? { tone: "wait", text: tBar("unsaved") }
            : status !== "PUBLISHED" && !hasFiles
              ? { tone: "muted", text: t("needsFile") }
              : null;

  const save = (kind: "primary" | "outline") => (
    <StudioButton
      kind={kind}
      disabled={saving || !dirty || !canSave}
      onClick={onSave}
      className="max-sm:flex-1"
      data-testid="save-book"
    >
      {status === "DRAFT" ? tBar("saveDraft") : tBooks("form.save")}
    </StudioButton>
  );

  return (
    <StudioSaveBar line={line}>
      {status === "PUBLISHED" ? (
        <>
          <StudioButton
            icon={Undo2}
            disabled={saving}
            onClick={() => onDraft("alerts.unpublished")}
            className="max-sm:flex-1"
          >
            {tBooks("card.unpublish")}
          </StudioButton>
          {save("primary")}
        </>
      ) : (
        <>
          {status === "ARCHIVED" && (
            <StudioButton
              icon={RotateCcw}
              disabled={saving}
              onClick={() => onDraft("alerts.restored")}
              className="max-sm:flex-1"
            >
              {tBooks("card.restore")}
            </StudioButton>
          )}
          {(status === "DRAFT" || dirty) && save("outline")}
          <StudioButton
            kind="primary"
            icon={Globe}
            disabled={saving || !hasFiles || !canSave}
            onClick={onPublish}
            className="max-sm:flex-1"
            data-testid="publish-book"
          >
            {t("publish")}
          </StudioButton>
        </>
      )}
    </StudioSaveBar>
  );
}
