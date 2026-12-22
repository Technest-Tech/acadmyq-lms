"use client";

import { EditorContent, type Editor } from "@tiptap/react";
import { LoaderCircle } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, useRef, useState } from "react";
import {
  useRichText,
  useRichTextTools,
  type RichTextTool,
} from "@/components/courses/use-rich-text";
import { ApiError } from "@/lib/api";
import { cn } from "@/lib/utils";
import { StudioButton } from "../button";
import { fieldClass, StudioField } from "../courses/fields";
import { StudioDialog } from "../dialog";
import { StudioNote } from "../feedback";
import { useStudioData } from "../studio-data";

/**
 * The studio's writing surface: the toolbar over the page, staying in sight while a long post scrolls.
 * What it can write is `useRichText`, shared with the school's editor. Remount it (`key`) to load
 * another post.
 */
export function StudioRichText({
  initialHtml,
  onChange,
  disabled = false,
  placeholder,
  label,
}: {
  initialHtml: string;
  onChange: (html: string) => void;
  disabled?: boolean;
  placeholder?: string;
  label: string;
}) {
  const editor = useRichText({
    initialHtml,
    onChange,
    disabled,
    placeholder,
    label,
    className:
      "blog-prose prose prose-neutral text-studio-ink max-w-none min-h-[22rem] px-4 py-5 outline-none md:px-6 md:py-6",
  });

  return (
    <div className="has-[.ProseMirror:focus-visible]:outline-studio-blue rounded-studio has-[.ProseMirror:focus-visible]:outline-2">
      {editor !== null && !disabled && <Toolbar editor={editor} />}
      <EditorContent editor={editor} />
    </div>
  );
}

function Toolbar({ editor }: { editor: Editor }) {
  const t = useTranslations("blog.editor");
  const tStudio = useTranslations("studio.blog");
  const tMedia = useTranslations("courses.media");
  const { refresh } = useStudioData();
  const file = useRef<HTMLInputElement>(null);
  const tools = useRichTextTools(editor, {
    pickImage: () => file.current?.click(),
    explain: (e) =>
      e instanceof ApiError &&
      (e.body as { code?: string } | undefined)?.code === "storage_limit_reached"
        ? tMedia("storageFull")
        : t("uploadFailed"),
    onUploaded: refresh,
  });

  return (
    <div className="bg-studio-surface border-studio-rule sticky top-0 z-[5] rounded-t-[14px] border-b">
      <div
        role="toolbar"
        aria-label={tStudio("toolbar")}
        className="flex items-center gap-0.5 overflow-x-auto px-2 py-1.5 [scrollbar-width:none] md:flex-wrap md:px-4 [&::-webkit-scrollbar]:hidden"
      >
        {tools.groups.map((group, i) => (
          <span key={group[0]!.id} className="flex shrink-0 items-center gap-0.5">
            {i > 0 && <span aria-hidden className="bg-studio-rule mx-1 h-5 w-px shrink-0" />}
            {group.map((tool) => (
              <ToolButton
                key={tool.id}
                tool={tool}
                label={t(tool.id)}
                busy={tool.id === "image" && tools.uploading !== null}
              />
            ))}
          </span>
        ))}
        {tools.uploading !== null && (
          <span role="status" className="text-studio-muted ms-1 shrink-0 text-[13px]">
            {tMedia("uploading")} {tools.uploading}%
          </span>
        )}
      </div>
      {tools.uploadError !== null && (
        <div className="px-3 pb-3 md:px-5">
          <StudioNote tone="bad">{tools.uploadError}</StudioNote>
        </div>
      )}
      <input
        ref={file}
        type="file"
        accept="image/*"
        aria-label={t("image")}
        tabIndex={-1}
        className="hidden"
        onChange={(e) => {
          const picked = e.target.files?.[0];
          e.target.value = "";
          if (picked) void tools.insertImage(picked);
        }}
      />

      {tools.dialog === "link" && (
        <AddressDialog
          title={t("linkTitle")}
          label={t("linkUrl")}
          hint={tools.href !== "" ? tStudio("linkRemoveHint") : undefined}
          placeholder="https://"
          initial={tools.href}
          onClose={tools.closeDialog}
          onSubmit={tools.applyLink}
        />
      )}
      {tools.dialog === "youtube" && (
        <AddressDialog
          title={t("youtubeTitle")}
          label={t("youtubeUrl")}
          placeholder="https://www.youtube.com/watch?v=…"
          invalid={t("youtubeInvalid")}
          onClose={tools.closeDialog}
          onSubmit={tools.applyYoutube}
        />
      )}
    </div>
  );
}

function ToolButton({ tool, label, busy }: { tool: RichTextTool; label: string; busy: boolean }) {
  const Icon = busy ? LoaderCircle : tool.Icon;
  return (
    <button
      type="button"
      onClick={tool.run}
      disabled={tool.disabled}
      aria-label={label}
      aria-pressed={tool.active}
      title={label}
      className={cn(
        "studio-focus studio-press inline-flex size-10 shrink-0 items-center justify-center rounded-[9px] focus-visible:-outline-offset-2! disabled:opacity-40",
        tool.active
          ? "bg-studio-tint-strong text-studio-blue-ink"
          : "text-studio-subtle hover:bg-studio-sunken hover:text-studio-blue-ink",
      )}
    >
      <Icon className={cn("size-[18px]", busy && "animate-spin")} aria-hidden strokeWidth={1.85} />
    </button>
  );
}

/** One address in, one action out. `onSubmit` answers false for one it cannot use: the window stays and says so. */
function AddressDialog({
  title,
  label,
  hint,
  placeholder,
  initial = "",
  invalid,
  onClose,
  onSubmit,
}: {
  title: string;
  label: string;
  hint?: string;
  placeholder: string;
  initial?: string;
  invalid?: string;
  onClose: () => void;
  onSubmit: (url: string) => boolean;
}) {
  const t = useTranslations("blog.editor");
  const formId = useId();
  const [url, setUrl] = useState(initial);
  const [refused, setRefused] = useState(false);
  return (
    <StudioDialog
      open
      onClose={onClose}
      title={title}
      size="sm"
      footer={
        <>
          <StudioButton kind="quiet" onClick={onClose}>
            {t("cancel")}
          </StudioButton>
          <StudioButton kind="primary" type="submit" form={formId}>
            {t("apply")}
          </StudioButton>
        </>
      }
    >
      <form
        id={formId}
        className="grid grid-cols-1 gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          // The window is drawn inside the page through a portal: the page has a form of its own.
          e.stopPropagation();
          if (onSubmit(url.trim())) onClose();
          else setRefused(true);
        }}
      >
        {refused && invalid && <StudioNote tone="bad">{invalid}</StudioNote>}
        <StudioField label={label} hint={hint}>
          {(field) => (
            <input
              {...field}
              autoFocus
              dir="ltr"
              inputMode="url"
              value={url}
              placeholder={placeholder}
              onChange={(e) => {
                setUrl(e.target.value);
                setRefused(false);
              }}
              className={fieldClass}
            />
          )}
        </StudioField>
      </form>
    </StudioDialog>
  );
}
