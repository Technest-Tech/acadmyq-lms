"use client";

import { Check, Loader2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { AlertBanner } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { ApiError } from "@/lib/api";
import {
  createDeskTarget,
  getSenderGroups,
  updateDeskTarget,
  type DeskNotice,
  type DeskState,
  type DeskTarget,
  type DesksHome,
  type TargetSettings,
  type WhatsAppGroupChoice,
} from "@/lib/whatsapp-desks-api";
import { inputClass, useDeskError } from "./shared";

/** The alerts that wait for a while before they speak, and the setting that says how long. */
const TIMED: { setting: keyof TargetSettings; events: string[] }[] = [
  { setting: "not_marked_after_minutes", events: ["SESSION_NOT_MARKED", "GROUP_LESSON_NOT_MARKED", "TRIAL_NOT_MARKED"] },
  { setting: "report_overdue_hours", events: ["REPORT_OVERDUE"] },
  { setting: "payment_reminder_days", events: ["PAYMENT_OVERDUE"] },
];

/** "0020 100 123 4567" or "20100-1234567" as the API wants it: +201001234567. */
export function internationalPhone(raw: string): string {
  const digits = raw.replace(/[^\d+]/g, "").replace(/^00/, "+");
  return digits.startsWith("+") ? digits : `+${digits}`;
}

/**
 * One place a desk's reminders go — a WhatsApp group its number is in, or a person written to
 * privately — and what it hears: which of the desk's staff alerts, and which of its own notices.
 * `target` is the one being edited; without it a new one of `type` is added.
 */
export function TargetDialog({
  desk,
  home,
  type,
  target,
  onClose,
  onSaved,
}: {
  desk: DeskState;
  home: DesksHome;
  type: "group" | "person";
  target: DeskTarget | null;
  onClose: () => void;
  onSaved: () => Promise<void> | void;
}) {
  const t = useTranslations("whatsappDesks");
  const errorText = useDeskError();

  const [groups, setGroups] = useState<WhatsAppGroupChoice[] | null>(null);
  const [jid, setJid] = useState("");
  const [userId, setUserId] = useState("");
  const [phone, setPhone] = useState("");
  const [name, setName] = useState("");
  const [label, setLabel] = useState(target?.label ?? "");
  const [events, setEvents] = useState<string[]>(target?.events ?? []);
  const [notices, setNotices] = useState<DeskNotice[]>(target?.notices ?? []);
  const [settings, setSettings] = useState<TargetSettings>(
    target?.settings ?? { not_marked_after_minutes: 15, report_overdue_hours: 2, payment_reminder_days: 2 },
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const adding = target === null;
  const sender = desk.send_line_id;
  useEffect(() => {
    if (!adding || type !== "group") return;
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
  }, [adding, type, sender, errorText]);

  const taken = new Set(home.desks.flatMap((d) => d.targets.map((x) => x.jid)));
  const staff = home.staff.find((s) => s.id === userId) ?? null;
  const toggle = <T extends string>(list: T[], value: T): T[] => (list.includes(value) ? list.filter((x) => x !== value) : [...list, value]);
  const ready = !adding || (type === "group" ? jid !== "" : phone.trim() !== "" && (userId !== "" || name.trim() !== ""));

  async function save() {
    setBusy(true);
    setError("");
    try {
      const body = { label: label.trim() || null, events, notices, settings };
      if (target) {
        await updateDeskTarget(target.id, body);
      } else if (type === "group") {
        await createDeskTarget(desk.desk, { ...body, type: "group", jid });
      } else {
        await createDeskTarget(desk.desk, {
          ...body,
          type: "person",
          user_id: userId || null,
          phone: internationalPhone(phone),
          name: name.trim() || null,
        });
      }
      await onSaved();
      onClose();
    } catch (err) {
      const badPhone = err instanceof ApiError && (err.body as { errors?: { phone?: unknown } } | undefined)?.errors?.phone !== undefined;
      setError(badPhone ? t("errors.PHONE_REQUIRED") : errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title={target ? t("target.editTitle", { name: target.name }) : t(`target.addTitle.${type}`, { desk: t(`desk.${desk.desk}.title`) })}
      description={t(`target.intro.${type}`)}
      footer={
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="outline" disabled={busy} onClick={onClose}>
            {t("cancel")}
          </Button>
          <Button disabled={busy || !ready} onClick={() => void save()} data-testid="desk-target-save">
            {busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Check className="size-4" aria-hidden />}
            {t("save")}
          </Button>
        </div>
      }
    >
      <div className="space-y-4" data-testid="desk-target-dialog">
        {error && <AlertBanner variant="error" message={error} onDismiss={() => setError("")} />}

        {adding && type === "group" && (
          <label className="block space-y-1.5">
            <span className="text-sm font-medium">{t("target.group")}</span>
            {groups === null ? (
              <span className="flex items-center gap-2 text-sm">
                <Loader2 className="text-primary size-4 animate-spin" aria-hidden />
                {t("target.groupsLoading")}
              </span>
            ) : (
              <select className={inputClass} value={jid} onChange={(e) => setJid(e.target.value)} data-testid="desk-target-group">
                <option value="">{t("target.chooseGroup")}</option>
                {groups.map((g) => (
                  <option key={g.id} value={g.id} disabled={!g.can_send || taken.has(g.id)}>
                    {g.subject || g.id}
                    {taken.has(g.id) ? ` — ${t("target.groupTaken")}` : !g.can_send ? ` — ${t("target.groupAdminsOnly")}` : ` (${g.size})`}
                  </option>
                ))}
              </select>
            )}
            <span className="text-muted-foreground block text-xs">{t("target.groupHint")}</span>
          </label>
        )}

        {adding && type === "person" && (
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block space-y-1.5">
              <span className="text-sm font-medium">{t("target.staff")}</span>
              <select
                className={inputClass}
                value={userId}
                onChange={(e) => {
                  setUserId(e.target.value);
                  const picked = home.staff.find((s) => s.id === e.target.value);
                  if (picked?.phone) setPhone(picked.phone);
                }}
                data-testid="desk-target-staff"
              >
                <option value="">{t("target.notStaff")}</option>
                {home.staff.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="block space-y-1.5">
              <span className="text-sm font-medium">{t("target.phone")}</span>
              <input
                dir="ltr"
                inputMode="tel"
                className={inputClass}
                value={phone}
                placeholder="+201001234567"
                onChange={(e) => setPhone(e.target.value)}
                data-testid="desk-target-phone"
              />
            </label>
            {staff === null && (
              <label className="block space-y-1.5 sm:col-span-2">
                <span className="text-sm font-medium">{t("target.name")}</span>
                <input className={inputClass} value={name} maxLength={80} onChange={(e) => setName(e.target.value)} data-testid="desk-target-name" />
              </label>
            )}
            {staff !== null && <p className="text-muted-foreground text-xs sm:col-span-2">{t("target.staffHint")}</p>}
          </div>
        )}

        <label className="block space-y-1.5">
          <span className="text-sm font-medium">{t("target.label")}</span>
          <input
            className={inputClass}
            value={label}
            maxLength={60}
            placeholder={t("target.labelPlaceholder")}
            onChange={(e) => setLabel(e.target.value)}
          />
        </label>

        {desk.alerts.length > 0 && (
          <fieldset className="space-y-2">
            <legend className="text-sm font-semibold">{t("target.alerts")}</legend>
            {desk.alerts.map((e) => {
              const timed = TIMED.find((x) => x.events.includes(e));
              // One box per setting: under the first ticked alert that uses it.
              const showsTiming = timed !== undefined && events.includes(e) && timed.events.find((x) => events.includes(x)) === e;
              return (
                <div key={e} className="rounded-xl border p-2.5">
                  <label className="flex cursor-pointer items-start gap-2.5">
                    <input
                      type="checkbox"
                      className="mt-0.5"
                      checked={events.includes(e)}
                      onChange={() => setEvents(toggle(events, e))}
                      data-testid={`desk-target-event-${e}`}
                    />
                    <span>
                      <span className="block text-sm font-medium">{t(`events.${e}.label`)}</span>
                      <span className="text-muted-foreground block text-xs">{t(`events.${e}.desc`)}</span>
                    </span>
                  </label>
                  {showsTiming && timed && (
                    <label className="mt-2 flex items-center gap-2 ps-6 text-xs">
                      {t(`timing.${timed.setting}`)}
                      <input
                        type="number"
                        inputMode="numeric"
                        dir="ltr"
                        min={home.timings[timed.setting][0]}
                        max={home.timings[timed.setting][1]}
                        className={`${inputClass} w-20 py-1`}
                        value={settings[timed.setting]}
                        onChange={(ev) => setSettings({ ...settings, [timed.setting]: Number(ev.target.value) })}
                        data-testid={`desk-target-timing-${timed.setting}`}
                      />
                    </label>
                  )}
                </div>
              );
            })}
          </fieldset>
        )}

        <fieldset className="space-y-2">
          <legend className="text-sm font-semibold">{t("target.notices")}</legend>
          {desk.notices.map((n) => (
            <label key={n} className="flex cursor-pointer items-start gap-2.5 rounded-xl border p-2.5">
              <input
                type="checkbox"
                className="mt-0.5"
                checked={notices.includes(n)}
                onChange={() => setNotices(toggle(notices, n))}
                data-testid={`desk-target-notice-${n}`}
              />
              <span>
                <span className="block text-sm font-medium">{t(`notices.${n}.label`)}</span>
                <span className="text-muted-foreground block text-xs">{t(`notices.${n}.desc`)}</span>
              </span>
            </label>
          ))}
          {(type === "person" || target?.type === "person") && <p className="text-muted-foreground text-xs">{t("target.personHint")}</p>}
        </fieldset>
      </div>
    </Modal>
  );
}
