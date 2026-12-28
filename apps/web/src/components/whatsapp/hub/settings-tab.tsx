"use client";

import { Loader2, Plus } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { useDeskError, useSince } from "@/components/whatsapp/desks/shared";
import { internationalPhone } from "@/components/whatsapp/desks/target-dialog";
import { ApiError, logoutAcademyWhatsApp } from "@/lib/api";
import { DAILY_PARTS, saveDailyReport, saveReadingSettings, type DailyPart, type DailyReport, type DeskNumber } from "@/lib/whatsapp-desks-api";
import { cn } from "@/lib/utils";
import css from "./hub.module.css";
import { Field, ownLinked, Sw, Tag, Ticks, type HubData } from "./pieces";

const OTHER = "other";

/** The numbers and what holds for the whole academy: the one daily report, working hours, Claude's month. */
export function SettingsTab({ data, onEditNumber }: { data: HubData; onEditNumber: (n: DeskNumber) => void }) {
  const t = useTranslations("whatsappHub");
  const d = useTranslations("whatsappDesks");
  const since = useSince();
  const errorText = useDeskError();
  const { home, hub, load } = data;
  const [unlinking, setUnlinking] = useState(false);
  const [busy, setBusy] = useState(false);

  const linked = ownLinked(home);
  const sectionName = (code: string | null) => home.desks.find((x) => x.desk === "SALES")?.agent?.sections?.find((x) => x.code === code)?.name ?? null;
  const ownSends = home.desks.filter((x) => x.send_line_id === null).map((x) => d(`desk.${x.desk}.title`));
  const down = (n: DeskNumber) => n.status === "DISCONNECTED" || n.status === "LOGGED_OUT";

  const unlink = () => {
    setBusy(true);
    void logoutAcademyWhatsApp()
      .then(async () => {
        setUnlinking(false);
        await data.refresh();
        data.say(t("numbers.unlinked"));
      })
      .catch((err: unknown) => data.say(err instanceof ApiError ? err.message : errorText(err)))
      .finally(() => setBusy(false));
  };

  const spent = hub.claude.spent_cents / 100;
  const cap = hub.claude.cap_cents / 100;
  const dollars = (n: number) => `$${Number.isInteger(n) ? n : n.toFixed(2)}`;

  return (
    <div data-testid="hub-settings">
      <section className={cn(css.card, css.gap)} aria-label={t("numbers.title")}>
        <div className={css.head}>
          <h2>{t("numbers.title")}</h2>
          <button type="button" className={cn(css.btn, css.main)} onClick={() => data.addNumber("SEND")} data-testid="hub-add-number">
            <Plus className={css.ico} aria-hidden />
            {d("numbers.add")}
          </button>
        </div>
        <table className={cn(css.table, css.stack)} data-testid="hub-numbers">
          <thead>
            <tr>
              <th>{t("numbers.number")}</th>
              <th>{t("numbers.does")}</th>
              <th>{d("numbers.desk")}</th>
              <th>{t("numbers.state")}</th>
              <th />
            </tr>
          </thead>
          <tbody>
            <tr data-testid="hub-number-own">
              <td data-l={t("numbers.number")}>
                <b>{d("numbers.own")}</b>
                {load?.own.phone && (
                  <small>
                    <bdi dir="ltr">{load.own.phone.startsWith("+") ? load.own.phone : `+${load.own.phone}`}</bdi>
                  </small>
                )}
              </td>
              <td data-l={t("numbers.does")}>{t("numbers.sends")}</td>
              <td data-l={d("numbers.desk")}>{ownSends.length === home.desks.length ? t("numbers.allDesks") : ownSends.length > 0 ? ownSends.join("، ") : t("numbers.fallbackOnly")}</td>
              <td data-l={t("numbers.state")}>
                <Tag tone={linked ? "ok" : "bad"}>{linked ? d("status.CONNECTED") : t("numbers.notLinked")}</Tag>
              </td>
              <td>
                <div className={css.cellActs}>
                  {linked ? (
                    <button type="button" className={cn(css.btn, css.plain, css.danger)} onClick={() => setUnlinking(true)} data-testid="hub-unlink-own">
                      {t("numbers.unlink")}
                    </button>
                  ) : (
                    <button type="button" className={css.btn} onClick={() => data.link({ own: true, name: d("numbers.own") })} data-testid="hub-link-own">
                      {home.own.linked ? d("numbers.reconnect") : d("numbers.connect")}
                    </button>
                  )}
                </div>
              </td>
            </tr>
            {home.numbers.map((n) => (
              <tr key={n.id} data-testid={`hub-number-${n.id}`}>
                <td data-l={t("numbers.number")}>
                  <b>{n.name}</b>
                  {n.phone && (
                    <small>
                      <bdi dir="ltr">{n.phone}</bdi>
                    </small>
                  )}
                </td>
                <td data-l={t("numbers.does")}>{t(n.kind === "SEND" ? "numbers.sends" : "numbers.readOnly")}</td>
                <td data-l={d("numbers.desk")}>
                  {n.kind === "READ" ? (
                    <>
                      {[d(`desk.${n.desk}.title`), sectionName(n.department)].filter(Boolean).join(" · ")}
                      {n.user_name && <small>{n.user_name}</small>}
                    </>
                  ) : n.desks.length > 0 ? (
                    n.desks.map((x) => d(`desk.${x}.title`)).join("، ")
                  ) : (
                    t("numbers.noDesk")
                  )}
                </td>
                <td data-l={t("numbers.state")}>
                  <Tag tone={n.status === "CONNECTED" ? "ok" : down(n) ? "bad" : undefined}>
                    {down(n) && n.down_since ? t("numbers.downSince", { time: since(n.down_since) }) : d(`status.${n.status}`)}
                  </Tag>
                </td>
                <td>
                  <div className={css.cellActs}>
                    {n.status !== "CONNECTED" && (
                      <button type="button" className={css.btn} onClick={() => data.link({ own: false, kind: n.kind, id: n.id, name: n.name })} data-testid={`hub-link-${n.id}`}>
                        {n.status === "NEW" ? d("numbers.connect") : d("numbers.reconnect")}
                      </button>
                    )}
                    <button type="button" className={cn(css.btn, css.plain)} onClick={() => onEditNumber(n)} data-testid={`hub-edit-number-${n.id}`}>
                      {d("edit")}
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <DailyCard key={JSON.stringify(hub.daily)} data={data} />
      <HoursCard key={`${home.reading.from}-${home.reading.to}-${home.reading.all_day}`} data={data} />

      <section className={css.card} aria-label={t("claude.title")}>
        <div className={css.head}>
          <h2>{t("claude.title")}</h2>
          <p className={css.n} data-testid="hub-claude-spent">
            {!hub.claude.ready ? t("claude.notReady") : hub.claude.spent_cents === 0 ? t("claude.notStarted", { cap: dollars(cap) }) : t("claude.spent", { spent: dollars(spent), cap: dollars(cap) })}
          </p>
        </div>
        <div className={css.speed}>
          <div>
            <div className={css.bar}>
              <i className={hub.claude.state === "capped" ? css.slow : undefined} style={{ width: `${cap > 0 ? Math.min(100, Math.round((spent / cap) * 100)) : 0}%` }} />
            </div>
            <p className={css.hint}>{t("claude.hint")}</p>
          </div>
        </div>
      </section>

      <Modal
        open={unlinking}
        onClose={() => setUnlinking(false)}
        title={t("numbers.unlinkTitle")}
        description={t("numbers.unlinkBody")}
        size="sm"
        closeLabel={d("cancel")}
        footer={
          <>
            <Button variant="outline" disabled={busy} onClick={() => setUnlinking(false)}>
              {d("cancel")}
            </Button>
            <Button variant="destructive" disabled={busy} onClick={unlink} data-testid="hub-unlink-confirm">
              {busy && <Loader2 className="size-4 animate-spin" aria-hidden />}
              {t("numbers.unlink")}
            </Button>
          </>
        }
      >
        <p className="text-muted-foreground text-sm">{t("numbers.unlinkWarn")}</p>
      </Modal>
    </div>
  );
}

/** The one daily report: when, to whom, and what is in it. Saved, it replaces the desks' separate day reports. */
function DailyCard({ data }: { data: HubData }) {
  const t = useTranslations("whatsappHub");
  const d = useTranslations("whatsappDesks");
  const errorText = useDeskError();
  const saved = data.hub.daily;
  const [draft, setDraft] = useState<DailyReport>(saved);
  const [typed, setTyped] = useState(saved.target_id === null && saved.phone !== null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const places = data.home.desks.map((desk) => ({ desk: desk.desk, targets: desk.targets.filter((x) => x.is_active) })).filter((g) => g.targets.length > 0);
  const recipient = typed ? OTHER : (draft.target_id ?? "");
  const noRecipient = typed ? (draft.phone ?? "").trim() === "" : draft.target_id === null;
  const dirty = JSON.stringify(draft) !== JSON.stringify(saved);

  const put = (next: DailyReport, said: string) => {
    setBusy(true);
    setError("");
    void saveDailyReport({ ...next, target_id: typed ? null : next.target_id, phone: typed && next.phone ? internationalPhone(next.phone) : null })
      .then(async () => {
        await data.refresh();
        data.say(said);
      })
      .catch((err: unknown) => {
        const badPhone = err instanceof ApiError && (err.body as { errors?: { phone?: unknown } } | undefined)?.errors?.phone !== undefined;
        setError(badPhone ? d("errors.PHONE_REQUIRED") : errorText(err));
      })
      .finally(() => setBusy(false));
  };

  return (
    <section className={cn(css.card, css.jobs, css.gap)} aria-label={t("daily.title")} data-testid="hub-daily">
      <div className={css.job}>
        <Sw
          on={saved.enabled}
          label={t("daily.title")}
          disabled={busy || (!saved.enabled && (noRecipient || draft.parts.length === 0))}
          onChange={(on) => put({ ...draft, enabled: on }, t(on ? "job.switchedOn" : "job.switchedOff", { name: t("daily.title") }))}
          testId="hub-daily-switch"
        />
        <div>
          <h3 style={{ fontSize: 17, fontWeight: 800 }}>{t("daily.title")}</h3>
          <p>{t("daily.sub")}</p>
        </div>
        <span />
      </div>
      <div className={css.form}>
        <Field label={t("daily.time")}>{(id) => <input id={id} type="time" dir="ltr" className={css.inp} value={draft.time} onChange={(e) => setDraft({ ...draft, time: e.target.value })} data-testid="hub-daily-time" />}</Field>
        <Field label={t("daily.to")}>
          {(id) => (
            <select
              id={id}
              className={css.inp}
              value={recipient}
              onChange={(e) => {
                setTyped(e.target.value === OTHER);
                setDraft({ ...draft, target_id: e.target.value === OTHER || e.target.value === "" ? null : e.target.value });
              }}
              data-testid="hub-daily-to"
            >
              <option value="">{t("daily.choose")}</option>
              {places.map((g) => (
                <optgroup key={g.desk} label={d(`desk.${g.desk}.title`)}>
                  {g.targets.map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.label ?? x.name}
                    </option>
                  ))}
                </optgroup>
              ))}
              <option value={OTHER}>{t("daily.otherNumber")}</option>
            </select>
          )}
        </Field>
        {typed && (
          <Field label={d("target.phone")}>
            {(id) => <input id={id} dir="ltr" inputMode="tel" className={css.inp} value={draft.phone ?? ""} placeholder="+201001234567" onChange={(e) => setDraft({ ...draft, phone: e.target.value })} data-testid="hub-daily-phone" />}
          </Field>
        )}
        <Ticks<DailyPart> label={t("daily.has")} options={DAILY_PARTS.map((p) => ({ value: p, label: t(`daily.part.${p}`) }))} value={draft.parts} onChange={(parts) => setDraft({ ...draft, parts: DAILY_PARTS.filter((p) => parts.includes(p)) })} />
        {error && (
          <p className={css.err} role="alert">
            {error}
          </p>
        )}
        <div className={css.formEnd}>
          <span className={css.hint}>{t("daily.hint")}</span>
          <button type="button" className={cn(css.btn, css.main)} disabled={busy || !dirty || (draft.enabled && (noRecipient || draft.parts.length === 0))} onClick={() => put(draft, t("daily.saved"))} data-testid="hub-daily-save">
            {busy && <Loader2 className="size-4 animate-spin" aria-hidden />}
            {d("save")}
          </button>
        </div>
      </div>
    </section>
  );
}

/**
 * Working hours, one set for the three desks: outside them no "late reply" alert goes out and no
 * assistant looks. Round the clock, both work at any hour and the two times are the daytime that
 * routine reminders keep to.
 */
function HoursCard({ data }: { data: HubData }) {
  const t = useTranslations("whatsappHub");
  const d = useTranslations("whatsappDesks");
  const errorText = useDeskError();
  const saved = data.home.reading;
  const [from, setFrom] = useState(saved.from);
  const [to, setTo] = useState(saved.to);
  const [allDay, setAllDay] = useState(saved.all_day ?? false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const save = () => {
    setBusy(true);
    setError("");
    void saveReadingSettings({ ...saved, from, to, all_day: allDay })
      .then(async () => {
        await data.refresh();
        data.say(d("reading.saved"));
      })
      .catch((err: unknown) => setError(errorText(err)))
      .finally(() => setBusy(false));
  };

  return (
    <section className={cn(css.card, css.jobs, css.gap)} aria-label={t("hours.title")} data-testid="hub-hours">
      <div className={css.head}>
        <h2>{t("hours.title")}</h2>
        <p>{t(allDay ? "hours.allDaySub" : "hours.sub")}</p>
      </div>
      <div className={css.form}>
        <div className={cn(css.ticks, css.wide)}>
          <label>
            <input type="checkbox" className={css.box} checked={allDay} onChange={(e) => setAllDay(e.target.checked)} data-testid="hub-hours-all-day" />
            {t("hours.allDay")}
          </label>
        </div>
        <Field label={t(allDay ? "hours.dayFrom" : "hours.from")}>{(id) => <input id={id} type="time" dir="ltr" className={css.inp} value={from} onChange={(e) => setFrom(e.target.value)} data-testid="hub-hours-from" />}</Field>
        <Field label={t(allDay ? "hours.dayTo" : "hours.to")}>{(id) => <input id={id} type="time" dir="ltr" className={css.inp} value={to} onChange={(e) => setTo(e.target.value)} />}</Field>
        {error && (
          <p className={css.err} role="alert">
            {error}
          </p>
        )}
        <div className={css.formEnd}>
          <button type="button" className={cn(css.btn, css.main)} disabled={busy || (from === saved.from && to === saved.to && allDay === (saved.all_day ?? false)) || from === "" || to === ""} onClick={save} data-testid="hub-hours-save">
            {busy && <Loader2 className="size-4 animate-spin" aria-hidden />}
            {d("save")}
          </button>
        </div>
      </div>
    </section>
  );
}
