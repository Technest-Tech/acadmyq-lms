"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  getCertificateSettings,
  saveCertificateSettings,
  saveCourseCertificate,
  type CertificateChoice,
  type CertificateMode,
  type CertificateSettings,
  type CertificateTextField,
} from "@/lib/studio-api";
import type { CertLang } from "@/components/certificates/kit";

/** Whose certificate is on the screen: the whole site's, or one course's by its id. */
export type CertificateScope = string;

export interface CertificateDraft {
  /** Always OWN for the site: whether it gives certificates at all is `choice.enabled`. */
  mode: CertificateMode;
  choice: CertificateChoice;
}

function savedDraft(settings: CertificateSettings, scope: CertificateScope): CertificateDraft {
  const course = settings.courses.find((c) => c.id === scope);
  if (course === undefined) return { mode: "OWN", choice: settings.site };
  // A course that follows the site starts from what the site prints when it is given its own.
  return { mode: course.mode, choice: course.settings ?? settings.site };
}

/** Only what would be saved: the words under a course that follows the site change nothing. */
const same = (a: CertificateDraft, b: CertificateDraft) =>
  a.mode === b.mode && (a.mode !== "OWN" || JSON.stringify(a.choice) === JSON.stringify(b.choice));

/**
 * The certificates of the trainer's courses as their screen holds them (docs/lms/v1 V1-11). Each scope
 * keeps its own draft, so looking at another course loses nothing, and one save keeps them all.
 */
export function useCertificateSettings({ enabled }: { enabled: boolean }) {
  const [settings, setSettings] = useState<CertificateSettings | null>(null);
  const [drafts, setDrafts] = useState<Record<CertificateScope, CertificateDraft>>({});
  const [scope, setScope] = useState<CertificateScope>("site");
  const [failed, setFailed] = useState(false);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setFailed(false);
    try {
      setSettings(await getCertificateSettings());
    } catch {
      setFailed(true);
    }
  }, []);
  useEffect(() => {
    if (enabled) void load();
  }, [enabled, load]);

  const draft = useMemo(
    () => (settings === null ? null : (drafts[scope] ?? savedDraft(settings, scope))),
    [drafts, scope, settings],
  );
  const changed = useMemo(
    () => (settings === null ? [] : Object.keys(drafts).filter((key) => !same(drafts[key]!, savedDraft(settings, key)))),
    [drafts, settings],
  );

  const change = (patch: Partial<CertificateDraft>) =>
    setDrafts((all) => (draft === null ? all : { ...all, [scope]: { ...(all[scope] ?? draft), ...patch } }));
  /** Several fields of one draft may change within a moment: each builds on the last. */
  const setChoice = (patch: Partial<CertificateChoice>) =>
    setDrafts((all) => {
      if (draft === null) return all;
      const now = all[scope] ?? draft;
      return { ...all, [scope]: { ...now, choice: { ...now.choice, ...patch } } };
    });

  /** Saves every scope that changed. Resolves to false at the first that would not go through. */
  async function save(): Promise<boolean> {
    if (saving) return false;
    setSaving(true);
    try {
      for (const key of changed) {
        const { mode, choice } = drafts[key]!;
        const answer = key === "site" ? await saveCertificateSettings(choice) : await saveCourseCertificate(key, mode, choice);
        setSettings(answer);
        // Typed while it was on its way: it stays, still unsaved.
        setDrafts((all) => {
          if (all[key]?.choice !== choice || all[key]?.mode !== mode) return all;
          const rest = { ...all };
          delete rest[key];
          return rest;
        });
      }
      return true;
    } catch {
      return false;
    } finally {
      setSaving(false);
    }
  }

  return {
    settings,
    failed,
    reload: () => void load(),
    scope,
    setScope,
    course: settings?.courses.find((c) => c.id === scope) ?? null,
    draft,
    setMode: (mode: CertificateMode) => change({ mode }),
    setChoice,
    setText: (field: CertificateTextField, lang: CertLang, words: string) => {
      if (draft === null) return;
      setDrafts((all) => {
        const now = all[scope] ?? draft;
        const text = { ...now.choice.text, [field]: { ...now.choice.text[field], [lang]: words } };
        return { ...all, [scope]: { ...now, choice: { ...now.choice, text } } };
      });
    },
    dirty: changed.length > 0,
    saving,
    save,
    discard: () => setDrafts({}),
  };
}
