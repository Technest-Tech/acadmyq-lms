"use client";

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { ConfirmDialog } from "./courses/confirm-dialog";

/**
 * Asks before a page with unsaved edits is left. Put it in the page with `when` = there are some.
 *
 *  - a link inside the panel (the sidebar, a breadcrumb): the studio's own question, then onward;
 *  - closing or reloading the tab: the browser's question.
 *
 * The browser's back button is not covered: the app router offers no way to hold it.
 */
export function LeaveGuard({ when }: { when: boolean }) {
  const t = useTranslations("studio.courses.leave");
  const router = useRouter();
  const [target, setTarget] = useState<string | null>(null);

  useEffect(() => {
    if (!when) return;

    function onBeforeUnload(e: BeforeUnloadEvent) {
      e.preventDefault();
    }

    // In the capture phase, so it is asked before the link's own handler navigates.
    function onClick(e: MouseEvent) {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const link = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!link || link.hasAttribute("download") || (link.target !== "" && link.target !== "_self")) return;
      const url = new URL(link.href, window.location.href);
      // Another site goes through the browser's own question; the same page is not leaving.
      if (url.origin !== window.location.origin || url.pathname === window.location.pathname) return;
      e.preventDefault();
      e.stopPropagation();
      setTarget(url.pathname + url.search + url.hash);
    }

    window.addEventListener("beforeunload", onBeforeUnload);
    document.addEventListener("click", onClick, true);
    return () => {
      window.removeEventListener("beforeunload", onBeforeUnload);
      document.removeEventListener("click", onClick, true);
    };
  }, [when]);

  return (
    <ConfirmDialog
      open={target !== null}
      title={t("title")}
      body={t("body")}
      confirmLabel={t("confirm")}
      busy={false}
      onCancel={() => setTarget(null)}
      onConfirm={() => {
        if (target !== null) router.push(target);
      }}
    />
  );
}
