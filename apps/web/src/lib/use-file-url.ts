"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/**
 * A private file as an address this page can show. The file has no link of its own: it is fetched with
 * the reader's own sign-in, at once (`now`) or when they ask for it, and let go of when the page does.
 */
export function useFileUrl(load: () => Promise<string>, { now = false }: { now?: boolean } = {}) {
  const [url, setUrl] = useState<string | null>(null);
  const [state, setState] = useState<"idle" | "loading" | "failed" | "ready">("idle");
  const loader = useRef(load);
  loader.current = load;
  const alive = useRef(true);

  const open = useCallback(async (): Promise<string | null> => {
    setState("loading");
    try {
      const next = await loader.current();
      if (!alive.current) {
        URL.revokeObjectURL(next);
        return null;
      }
      setUrl(next);
      setState("ready");
      return next;
    } catch {
      if (alive.current) setState("failed");
      return null;
    }
  }, []);

  useEffect(() => {
    alive.current = true;
    if (now) void open();
    return () => {
      alive.current = false;
    };
  }, [now, open]);
  useEffect(
    () => () => {
      if (url !== null) URL.revokeObjectURL(url);
    },
    [url],
  );

  /** Into a tab of its own. The tab opens with the press: one opened after the wait is blocked. */
  function openTab() {
    const tab = window.open("", "_blank");
    void (url !== null ? Promise.resolve(url) : open()).then((ready) => {
      if (ready === null) tab?.close();
      else if (tab) tab.location.href = ready;
    });
  }

  return { url, state, retry: () => void open(), openTab };
}

/** "3.4 MB", "120 KB": a file's size as its row says it. */
export function fileSize(bytes: number, locale: string): string {
  const mb = bytes / (1024 * 1024);
  const [value, unit] = mb >= 1 ? [mb, "megabyte"] : [Math.max(1, bytes / 1024), "kilobyte"];
  return new Intl.NumberFormat(locale, {
    style: "unit",
    unit,
    unitDisplay: "short",
    maximumFractionDigits: mb >= 1 ? 1 : 0,
  }).format(value);
}
