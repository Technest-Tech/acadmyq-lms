"use client";

import { EditorContent, type Editor } from "@tiptap/react";
import { Loader2, type LucideIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { Fragment, useRef, useState } from "react";
import { Field, inputClass } from "@/components/courses/form-bits";
import { useRichText, useRichTextTools } from "@/components/courses/use-rich-text";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { cn } from "@/lib/utils";

/**
 * The school's writing surface for a blog post. What it can write is `useRichText`, shared with the
 * studio's editor.
 *
 * Uncontrolled: `initialHtml` seeds it once and `onChange` reports every edit. The parent remounts
 * it (via `key`) to load a different post.
 */
export function RichTextEditor({
  initialHtml,
  onChange,
  disabled = false,
  placeholder,
}: {
  initialHtml: string;
  onChange: (html: string) => void;
  disabled?: boolean;
  placeholder?: string;
}) {
  const editor = useRichText({
    initialHtml,
    onChange,
    disabled,
    placeholder,
    className:
      "blog-prose prose prose-neutral dark:prose-invert max-w-none min-h-[22rem] px-4 py-5 sm:px-6 focus:outline-none",
  });

  return (
    <div className="bg-card overflow-hidden rounded-2xl shadow-sm ring-1 ring-foreground/[0.06]">
      {editor !== null && !disabled && <Toolbar editor={editor} />}
      <EditorContent editor={editor} />
    </div>
  );
}

// ── toolbar ──────────────────────────────────────────────────────────────────

function Toolbar({ editor }: { editor: Editor }) {
  const t = useTranslations("blog.editor");
  const fileRef = useRef<HTMLInputElement>(null);
  const { groups, uploading, uploadError, insertImage, dialog, closeDialog, href, ...apply } =
    useRichTextTools(editor, { pickImage: () => fileRef.current?.click() });

  return (
    <div className="bg-muted/40 sticky top-0 z-10 border-b backdrop-blur">
      <div className="no-scrollbar flex items-center gap-0.5 overflow-x-auto px-2 py-1.5">
        {groups.map((tools, i) => (
          <Fragment key={tools[0]!.id}>
            {i > 0 && <Divider />}
            {tools.map(({ id, Icon, active, disabled, run }) => {
              const spin = id === "image" && uploading !== null;
              return (
                <ToolButton
                  key={id}
                  Icon={spin ? Loader2 : Icon}
                  label={t(id)}
                  active={active}
                  disabled={disabled}
                  spin={spin}
                  onClick={run}
                />
              );
            })}
          </Fragment>
        ))}

        {uploading !== null && (
          <span className="text-muted-foreground ms-1 shrink-0 text-xs tabular-nums">
            {uploading}%
          </span>
        )}
      </div>

      {uploadError && (
        <p className="text-destructive border-t px-3 py-1.5 text-xs" role="alert">
          {uploadError}
        </p>
      )}

      <input
        ref={fileRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) void insertImage(file);
        }}
      />

      {dialog === "link" && (
        <UrlDialog
          title={t("linkTitle")}
          label={t("linkUrl")}
          placeholder="https://"
          initial={href}
          onClose={closeDialog}
          onSubmit={apply.applyLink}
        />
      )}

      {dialog === "youtube" && (
        <UrlDialog
          title={t("youtubeTitle")}
          label={t("youtubeUrl")}
          placeholder="https://www.youtube.com/watch?v=…"
          invalidMessage={t("youtubeInvalid")}
          onClose={closeDialog}
          // `setYoutubeVideo` refuses anything that is not a YouTube URL — the dialog stays open and
          // says so rather than silently inserting nothing.
          onSubmit={apply.applyYoutube}
        />
      )}
    </div>
  );
}

function ToolButton({
  Icon,
  label,
  onClick,
  active = false,
  disabled = false,
  spin = false,
}: {
  Icon: LucideIcon;
  label: string;
  onClick: () => void;
  active?: boolean;
  disabled?: boolean;
  spin?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      aria-pressed={active}
      title={label}
      className={cn(
        "flex size-8 shrink-0 items-center justify-center rounded-lg transition-colors",
        "focus-visible:ring-ring/60 focus-visible:ring-2 focus-visible:outline-none",
        "disabled:pointer-events-none disabled:opacity-40",
        active
          ? "bg-primary/10 text-primary"
          : "text-muted-foreground hover:bg-foreground/[0.06] hover:text-foreground",
      )}
    >
      <Icon className={cn("size-4", spin && "animate-spin")} aria-hidden />
    </button>
  );
}

function Divider() {
  return <span className="bg-border mx-1 h-5 w-px shrink-0" aria-hidden />;
}

/** One URL in, one action out. `onSubmit` returns false to keep the dialog open (invalid input). */
function UrlDialog({
  title,
  label,
  placeholder,
  initial = "",
  invalidMessage,
  onClose,
  onSubmit,
}: {
  title: string;
  label: string;
  placeholder: string;
  initial?: string;
  invalidMessage?: string;
  onClose: () => void;
  onSubmit: (url: string) => boolean;
}) {
  const t = useTranslations("blog.editor");
  const [url, setUrl] = useState(initial);
  const [invalid, setInvalid] = useState(false);

  function submit() {
    if (onSubmit(url.trim())) onClose();
    else setInvalid(true);
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={title}
      size="sm"
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {t("cancel")}
          </Button>
          <Button onClick={submit}>{t("apply")}</Button>
        </>
      }
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <Field label={label} hint={invalid ? invalidMessage : undefined}>
          <input
            className={inputClass}
            value={url}
            dir="ltr"
            autoFocus
            inputMode="url"
            placeholder={placeholder}
            onChange={(e) => {
              setUrl(e.target.value);
              setInvalid(false);
            }}
          />
        </Field>
      </form>
    </Modal>
  );
}
