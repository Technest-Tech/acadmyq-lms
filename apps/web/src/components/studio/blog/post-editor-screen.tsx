"use client";

import { ArrowRight, ExternalLink, Globe, Lock, Newspaper, Trash2, Undo2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { useAuth } from "@/components/auth-provider";
import { foldSlug, postUrl, useBlogPost, useSaveShortcut } from "@/components/courses/use-blog";
import { useFlash } from "@/components/courses/use-flash";
import { formatRelativeTime } from "@/lib/time";
import { cn } from "@/lib/utils";
import { StudioButton, StudioIconButton } from "../button";
import { StudioCopyLink } from "../copy-link";
import { ConfirmDialog } from "../courses/confirm-dialog";
import { fieldClass, StudioDisclosure, StudioField, textareaFieldClass } from "../courses/fields";
import { CoverUpload } from "../courses/uploads";
import { StudioEditorBar, type EditorLine } from "../editor-bar";
import { StudioEmpty, StudioNote, StudioSkeleton } from "../feedback";
import { StudioPageHeader, StudioPanel } from "../panel";
import { useUnsavedPage } from "../unsaved";
import { PostStatusChip } from "./blog-screen";
import { StudioRichText } from "./rich-text";
import { useExplainPost } from "./use-explain-post";

const LIST = "/lms/blog";

/**
 * `/lms/blog/[id]` in the studio: the title and the writing in the wide column; the cover, the summary,
 * the writer's name and the address beside it; and the bar that stays, with save and publish.
 *
 * Loading, saving and publishing are `useBlogPost`, shared with the school's editor. Leaving with
 * something unsaved asks first, and Ctrl/⌘+S saves.
 */
export function StudioPostEditor({ postId }: { postId: string }) {
  const t = useTranslations("blog");
  const { can } = useAuth();
  return can("course.read") ? (
    <Editor postId={postId} />
  ) : (
    <StudioEmpty icon={Lock} title={t("noAccess")} />
  );
}

function Editor({ postId }: { postId: string }) {
  const t = useTranslations("studio.blog");
  const tBlog = useTranslations("blog");
  const tBar = useTranslations("studio.courses.bar");
  const tManage = useTranslations("studio.courses");
  const tTools = useTranslations("studio.tools");
  const locale = useLocale();
  const router = useRouter();
  const { flash, show, dismiss } = useFlash();
  const editor = useBlogPost(postId, { say: show, explain: useExplainPost() });
  const { post, draft, patch, dirty, saving, coverBusy, canManage } = editor;
  const [deleting, setDeleting] = useState(false);
  const unsaved = useUnsavedPage(dirty || coverBusy);

  const canSave =
    draft !== null && draft.title.trim() !== "" && draft.slug !== "" && !saving && !coverBusy;
  async function save() {
    dismiss();
    if (await editor.save()) show("success", tBlog("alerts.saved"));
  }
  useSaveShortcut(() => {
    if (canManage && canSave && dirty) void save();
  });

  if (editor.notFound) {
    return (
      <StudioEmpty
        icon={Newspaper}
        title={t("notFound")}
        hint={t("notFoundHint")}
        action={<StudioButton href={LIST}>{t("back")}</StudioButton>}
      />
    );
  }
  if (post === null || draft === null) {
    return editor.loadFailed ? (
      <StudioNote
        tone="bad"
        data-testid="post-failed"
        action={
          <StudioButton size="sm" onClick={editor.reload}>
            {tManage("retry")}
          </StudioButton>
        }
      >
        {t("postFailed")}
      </StudioNote>
    ) : (
      <div data-testid="post-loading" className="grid grid-cols-1 gap-5">
        <StudioSkeleton className="h-10 w-52" />
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1.83fr)_minmax(280px,1fr)]">
          <StudioSkeleton className="rounded-studio h-[28rem] w-full" />
          <StudioSkeleton className="rounded-studio h-72 w-full" />
        </div>
      </div>
    );
  }

  const published = post.status === "PUBLISHED";
  const url = published ? postUrl(editor.siteUrl, post.slug) : null;
  const address = postUrl(editor.siteUrl, draft.slug);
  const error = flash?.variant === "error" ? flash.message : null;

  const line: EditorLine | null =
    flash !== null
      ? { tone: flash.variant === "error" ? "bad" : "ok", text: flash.message }
      : draft.title.trim() === ""
        ? { tone: "bad", text: t("needsTitle") }
        : draft.slug === ""
          ? { tone: "bad", text: t("needsSlug") }
          : coverBusy
            ? { tone: "muted", text: tBar("coverUploading") }
            : dirty
              ? { tone: "wait", text: tBar("unsaved") }
              : post.updated_at !== null
                ? {
                    tone: "muted",
                    text: tBlog("editor.savedAt", {
                      when: formatRelativeTime(post.updated_at, locale),
                    }),
                  }
                : null;

  return (
    <div data-testid="studio-post-editor">
      <div className="flex items-start gap-1">
        <StudioIconButton
          icon={ArrowRight}
          label={t("back")}
          onClick={() => unsaved.leave(LIST)}
          className="-ms-2 mt-[-3px] md:mt-px ltr:[&_svg]:rotate-180"
        />
        <StudioPageHeader
          title={canManage ? t("editTitle") : post.title}
          action={<PostStatusChip status={post.status} />}
          className="min-w-0 flex-1"
        />
      </div>

      <div className="grid grid-cols-1 items-start gap-[14px] md:gap-5 lg:grid-cols-[minmax(0,1.83fr)_minmax(280px,1fr)]">
        <div className="grid min-w-0 grid-cols-1 gap-[14px] md:gap-5">
          <StudioPanel>
            <StudioField label={t("title")}>
              {(field) => (
                <input
                  {...field}
                  maxLength={255}
                  dir="auto"
                  value={draft.title}
                  disabled={!canManage}
                  onChange={(e) => patch({ title: e.target.value })}
                  placeholder={t("titlePlaceholder")}
                  className={cn(fieldClass, "font-studio text-lg font-[650] md:text-xl")}
                />
              )}
            </StudioField>
          </StudioPanel>
          <StudioPanel flush data-testid="post-body">
            <StudioRichText
              key={post.id}
              initialHtml={post.content_html}
              disabled={!canManage}
              label={t("body")}
              placeholder={tBlog("editor.bodyPlaceholder")}
              onChange={(html) => patch({ content_html: html })}
            />
          </StudioPanel>
        </div>

        <div className="grid min-w-0 grid-cols-1 gap-[14px] md:gap-5">
          {canManage && (
            <StudioPanel title={tBlog("form.cover")} data-testid="post-cover">
              <CoverUpload
                url={post.cover_image_path}
                alt={tBlog("form.cover")}
                onChange={(id) => patch({ cover_media_asset_id: id })}
                onBusyChange={editor.setCoverBusy}
              />
            </StudioPanel>
          )}

          <StudioPanel title={tBlog("editor.details")}>
            <div className="grid grid-cols-1 gap-5">
              <StudioField
                label={tBlog("form.excerpt")}
                optional={tBlog("form.optional")}
                hint={tBlog("form.excerptHint")}
              >
                {(field) => (
                  <textarea
                    {...field}
                    rows={3}
                    maxLength={500}
                    dir="auto"
                    value={draft.excerpt}
                    disabled={!canManage}
                    onChange={(e) => patch({ excerpt: e.target.value })}
                    className={textareaFieldClass}
                  />
                )}
              </StudioField>
              <StudioField label={t("author")} optional={tBlog("form.optional")}>
                {(field) => (
                  <input
                    {...field}
                    maxLength={120}
                    dir="auto"
                    value={draft.author_name}
                    disabled={!canManage}
                    onChange={(e) => patch({ author_name: e.target.value })}
                    className={fieldClass}
                  />
                )}
              </StudioField>
              <StudioField label={t("slug")} hint={t("slugHint")}>
                {(field) => (
                  <input
                    {...field}
                    dir="ltr"
                    maxLength={255}
                    value={draft.slug}
                    disabled={!canManage}
                    onChange={(e) => patch({ slug: foldSlug(e.target.value) })}
                    className={fieldClass}
                  />
                )}
              </StudioField>
              {address !== null && (
                <p
                  dir="ltr"
                  className="text-studio-muted text-start text-[13px] [overflow-wrap:anywhere]"
                  data-testid="post-address"
                >
                  {address.replace(/^https?:\/\//, "")}
                </p>
              )}
              {/* The old address stops working the moment a new one is saved. */}
              {published && draft.slug !== post.slug && (
                <StudioNote tone="wait">{t("slugWarning")}</StudioNote>
              )}
            </div>
          </StudioPanel>

          {url !== null && (
            <StudioPanel title={t("linkTitle")}>
              <div className="grid grid-cols-1 gap-2">
                <StudioCopyLink url={url} title={post.title} block />
                <StudioButton kind="quiet" icon={ExternalLink} href={url} external block>
                  {tTools("openOnSite")}
                </StudioButton>
              </div>
            </StudioPanel>
          )}

          {canManage && (
            <StudioDisclosure title={tBlog("editor.delete")} data-testid="post-manage">
              <p className="text-studio-muted text-[13px] leading-[1.8]">{t("deleteBody")}</p>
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
                {tBlog("editor.delete")}
              </StudioButton>
            </StudioDisclosure>
          )}
        </div>
      </div>

      {canManage && (
        <StudioEditorBar line={line}>
          {published && (
            <StudioButton
              icon={Undo2}
              disabled={saving}
              onClick={() => void editor.changeStatus("DRAFT")}
              className="max-sm:flex-1"
            >
              {tBlog("row.unpublish")}
            </StudioButton>
          )}
          <StudioButton
            kind={published ? "primary" : "outline"}
            disabled={!canSave || !dirty}
            onClick={() => void save()}
            className="max-sm:flex-1"
            data-testid="save-post"
          >
            {published ? tBlog("editor.save") : tBar("saveDraft")}
          </StudioButton>
          {!published && (
            <StudioButton
              kind="primary"
              icon={Globe}
              disabled={!canSave}
              onClick={() => {
                dismiss();
                void editor.changeStatus("PUBLISHED");
              }}
              className="max-sm:flex-1"
              data-testid="publish-post"
            >
              {t("publish")}
            </StudioButton>
          )}
        </StudioEditorBar>
      )}

      <ConfirmDialog
        open={deleting}
        title={tBlog("confirm.deleteTitle")}
        body={t("deleteBody")}
        confirmLabel={tBlog("editor.delete")}
        busy={saving}
        error={error}
        onCancel={() => setDeleting(false)}
        onConfirm={() =>
          void editor.remove().then((gone) => {
            if (gone) router.push(LIST);
          })
        }
      />
      {unsaved.dialog}
    </div>
  );
}
