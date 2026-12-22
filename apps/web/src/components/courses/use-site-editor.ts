"use client";

import { useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";
import { useAuth } from "@/components/auth-provider";
import type { SiteSetter } from "@/components/courses/site-sections";
import { getLmsSiteProfile, saveLmsSiteProfile, type LmsSiteProfile } from "@/lib/api";
import type { LearnSiteContent } from "@/lib/learn-api";

/**
 * The public site's document as its editor holds it (docs/lms/09), whoever draws it: the school's
 * builder and the studio's page are two views of this one hook.
 *
 * The draft is always the WHOLE document the server sent, patched block by block, and a save sends
 * all of it back. So a field no control on a screen touches still goes back as it came. `say` is how
 * the screen reports a save: a toast in one, the save bar in the other.
 *
 * `data.configured` means "a row exists", and a site opened from the public sign-up has one from its
 * first minute, holding only a colour. Nothing here, or on either screen, may read it as "set up".
 */
export function useSiteEditor(say: (variant: "success" | "error", message: string) => void) {
  const t = useTranslations("lms.site");
  const { can } = useAuth();
  const canRead = can("course.read");
  const editable = can("course.manage");

  const [data, setData] = useState<LmsSiteProfile | null>(null);
  const [draft, setDraft] = useState<LearnSiteContent | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const load = useCallback(() => {
    setError(null);
    return getLmsSiteProfile()
      .then((res) => {
        setData(res);
        setDraft(res.content);
      })
      .catch((e) => setError(e instanceof Error ? e.message : String(e)));
  }, []);

  useEffect(() => {
    // Never fetch a site this person may not see: the screen says so without asking the API.
    if (canRead) void load();
  }, [canRead, load]);

  const dirty = draft !== null && data !== null && JSON.stringify(draft) !== JSON.stringify(data.content);

  const set = useCallback<SiteSetter>((block, patch) => {
    setDraft((d) => (d === null ? d : { ...d, [block]: { ...d[block], ...patch } }));
  }, []);

  const save = useCallback(async () => {
    if (draft === null) return;
    setSaving(true);
    try {
      const res = await saveLmsSiteProfile(draft);
      setData(res);
      // Typed while the save was on its way: it stays on screen, still unsaved.
      setDraft((current) => (current === draft ? res.content : current));
      say("success", t("saved"));
    } catch (e) {
      say("error", e instanceof Error ? e.message : t("saveFailed"));
    } finally {
      setSaving(false);
    }
  }, [draft, say, t]);

  // ⌘S / Ctrl+S. The save button is always on screen, but nobody who has ever used a builder
  // reaches for the mouse to save.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        if (editable && dirty && !saving) void save();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [editable, dirty, saving, save]);

  const handle = data?.site.subdomain ?? null;

  return {
    canRead,
    editable,
    data,
    draft,
    error,
    reload: load,
    saving,
    dirty,
    set,
    save,
    discard: () => {
      if (data !== null) setDraft(data.content);
    },
    /** Where the site is served, or null until it has an address. The server's own link when it has one. */
    liveUrl: data?.site.url ?? (handle === null ? null : `/learn/${handle}`),
    /** The site by path on this origin, which is what the live preview can talk to. */
    previewPath: handle === null ? null : `/learn/${handle}`,
  };
}

type PreviewPage = "home" | "courses" | "about" | "faq" | "contact" | "legal";

/** The pages a preview can show: the ones the site menu has right now, in the draft. */
export function previewPages(
  draft: LearnSiteContent,
  label: (page: PreviewPage) => string,
): { value: string; label: string }[] {
  return [
    { value: "", label: label("home") },
    { value: "/courses", label: label("courses") },
    ...(draft.pages.about ? [{ value: "/about", label: label("about") }] : []),
    ...(draft.pages.faq ? [{ value: "/faq", label: label("faq") }] : []),
    ...(draft.pages.contact ? [{ value: "/contact", label: label("contact") }] : []),
    { value: "/legal/terms", label: label("legal") },
  ];
}
