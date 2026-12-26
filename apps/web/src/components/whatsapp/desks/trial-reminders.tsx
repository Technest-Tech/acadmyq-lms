"use client";

import { Check, GraduationCap, Loader2, Users } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { AlertBanner } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { Switch } from "@/components/ui/switch";
import { useToast } from "@/components/ui/toast";
import { academyTimeZone } from "@/lib/academy-clock";
import {
  getComingTrials,
  getSenderGroups,
  setTrialGroup,
  updateDesk,
  type ComingTrial,
  type DeskState,
  type DesksHome,
  type TrialReminders as Trial,
  type WhatsAppGroupChoice,
} from "@/lib/whatsapp-desks-api";
import { inputClass, useDeskError } from "./shared";

const SHOWN = 8;

/**
 * The sales desk's reminders of a trial lesson: to the family and the teacher privately, or —
 * for a trial that was given a WhatsApp group of its own — one message in that group. Below the
 * choices, the coming trials and each one's group.
 *
 * The caller keys it by the saved choices, so a save starts it afresh.
 */
export function TrialRemindersBlock({ desk, home, onChanged }: { desk: DeskState; home: DesksHome; onChanged: () => Promise<void> | void }) {
  const t = useTranslations("whatsappDesks");
  const locale = useLocale();
  const toast = useToast();
  const errorText = useDeskError();

  const saved = desk.trial as Trial;
  const [draft, setDraft] = useState<Trial>(saved);
  const [trials, setTrials] = useState<ComingTrial[] | null>(null);
  const [all, setAll] = useState(false);
  const [picking, setPicking] = useState<ComingTrial | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);

  const on = saved.enabled;
  useEffect(() => {
    if (!on) return;
    let live = true;
    void getComingTrials()
      .then((r) => {
        if (live) setTrials(r.trials);
      })
      .catch(() => {
        if (live) setTrials([]);
      });
    return () => {
      live = false;
    };
  }, [on, reload]);

  const dirty = JSON.stringify(draft) !== JSON.stringify(saved);
  const nobody = draft.enabled && !draft.parent && !draft.teacher;
  const never = draft.enabled && draft.lead_minutes === 0 && !draft.at_start;
  const set = (patch: Partial<Trial>) => setDraft({ ...draft, ...patch });
  const when = new Intl.DateTimeFormat(locale, { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: academyTimeZone() });

  async function save() {
    setBusy(true);
    setError("");
    try {
      await updateDesk(desk.desk, { send_line_id: desk.send_line_id, trial: draft });
      toast.success(t("trial.saved"));
      await onChanged();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="space-y-3 rounded-xl border p-3" aria-label={t("trial.title")} data-testid="desk-trial">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h4 className="flex items-center gap-2 text-sm font-semibold">
            <GraduationCap className="size-4" aria-hidden />
            {t("trial.title")}
          </h4>
          <p className="text-muted-foreground mt-0.5 text-xs">{t("trial.hint")}</p>
        </div>
        <Switch checked={draft.enabled} onChange={(e) => set({ enabled: e.target.checked })} aria-label={t("trial.title")} data-testid="desk-trial-enabled" />
      </div>

      {draft.enabled && (
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block space-y-1.5">
            <span className="text-xs font-medium">{t("trial.lead")}</span>
            <select
              className={inputClass}
              value={draft.lead_minutes}
              onChange={(e) => set({ lead_minutes: Number(e.target.value) })}
              data-testid="desk-trial-lead"
            >
              {home.lead_choices.map((m) => (
                <option key={m} value={m}>
                  {m === 0 ? t("trial.noLead") : t("trial.leadMinutes", { n: m })}
                </option>
              ))}
            </select>
          </label>
          <div className="space-y-1.5 text-sm">
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={draft.at_start} onChange={(e) => set({ at_start: e.target.checked })} />
              {t("trial.atStart")}
            </label>
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={draft.parent} onChange={(e) => set({ parent: e.target.checked })} data-testid="desk-trial-parent" />
              {t("trial.parent")}
            </label>
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={draft.teacher} onChange={(e) => set({ teacher: e.target.checked })} />
              {t("trial.teacher")}
            </label>
          </div>
          {(nobody || never) && <p className="text-xs text-amber-700 sm:col-span-2 dark:text-amber-400">{t(never ? "trial.never" : "trial.nobody")}</p>}
        </div>
      )}

      {error && <AlertBanner variant="error" message={error} onDismiss={() => setError("")} />}
      {dirty && (
        <div className="flex justify-end">
          <Button disabled={busy} onClick={() => void save()} data-testid="desk-trial-save">
            {busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Check className="size-4" aria-hidden />}
            {t("save")}
          </Button>
        </div>
      )}

      {on && trials !== null && (
        <div className="space-y-2 border-t pt-3">
          <p className="text-sm font-medium">{t("trial.coming", { n: trials.length })}</p>
          {trials.length === 0 ? (
            <p className="text-muted-foreground text-xs">{t("trial.noneComing")}</p>
          ) : (
            <ul className="divide-y rounded-xl border" data-testid="desk-trial-list">
              {(all ? trials : trials.slice(0, SHOWN)).map((trial) => (
                <li key={trial.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                  <div className="min-w-0">
                    <p className="text-sm font-medium">
                      {trial.student ?? t("trial.unnamed")}
                      {trial.teacher && <span className="text-muted-foreground font-normal"> · {trial.teacher}</span>}
                    </p>
                    <p className="text-muted-foreground text-xs">
                      {when.format(new Date(trial.starts_at))} · {trial.group_name ? t("trial.inGroup", { name: trial.group_name }) : t("trial.private")}
                    </p>
                  </div>
                  <Button size="sm" variant="outline" onClick={() => setPicking(trial)} data-testid={`desk-trial-group-${trial.id}`}>
                    <Users className="size-3.5" aria-hidden />
                    {t(trial.group_jid ? "trial.changeGroup" : "trial.pickGroup")}
                  </Button>
                </li>
              ))}
            </ul>
          )}
          {!all && trials.length > SHOWN && (
            <Button size="sm" variant="ghost" onClick={() => setAll(true)}>
              {t("trial.showAll", { n: trials.length })}
            </Button>
          )}
        </div>
      )}

      {picking && (
        <TrialGroupDialog
          trial={picking}
          sender={desk.send_line_id}
          onClose={() => setPicking(null)}
          onSaved={() => {
            setPicking(null);
            setReload((n) => n + 1);
            toast.success(t("trial.groupSaved"));
          }}
        />
      )}
    </section>
  );
}

/** Which WhatsApp group a trial's reminders are posted in: one the sales desk's number is in. */
export function TrialGroupDialog({
  trial,
  sender,
  onClose,
  onSaved,
}: {
  trial: ComingTrial;
  sender: string | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const t = useTranslations("whatsappDesks");
  const errorText = useDeskError();
  const [groups, setGroups] = useState<WhatsAppGroupChoice[] | null>(null);
  const [jid, setJid] = useState(trial.group_jid ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let on = true;
    void getSenderGroups(sender)
      .then((r) => {
        if (on) setGroups(r.groups);
      })
      .catch((err) => {
        if (!on) return;
        setGroups([]);
        setError(errorText(err));
      });
    return () => {
      on = false;
    };
  }, [sender, errorText]);

  async function save() {
    setBusy(true);
    setError("");
    try {
      await setTrialGroup(trial.id, jid || null);
      onSaved();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={t("trial.groupTitle", { name: trial.student ?? t("trial.unnamed") })}
      description={t("trial.groupIntro")}
      footer={
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="outline" disabled={busy} onClick={onClose}>
            {t("cancel")}
          </Button>
          <Button disabled={busy || groups === null} onClick={() => void save()} data-testid="desk-trial-group-save">
            {busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Check className="size-4" aria-hidden />}
            {t("save")}
          </Button>
        </div>
      }
    >
      <div className="space-y-3">
        {error && <AlertBanner variant="error" message={error} onDismiss={() => setError("")} />}
        {groups === null ? (
          <p className="flex items-center gap-2 text-sm">
            <Loader2 className="text-primary size-4 animate-spin" aria-hidden />
            {t("target.groupsLoading")}
          </p>
        ) : (
          <select className={inputClass} value={jid} onChange={(e) => setJid(e.target.value)} aria-label={t("target.group")} data-testid="desk-trial-group-select">
            <option value="">{t("trial.noGroup")}</option>
            {/* A group linked earlier that the number has since left still shows, so it can be seen and cleared. */}
            {trial.group_jid && !groups.some((g) => g.id === trial.group_jid) && <option value={trial.group_jid}>{trial.group_name ?? trial.group_jid}</option>}
            {groups.map((g) => (
              <option key={g.id} value={g.id} disabled={!g.can_send}>
                {g.subject || g.id}
                {g.can_send ? ` (${g.size})` : ` — ${t("target.groupAdminsOnly")}`}
              </option>
            ))}
          </select>
        )}
        <p className="text-muted-foreground text-xs">{t("target.groupHint")}</p>
      </div>
    </Modal>
  );
}
