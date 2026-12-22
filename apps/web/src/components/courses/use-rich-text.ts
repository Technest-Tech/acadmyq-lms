"use client";

import Image from "@tiptap/extension-image";
import Youtube from "@tiptap/extension-youtube";
import { Placeholder } from "@tiptap/extensions";
import { useEditor, useEditorState, type Editor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import {
  Bold,
  Code2,
  Heading2,
  Heading3,
  ImagePlus,
  Italic,
  Link2,
  Link2Off,
  List,
  ListOrdered,
  Minus,
  Quote,
  Redo2,
  SquarePlay,
  Strikethrough,
  Underline as UnderlineIcon,
  Undo2,
  type LucideIcon,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { confirmMediaUploaded, requestMediaUpload, uploadFileToTarget } from "@/lib/api";

/**
 * The blog's writing surface (docs/lms/12): Tiptap with the StarterKit plus images and YouTube. What
 * it can write and what its buttons do live here; the school's `RichTextEditor` and the studio's
 * draw them.
 */

/**
 * An uploaded image remembers its media-asset id. The API stores the id and re-signs the URL on
 * every read (docs/lms/12 §3), so the `src` in the editor is only ever for display: a local object
 * URL right after upload, a fresh signed URL after a reload.
 */
const BlogImage = Image.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      mediaId: {
        default: null,
        parseHTML: (el: HTMLElement) => el.getAttribute("data-media-id"),
        renderHTML: (attrs: { mediaId?: string | null }) =>
          attrs.mediaId ? { "data-media-id": attrs.mediaId } : {},
      },
    };
  },
});

/**
 * Uncontrolled: `initialHtml` seeds it once and `onChange` reports every edit. The parent remounts it
 * (via `key`) to load a different post. Every block carries `dir="auto"` (`textDirection`), so an
 * Arabic paragraph and an English one sit correctly in the same post.
 */
export function useRichText({
  initialHtml,
  onChange,
  disabled = false,
  placeholder,
  className,
  label,
}: {
  initialHtml: string;
  onChange: (html: string) => void;
  disabled?: boolean;
  placeholder?: string;
  /** Classes of the writing area itself. */
  className: string;
  /** Its accessible name. */
  label?: string;
}): Editor | null {
  return useEditor({
    // Next renders this on the server first; Tiptap must wait for the browser.
    immediatelyRender: false,
    editable: !disabled,
    textDirection: "auto",
    extensions: [
      StarterKit.configure({
        // The post title is the page's H1; the body's outline starts at H2.
        heading: { levels: [2, 3] },
        link: {
          openOnClick: false,
          autolink: true,
          defaultProtocol: "https",
          HTMLAttributes: { target: "_blank", rel: "noopener noreferrer" },
        },
      }),
      BlogImage,
      Youtube.configure({ nocookie: true, modestBranding: true, rel: 0 }),
      Placeholder.configure({ placeholder: placeholder ?? "" }),
    ],
    content: initialHtml,
    onUpdate: ({ editor: e }) => onChange(e.getHTML()),
    editorProps: {
      attributes: {
        class: className,
        ...(label ? { role: "textbox", "aria-multiline": "true", "aria-label": label } : {}),
      },
    },
  });
}

/** One button of the toolbar. `id` names it in `blog.editor.<id>`. */
export interface RichTextTool {
  id:
    | "undo"
    | "redo"
    | "heading2"
    | "heading3"
    | "bold"
    | "italic"
    | "underline"
    | "strike"
    | "bulletList"
    | "orderedList"
    | "quote"
    | "codeBlock"
    | "divider"
    | "link"
    | "unlink"
    | "image"
    | "youtube";
  Icon: LucideIcon;
  active?: boolean;
  disabled?: boolean;
  run: () => void;
}

/**
 * Deliberately a SMALL toolbar: headings, emphasis, lists, quote, code, link, image, video. A course
 * creator writing an article needs those; font pickers and colour wheels are how a blog ends up
 * looking like a ransom note.
 */
export function useRichTextTools(
  editor: Editor,
  {
    pickImage,
    explain,
    onUploaded,
  }: {
    /** Opens the file picker; the file comes back through `insertImage`. */
    pickImage: () => void;
    /** Says why a picture was refused; the server's own words when left out. */
    explain?: (error: unknown) => string;
    /** A picture is stored: the plan's storage moved. */
    onUploaded?: () => void;
  },
) {
  const t = useTranslations("blog.editor");
  const [uploading, setUploading] = useState<number | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [dialog, setDialog] = useState<"link" | "youtube" | null>(null);

  // Tiptap 3 does not re-render on every transaction; subscribe to exactly what the buttons show.
  const state = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      bold: e.isActive("bold"),
      italic: e.isActive("italic"),
      underline: e.isActive("underline"),
      strike: e.isActive("strike"),
      h2: e.isActive("heading", { level: 2 }),
      h3: e.isActive("heading", { level: 3 }),
      bullet: e.isActive("bulletList"),
      ordered: e.isActive("orderedList"),
      quote: e.isActive("blockquote"),
      code: e.isActive("codeBlock"),
      link: e.isActive("link"),
      href: (e.getAttributes("link").href as string | undefined) ?? "",
      canUndo: e.can().undo(),
      canRedo: e.can().redo(),
    }),
  });

  /** Upload through the LMS media pipeline (reserve → PUT → confirm), then drop it in. */
  async function insertImage(file: File) {
    setUploadError(null);
    setUploading(0);
    try {
      const { mediaAssetId, upload } = await requestMediaUpload({
        filename: file.name,
        content_type: file.type || "image/jpeg",
        kind: "IMAGE",
        size_bytes: file.size,
      });
      await uploadFileToTarget(upload, file, setUploading);
      await confirmMediaUploaded(mediaAssetId);
      editor
        .chain()
        .focus()
        .insertContent({
          type: "image",
          attrs: { src: URL.createObjectURL(file), alt: "", mediaId: mediaAssetId },
        })
        .run();
      onUploaded?.();
    } catch (e) {
      setUploadError(explain ? explain(e) : e instanceof Error ? e.message : t("uploadFailed"));
    } finally {
      setUploading(null);
    }
  }

  const chain = () => editor.chain().focus();
  const groups: RichTextTool[][] = [
    [
      { id: "undo", Icon: Undo2, disabled: !state.canUndo, run: () => chain().undo().run() },
      { id: "redo", Icon: Redo2, disabled: !state.canRedo, run: () => chain().redo().run() },
    ],
    [
      {
        id: "heading2",
        Icon: Heading2,
        active: state.h2,
        run: () => chain().toggleHeading({ level: 2 }).run(),
      },
      {
        id: "heading3",
        Icon: Heading3,
        active: state.h3,
        run: () => chain().toggleHeading({ level: 3 }).run(),
      },
    ],
    [
      { id: "bold", Icon: Bold, active: state.bold, run: () => chain().toggleBold().run() },
      { id: "italic", Icon: Italic, active: state.italic, run: () => chain().toggleItalic().run() },
      {
        id: "underline",
        Icon: UnderlineIcon,
        active: state.underline,
        run: () => chain().toggleUnderline().run(),
      },
      {
        id: "strike",
        Icon: Strikethrough,
        active: state.strike,
        run: () => chain().toggleStrike().run(),
      },
    ],
    [
      {
        id: "bulletList",
        Icon: List,
        active: state.bullet,
        run: () => chain().toggleBulletList().run(),
      },
      {
        id: "orderedList",
        Icon: ListOrdered,
        active: state.ordered,
        run: () => chain().toggleOrderedList().run(),
      },
      {
        id: "quote",
        Icon: Quote,
        active: state.quote,
        run: () => chain().toggleBlockquote().run(),
      },
      {
        id: "codeBlock",
        Icon: Code2,
        active: state.code,
        run: () => chain().toggleCodeBlock().run(),
      },
      { id: "divider", Icon: Minus, run: () => chain().setHorizontalRule().run() },
    ],
    [
      { id: "link", Icon: Link2, active: state.link, run: () => setDialog("link") },
      ...(state.link
        ? [
            {
              id: "unlink" as const,
              Icon: Link2Off,
              run: () => void chain().extendMarkRange("link").unsetLink().run(),
            },
          ]
        : []),
      { id: "image", Icon: ImagePlus, disabled: uploading !== null, run: pickImage },
      { id: "youtube", Icon: SquarePlay, run: () => setDialog("youtube") },
    ],
  ];

  return {
    groups,
    uploading,
    uploadError,
    insertImage,
    dialog,
    closeDialog: () => setDialog(null),
    /** The address of the link the cursor is in, or empty. */
    href: state.href,
    /** An empty address takes the link away. */
    applyLink: (url: string): boolean => {
      if (url === "") chain().extendMarkRange("link").unsetLink().run();
      else chain().extendMarkRange("link").setLink({ href: url }).run();
      return true;
    },
    /** False for anything that is not a YouTube address: nothing was put in. */
    applyYoutube: (url: string): boolean =>
      url !== "" && chain().setYoutubeVideo({ src: url }).run(),
  };
}
