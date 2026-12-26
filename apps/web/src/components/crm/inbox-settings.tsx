"use client";

import { BellRing, Check, Link2, Plus, QrCode, Smartphone, Sparkles, Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { useContext, useEffect, useRef, useState } from "react";
import { AuthContext } from "@/components/auth-provider";
import { ApiError, type SalesWorkspace } from "@/lib/api";
import {
  connectInboxLine,
  createInboxLine,
  deleteInboxLine,
  getInbox,
  getInboxLineStatus,
  saveInboxSettings,
  updateInboxLine,
  type InboxHome,
  type InboxLine,
  type InboxLineInput,
  type InboxSettings as Settings,
} from "@/lib/inbox-api";
import { DESKS_CAPABILITY } from "@/lib/whatsapp-desks-api";
import css from "./inbox.module.css";
import styles from "./forms.module.css";

type Draft = InboxLineInput & { id: string | null };
type Pairing = { lineId: string; qr: string | null; state: string };

/** How long the pairing screen keeps asking the gateway before it gives the QR up. */
const PAIRING_MS = 150_000;
const POLL_MS = 3000;

/**
 * The manager's set-up of the sales lines: which numbers are linked (a QR scanned from the rep's
 * phone, like WhatsApp Web), whose each is and which section it sells for, and the desk's choices
 * — how long a customer may wait before the staff group is told, the working hours, the day's
 * report, whether Claude reads the conversations.
 *
 * A line is only ever read. Alerts go to the section's own staff group (the team tab), from the
 * academy's number.
 *
 * The owner of an academy with the desks (`whatsapp.desks`) links numbers and sets the alerts,
 * hours and report on the WhatsApp page, so here they only say whose each sales number is and
 * which section it sells for, and what the conversations do to the leads.
 */
export function InboxSettings({ workspace, onSaved }: { workspace: SalesWorkspace; onSaved: (message: string) => void }) {
  const t = useTranslations("crm.inbox");
  const session = useContext(AuthContext)?.session ?? null;
  const onWhatsApp =
    (session?.capabilities?.includes(DESKS_CAPABILITY) ?? false) && (session?.role === "ACADEMY_OWNER" || session?.role === "SUPER_ADMIN");
  const [home, setHome] = useState<InboxHome | null>(null);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [adding, setAdding] = useState<Draft | null>(null);
  const [pairing, setPairing] = useState<Pairing | null>(null);
  const [removing, setRemoving] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);
  const started = useRef(0);

  useEffect(() => {
    let live = true;
    void getInbox()
      .then((r) => {
        if (!live) return;
        setHome(r);
        setSettings((s) => s ?? r.settings);
      })
      .catch(() => {
        if (live) setError(t("error"));
      });
    return () => {
      live = false;
    };
  }, [reload, t]);

  // While the QR is up: ask the gateway until the phone has scanned it.
  const pairingLine = pairing?.lineId;
  useEffect(() => {
    if (!pairingLine) return;
    const timer = setInterval(() => {
      if (Date.now() - started.current > PAIRING_MS) {
        setPairing(null);
        setError(t("pairTimeout"));
        return;
      }
      void getInboxLineStatus(pairingLine)
        .then((r) => {
          if (r.state === "connected") {
            setPairing(null);
            setReload((n) => n + 1);
            onSaved(t("paired"));
          } else {
            setPairing((p) => (p && p.lineId === pairingLine ? { ...p, qr: r.qr ?? p.qr, state: r.state } : p));
          }
        })
        .catch(() => {});
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [pairingLine, onSaved, t]);

  if (!home || !settings) {
    return error ? (
      <p role="alert" className="text-destructive text-sm">
        {error}
      </p>
    ) : (
      <p className="text-sm">{t("loading")}</p>
    );
  }

  const sections = workspace.departments ?? [];
  const team = Object.entries(workspace.team);
  const draftOf = (line: InboxLine): Draft =>
    drafts[line.id] ?? { id: line.id, name: line.name, department: line.department, user_id: line.user_id };
  const fail = (e: unknown) =>
    setError(
      e instanceof ApiError && e.status === 502
        ? t("gatewayDown")
        : e instanceof ApiError && e.message === "INBOX_LINES_FULL"
          ? t("full", { n: home.max_lines })
          : t("error"),
    );
  async function run(work: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await work();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  }
  const saveLine = (draft: Draft) =>
    run(async () => {
      const input = { name: draft.name.trim(), department: draft.department, user_id: draft.user_id };
      if (draft.id) await updateInboxLine(draft.id, input);
      else await createInboxLine(input);
      setAdding(null);
      setDrafts((all) => Object.fromEntries(Object.entries(all).filter(([id]) => id !== draft.id)));
      setReload((n) => n + 1);
      onSaved(t("lineSaved"));
    });
  const connect = (line: InboxLine) =>
    run(async () => {
      const r = await connectInboxLine(line.id);
      if (r.state === "connected") {
        setReload((n) => n + 1);
        onSaved(t("paired"));
        return;
      }
      started.current = Date.now();
      setPairing({ lineId: line.id, qr: r.qr, state: r.state });
    });
  const remove = (line: InboxLine) =>
    run(async () => {
      await deleteInboxLine(line.id);
      setRemoving("");
      if (pairing?.lineId === line.id) setPairing(null);
      setReload((n) => n + 1);
      onSaved(t("lineRemoved"));
    });
  const set = (patch: Partial<Settings>) => setSettings({ ...settings, ...patch });

  function fields(draft: Draft, change: (patch: Partial<Draft>) => void) {
    return (
      <>
        <label>
          {t("lineName")}
          <input
            value={draft.name}
            maxLength={60}
            placeholder={t("lineNamePlaceholder")}
            onChange={(e) => change({ name: e.target.value })}
          />
        </label>
        <div className={css.pair}>
          <label>
            {t("lineRep")}
            <select value={draft.user_id ?? ""} onChange={(e) => change({ user_id: e.target.value || null })}>
              <option value="">{t("noRep")}</option>
              {team.map(([id, name]) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
          </label>
          {sections.length > 0 && (
            <label>
              {t("lineSection")}
              <select value={draft.department ?? ""} onChange={(e) => change({ department: e.target.value || null })}>
                <option value="">{t("noSection")}</option>
                {sections.map((d) => (
                  <option key={d.code} value={d.code}>
                    {d.name}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
      </>
    );
  }

  return (
    <div className={styles.form} data-testid="crm-inbox-settings">
      <h3 className={styles.setupTitle}>
        <Smartphone size={18} />
        {t("linesTitle")}
      </h3>
      <p>{onWhatsApp ? t("sectionHint") : t("linesHint")}</p>
      {onWhatsApp && (
        <p className={styles.notice} data-testid="crm-inbox-on-whatsapp">
          {t("onWhatsapp")}{" "}
          <Link href="/whatsapp" className="font-semibold underline underline-offset-2">
            {t("openWhatsapp")}
          </Link>
        </p>
      )}

      {home.lines.map((line) => {
        const draft = draftOf(line);
        const dirty = drafts[line.id] !== undefined;
        const up = line.status === "CONNECTED";
        return (
          <fieldset key={line.id} className={styles.section} aria-label={line.name}>
            <div className={css.lineHead}>
              <strong>
                {line.name}
                {line.phone && (
                  <>
                    {" "}
                    · <bdi dir="ltr">{line.phone}</bdi>
                  </>
                )}
              </strong>
              <span className={css.state} data-state={line.status}>
                {t(`status.${line.status}`)}
              </span>
            </div>
            {fields(draft, (patch) => setDrafts({ ...drafts, [line.id]: { ...draft, ...patch } }))}
            {pairing?.lineId === line.id && (
              <div className={css.qr} role="status">
                {/* A data URL from the gateway: nothing for the image optimiser to fetch. */}
                {/* eslint-disable-next-line @next/next/no-img-element */}
                {pairing.qr ? <img src={pairing.qr} alt={t("qrAlt")} /> : <span>{t("qrWaiting")}</span>}
                <small>{t("qrSteps")}</small>
              </div>
            )}
            <div className={css.lineActions}>
              {dirty && (
                <button type="button" className={styles.primary} disabled={busy || !draft.name.trim()} onClick={() => void saveLine(draft)}>
                  <Check size={17} />
                  {t("saveLine")}
                </button>
              )}
              {!onWhatsApp && !up && pairing?.lineId !== line.id && (
                <button type="button" className={styles.primary} disabled={busy} onClick={() => void connect(line)}>
                  <QrCode size={17} />
                  {t(line.status === "NEW" ? "connect" : "reconnect")}
                </button>
              )}
              {onWhatsApp ? null : removing === line.id ? (
                <button type="button" className={styles.dropSection} disabled={busy} onClick={() => void remove(line)}>
                  <Trash2 size={15} />
                  {t("removeConfirm")}
                </button>
              ) : (
                <button type="button" className={styles.dropSection} disabled={busy} onClick={() => setRemoving(line.id)}>
                  <Trash2 size={15} />
                  {t("remove")}
                </button>
              )}
            </div>
            {removing === line.id && <small>{t("removeHint")}</small>}
          </fieldset>
        );
      })}

      {onWhatsApp ? null : adding ? (
        <fieldset className={styles.section} aria-label={t("addLine")}>
          {fields(adding, (patch) => setAdding({ ...adding, ...patch }))}
          <small>{t("addHint")}</small>
          <div className={css.lineActions}>
            <button type="button" className={styles.primary} disabled={busy || !adding.name.trim()} onClick={() => void saveLine(adding)}>
              <Check size={17} />
              {t("saveLine")}
            </button>
            <button type="button" className={styles.secondary} disabled={busy} onClick={() => setAdding(null)}>
              {t("cancel")}
            </button>
          </div>
        </fieldset>
      ) : (
        home.lines.length < home.max_lines && (
          <button
            type="button"
            className={styles.secondary}
            onClick={() => setAdding({ id: null, name: "", department: null, user_id: null })}
          >
            <Plus size={17} />
            {t("addLine")}
          </button>
        )
      )}

      {!onWhatsApp && (
        <>
          <h3 className={styles.setupTitle}>
            <BellRing size={18} />
            {t("alertsTitle")}
          </h3>
          <p>{t("alertsHint")}</p>
          <label className={styles.check}>
            <input type="checkbox" checked={settings.alerts} onChange={(e) => set({ alerts: e.target.checked })} />
            {t("alertsOn")}
          </label>
          <div className={css.pair}>
            <label>
              {t("replyMinutes")}
              <input
                type="number"
                inputMode="numeric"
                dir="ltr"
                min={1}
                max={720}
                value={settings.reply_minutes}
                onChange={(e) => set({ reply_minutes: Number(e.target.value) })}
              />
            </label>
            <label>
              {t("escalateMinutes")}
              <input
                type="number"
                inputMode="numeric"
                dir="ltr"
                min={2}
                max={1440}
                value={settings.escalate_minutes}
                onChange={(e) => set({ escalate_minutes: Number(e.target.value) })}
              />
            </label>
            <label>
              {t("hoursFrom")}
              <input type="time" dir="ltr" value={settings.from} onChange={(e) => set({ from: e.target.value })} />
            </label>
            <label>
              {t("hoursTo")}
              <input type="time" dir="ltr" value={settings.to} onChange={(e) => set({ to: e.target.value })} />
            </label>
          </div>
          <small>{t("hoursHint")}</small>
          <label className={styles.check}>
            <input type="checkbox" checked={settings.report} onChange={(e) => set({ report: e.target.checked })} />
            {t("reportOn")}
          </label>
          {settings.report && (
            <label>
              {t("reportTime")}
              <input type="time" dir="ltr" value={settings.report_time} onChange={(e) => set({ report_time: e.target.value })} />
            </label>
          )}
        </>
      )}

      <h3 className={styles.setupTitle}>
        <Link2 size={18} />
        {t("leadsTitle")}
      </h3>
      <label className={styles.check}>
        <input type="checkbox" checked={settings.auto_lead} onChange={(e) => set({ auto_lead: e.target.checked })} />
        {t("autoLead")}
      </label>
      <small>{t("autoLeadHint")}</small>

      <h3 className={styles.setupTitle}>
        <Sparkles size={18} />
        {t("aiTitle")}
      </h3>
      <label className={styles.check}>
        <input type="checkbox" checked={settings.ai} onChange={(e) => set({ ai: e.target.checked })} />
        {t("aiOn")}
      </label>
      <small>{t("aiHint")}</small>
      {home.ai_paused && (
        <p role="status" className={styles.notice}>
          {t("aiPaused")}
        </p>
      )}
      <label>
        {t("keepDays")}
        <input
          type="number"
          inputMode="numeric"
          dir="ltr"
          min={3}
          max={180}
          value={settings.keep_days}
          onChange={(e) => set({ keep_days: Number(e.target.value) })}
        />
      </label>
      <small>{t("keepDaysHint")}</small>

      {error && (
        <p role="alert" className="text-destructive text-sm">
          {error}
        </p>
      )}
      <button
        type="button"
        className={styles.primary}
        disabled={busy}
        onClick={() =>
          void run(async () => {
            if (settings.escalate_minutes <= settings.reply_minutes) {
              setError(t("escalateAfter"));
              return;
            }
            setSettings((await saveInboxSettings(settings)).settings);
            onSaved(t("settingsSaved"));
          })
        }
      >
        <Check size={18} />
        {t("saveSettings")}
      </button>
    </div>
  );
}
