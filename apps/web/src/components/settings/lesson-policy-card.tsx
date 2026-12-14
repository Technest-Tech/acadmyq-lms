"use client";

import { Scale } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { TeacherShareChoice, YesNo } from "@/components/attendance/cancellation-billing-modal";
import { useAuth } from "@/components/auth-provider";
import { SectionCard } from "@/components/settings/section-card";
import { AlertBanner } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { ApiError, type LessonPolicyOutcome, type LessonPolicyRule, type LessonPolicyRules } from "@/lib/api";
import { LESSON_POLICY_OUTCOMES, getLessonPolicy, saveLessonPolicy, type LessonPolicyState } from "@/lib/lesson-policy";

const same = (a: LessonPolicyState, b: LessonPolicyState) =>
  a.enabled === b.enabled &&
  LESSON_POLICY_OUTCOMES.every((o) => a.rules[o].student === b.rules[o].student && a.rules[o].teacher === b.rules[o].teacher);

/**
 * Settings → سياسة الحصص: the academy writes down, once, what an absence or a cancellation costs
 * the student and pays the teacher, instead of answering it lesson by lesson. Off until the owner
 * switches it on (settings.manage) — then lessons are recorded exactly as before. Saving is
 * explicit: from that moment the answers decide money on every lesson recorded.
 */
export function LessonPolicyCard() {
  const t = useTranslations("settings.lessonPolicy");
  const ts = useTranslations("scheduling");
  const { refresh } = useAuth();
  const [saved, setSaved] = useState<LessonPolicyState | null>(null);
  const [draft, setDraft] = useState<LessonPolicyState | null>(null);
  const [saving, setSaving] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    getLessonPolicy()
      .then((s) => {
        if (cancelled) return;
        setSaved(s);
        setDraft(s);
      })
      .catch((err) => !cancelled && setError(err instanceof ApiError ? err.message : String(err)));
    return () => {
      cancelled = true;
    };
  }, []);

  const setRule = (outcome: LessonPolicyOutcome, patch: Partial<LessonPolicyRule>) =>
    setDraft((d) => (d === null ? d : { ...d, rules: { ...d.rules, [outcome]: { ...d.rules[outcome], ...patch } } as LessonPolicyRules }));

  const dirty = saved !== null && draft !== null && !same(saved, draft);

  async function save() {
    if (draft === null || saving) return;
    setSaving(true);
    setError(null);
    try {
      const next = await saveLessonPolicy(draft);
      setSaved(next);
      setDraft(next);
      setDone(true);
      setTimeout(() => setDone(false), 2000);
      // The lesson popups read the policy off the session: bring it up to date now.
      await refresh();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <SectionCard
      icon={Scale}
      title={t("title")}
      description={t("subtitle")}
      iconClassName="bg-gradient-to-br from-amber-500 to-orange-600"
      testId="lesson-policy-card"
    >
      {error && (
        <div className="mb-4">
          <AlertBanner variant="error" message={error} onDismiss={() => setError(null)} />
        </div>
      )}

      {draft === null ? (
        <div className="flex items-center justify-center py-8">
          <div className="border-primary size-6 animate-spin rounded-full border-2 border-t-transparent" />
        </div>
      ) : (
        <div className="space-y-4">
          <label className="flex items-start gap-3 text-sm">
            <Switch
              checked={draft.enabled}
              onChange={(e) => setDraft({ ...draft, enabled: e.target.checked })}
              data-testid="lesson-policy-enabled"
            />
            <span className="min-w-0">
              <span className="block font-semibold">{t("enable")}</span>
              <span className="text-muted-foreground mt-0.5 block text-xs leading-relaxed">
                {draft.enabled ? t("enabledHint") : t("disabledHint")}
              </span>
            </span>
          </label>

          {draft.enabled && (
            <>
              <ul className="divide-y rounded-xl border">
                {LESSON_POLICY_OUTCOMES.map((outcome) => {
                  const rule = draft.rules[outcome];
                  return (
                    <li key={outcome} className="space-y-3 p-3.5 sm:p-4" data-testid={`lesson-policy-${outcome}`}>
                      <div>
                        <p className="text-sm font-semibold">{ts(`status.${outcome}`)}</p>
                        <p className="text-muted-foreground mt-0.5 text-xs">{t(`outcomes.${outcome}`)}</p>
                      </div>
                      <div className="grid gap-3 sm:grid-cols-2">
                        <div className="flex items-center justify-between gap-3">
                          <span className="text-muted-foreground text-xs font-medium">{t("student")}</span>
                          <YesNo value={rule.student} onChange={(v) => setRule(outcome, { student: v })} disabled={saving} />
                        </div>
                        <div className="space-y-1.5">
                          <span className="text-muted-foreground block text-xs font-medium">{t("teacher")}</span>
                          <TeacherShareChoice value={rule.teacher} onChange={(v) => setRule(outcome, { teacher: v })} disabled={saving} />
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>

              <ul className="text-muted-foreground list-disc space-y-1 ps-5 text-xs leading-relaxed">
                <li>{t("notes.attended")}</li>
                <li>{t("notes.forward")}</li>
                <li>{t("notes.override")}</li>
                <li>{t("notes.teacher")}</li>
              </ul>
            </>
          )}

          <div className="flex items-center justify-end gap-3">
            {done && (
              <span className="text-xs font-medium text-emerald-600" data-testid="lesson-policy-saved">
                {t("saved")}
              </span>
            )}
            <Button type="button" size="sm" disabled={!dirty || saving} onClick={() => void save()} data-testid="lesson-policy-save">
              {t("save")}
            </Button>
          </div>
        </div>
      )}
    </SectionCard>
  );
}
