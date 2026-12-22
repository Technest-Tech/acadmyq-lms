"use client";

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useState, type ReactNode } from "react";
import { StudioButton } from "./button";
import { ConfirmDialog } from "./courses/confirm-dialog";
import { StudioNote } from "./feedback";

/**
 * Work that is not saved is never dropped without a question. Two shapes of the same promise: a page
 * that is an editor (`useUnsavedPage`) and a dialog that is one (`useUnsavedDialog`).
 */

/** The browser's own question before a reload or a closed tab. */
function useBeforeUnload(dirty: boolean) {
  useEffect(() => {
    if (!dirty) return;
    const ask = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", ask);
    return () => window.removeEventListener("beforeunload", ask);
  }, [dirty]);
}

/** The in-app address a press on this link would go to, or null when the press leaves the page alone. */
function destination(e: MouseEvent): string | null {
  if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey)
    return null;
  const link = e.target instanceof Element ? e.target.closest("a[href]") : null;
  if (!(link instanceof HTMLAnchorElement) || link.hasAttribute("download")) return null;
  if (link.target !== "" && link.target !== "_self") return null;
  const url = new URL(link.href, window.location.href);
  if (url.origin !== window.location.origin) return null;
  if (url.pathname === window.location.pathname && url.search === window.location.search)
    return null;
  return `${url.pathname}${url.search}${url.hash}`;
}

/**
 * For an editor page. While `dirty`, any link on the page (the sidebar's included) asks first, and so
 * does the browser. Render `dialog`, and call `leave(href)` from the page's own "back" button.
 */
export function useUnsavedPage(dirty: boolean): {
  leave: (href: string) => void;
  dialog: ReactNode;
} {
  const t = useTranslations("studio.courses.leave");
  const router = useRouter();
  const [to, setTo] = useState<string | null>(null);
  useBeforeUnload(dirty);

  useEffect(() => {
    if (!dirty) return;
    const stop = (e: MouseEvent) => {
      const href = destination(e);
      if (href === null) return;
      // In the capture phase, before the link's own handler has started the navigation.
      e.preventDefault();
      e.stopPropagation();
      setTo(href);
    };
    document.addEventListener("click", stop, true);
    return () => document.removeEventListener("click", stop, true);
  }, [dirty]);

  return {
    leave: (href) => (dirty ? setTo(href) : router.push(href)),
    dialog: (
      <ConfirmDialog
        open={to !== null}
        title={t("title")}
        body={t("body")}
        confirmLabel={t("confirm")}
        busy={false}
        onCancel={() => setTo(null)}
        onConfirm={() => {
          if (to !== null) router.push(to);
        }}
      />
    ),
  };
}

/**
 * For a dialog that is a form. Pass `close` as the dialog's `onClose`: with something typed it asks
 * instead of closing, in the dialog itself (`note` at the top of the body, `actions` as its footer),
 * so a stray press on the backdrop costs nothing.
 */
export function useUnsavedDialog(
  dirty: boolean,
  onClose: () => void,
): { close: () => void; asking: boolean; note: ReactNode; actions: ReactNode } {
  const t = useTranslations("studio.tools.unsaved");
  const [asked, setAsked] = useState(false);
  useBeforeUnload(dirty);
  const asking = asked && dirty;

  return {
    close: () => (dirty ? setAsked(true) : onClose()),
    asking,
    note: asking ? (
      <StudioNote tone="wait" data-testid="unsaved-note">
        {t("note")}
      </StudioNote>
    ) : null,
    actions: (
      <>
        <StudioButton kind="danger" onClick={onClose} data-testid="unsaved-discard">
          {t("discard")}
        </StudioButton>
        <StudioButton onClick={() => setAsked(false)} data-testid="unsaved-keep">
          {t("keep")}
        </StudioButton>
      </>
    ),
  };
}
