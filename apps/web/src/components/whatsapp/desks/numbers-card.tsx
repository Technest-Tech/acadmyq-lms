"use client";

import { BookOpen, Check, Loader2, Pencil, Plus, QrCode, Send, Smartphone, Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import { SectionCard } from "@/components/settings/section-card";
import { AlertBanner } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { useToast } from "@/components/ui/toast";
import {
  connectDeskNumber,
  createDeskNumber,
  deleteDeskNumber,
  DESKS,
  getDeskNumberStatus,
  saveReadingSettings,
  updateDeskNumber,
  type Desk,
  type DeskNumber,
  type DesksHome,
  type NumberKind,
  type NumberPairing,
  type ReadingSettings,
} from "@/lib/whatsapp-desks-api";
import { cn } from "@/lib/utils";
import { inputClass, StatusBadge, useDeskError } from "./shared";

/** How long the pairing screen keeps asking the gateway before it gives the QR up. */
const PAIRING_MS = 150_000;
const POLL_MS = 3000;

type Draft = { id: string | null; kind: NumberKind; name: string; desk: Desk; user_id: string | null };
type Pairing = { id: string; kind: NumberKind; qr: string | null };

/**
 * The academy's WhatsApp numbers, in one list: its own number (linked above, on this page), the
 * extra numbers that SEND a desk's reminders, and the numbers linked for READING only — a desk's
 * own phone, watched for who is waiting for an answer and never sent from.
 *
 * A number is linked like WhatsApp Web: a QR scanned from the phone.
 */
export function DeskNumbersCard({ home, onChanged }: { home: DesksHome; onChanged: () => Promise<void> | void }) {
  const t = useTranslations("whatsappDesks");
  const toast = useToast();
  const errorText = useDeskError();

  const [draft, setDraft] = useState<Draft | null>(null);
  const [pairing, setPairing] = useState<Pairing | null>(null);
  const [removing, setRemoving] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // What the gateway says of each sending number right now: how much it sent today.
  const [live, setLive] = useState<Record<string, NumberPairing>>({});
  const started = useRef(0);

  const sending = home.numbers.filter((n) => n.kind === "SEND");
  const reading = home.numbers.filter((n) => n.kind === "READ");
  const full = { SEND: sending.length >= home.limits.send, READ: reading.length >= home.limits.read };

  const linkedSenders = sending
    .filter((n) => n.status === "CONNECTED")
    .map((n) => n.id)
    .join(",");
  useEffect(() => {
    if (linkedSenders === "") return;
    let on = true;
    for (const id of linkedSenders.split(",")) {
      void getDeskNumberStatus("SEND", id)
        .then((r) => {
          if (on) setLive((all) => ({ ...all, [id]: r }));
        })
        .catch(() => {});
    }
    return () => {
      on = false;
    };
  }, [linkedSenders]);

  // While the QR is up: ask the gateway until the phone has scanned it.
  const pairingId = pairing?.id;
  const pairingKind = pairing?.kind;
  useEffect(() => {
    if (!pairingId || !pairingKind) return;
    const timer = setInterval(() => {
      if (Date.now() - started.current > PAIRING_MS) {
        setPairing(null);
        setError(t("numbers.pairTimeout"));
        return;
      }
      void getDeskNumberStatus(pairingKind, pairingId)
        .then((r) => {
          if (r.state === "connected") {
            setPairing(null);
            toast.success(t("numbers.paired"));
            void onChanged();
          } else {
            setPairing((p) => (p && p.id === pairingId ? { ...p, qr: r.qr ?? p.qr } : p));
          }
        })
        .catch(() => {});
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [pairingId, pairingKind, onChanged, t, toast]);

  async function run(work: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await work();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  const connect = (kind: NumberKind, id: string) =>
    run(async () => {
      const r = await connectDeskNumber(kind, id);
      if (r.state === "connected") {
        toast.success(t("numbers.paired"));
        await onChanged();
        return;
      }
      started.current = Date.now();
      setPairing({ id, kind, qr: r.qr });
    });

  const save = (d: Draft) =>
    run(async () => {
      const input = { name: d.name.trim(), ...(d.kind === "READ" ? { desk: d.desk, user_id: d.user_id } : {}) };
      if (d.id) {
        await updateDeskNumber(d.kind, d.id, input);
        setDraft(null);
        await onChanged();
        toast.success(t("numbers.saved"));
        return;
      }
      const made = await createDeskNumber(d.kind, input);
      setDraft(null);
      await onChanged();
      // A new number is of no use until it is linked: straight to its code.
      const r = await connectDeskNumber(made.kind, made.id);
      if (r.state !== "connected") {
        started.current = Date.now();
        setPairing({ id: made.id, kind: made.kind, qr: r.qr });
      }
    });

  const remove = (n: DeskNumber) =>
    run(async () => {
      await deleteDeskNumber(n.kind, n.id);
      setRemoving("");
      if (pairing?.id === n.id) setPairing(null);
      await onChanged();
      toast.success(t("numbers.removed"));
    });

  function form(d: Draft) {
    return (
      <div className="bg-muted/30 space-y-3 rounded-xl border p-3" data-testid="desk-number-form">
        {d.id === null && (
          <div className="grid gap-2 sm:grid-cols-2">
            {(["SEND", "READ"] as const).map((kind) => (
              <button
                key={kind}
                type="button"
                disabled={full[kind]}
                aria-pressed={d.kind === kind}
                onClick={() => setDraft({ ...d, kind })}
                className={cn(
                  "rounded-xl border p-3 text-start transition-colors disabled:opacity-50",
                  d.kind === kind ? "border-primary bg-primary/5" : "bg-background hover:bg-muted",
                )}
                data-testid={`desk-number-kind-${kind}`}
              >
                <span className="flex items-center gap-2 text-sm font-semibold">
                  {kind === "SEND" ? <Send className="size-4" aria-hidden /> : <BookOpen className="size-4" aria-hidden />}
                  {t(`numbers.kind.${kind}`)}
                </span>
                <span className="text-muted-foreground mt-1 block text-xs">
                  {full[kind] ? t("numbers.kindFull", { n: home.limits[kind === "SEND" ? "send" : "read"] }) : t(`numbers.kindHint.${kind}`)}
                </span>
              </button>
            ))}
          </div>
        )}
        <label className="block space-y-1.5">
          <span className="text-sm font-medium">{t("numbers.name")}</span>
          <input
            className={inputClass}
            value={d.name}
            maxLength={60}
            placeholder={t(`numbers.namePlaceholder.${d.kind}`)}
            onChange={(e) => setDraft({ ...d, name: e.target.value })}
            data-testid="desk-number-name"
          />
        </label>
        {d.kind === "READ" && (
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block space-y-1.5">
              <span className="text-sm font-medium">{t("numbers.desk")}</span>
              <select
                className={inputClass}
                value={d.desk}
                onChange={(e) => setDraft({ ...d, desk: e.target.value as Desk })}
                data-testid="desk-number-desk"
              >
                {DESKS.map((desk) => (
                  <option key={desk} value={desk}>
                    {t(`desk.${desk}.title`)}
                  </option>
                ))}
              </select>
            </label>
            <label className="block space-y-1.5">
              <span className="text-sm font-medium">{t("numbers.person")}</span>
              <select
                className={inputClass}
                value={d.user_id ?? ""}
                onChange={(e) => setDraft({ ...d, user_id: e.target.value || null })}
                data-testid="desk-number-person"
              >
                <option value="">{t("numbers.noPerson")}</option>
                {home.staff.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>
          </div>
        )}
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="outline" disabled={busy} onClick={() => setDraft(null)}>
            {t("cancel")}
          </Button>
          <Button disabled={busy || d.name.trim() === "" || (d.id === null && full[d.kind])} onClick={() => void save(d)} data-testid="desk-number-save">
            {busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Check className="size-4" aria-hidden />}
            {t(d.id ? "save" : "numbers.saveAndLink")}
          </Button>
        </div>
      </div>
    );
  }

  function row(n: DeskNumber) {
    if (draft?.id === n.id) return <li key={n.id}>{form(draft)}</li>;
    const load = n.kind === "SEND" ? live[n.id]?.load : null;
    const up = n.status === "CONNECTED";
    return (
      <li key={n.id} className="space-y-2 rounded-xl border p-3" data-testid={`desk-number-${n.id}`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <p className="text-sm font-semibold">
              {n.name}
              {n.phone && (
                <span className="text-muted-foreground font-normal">
                  {" · "}
                  <bdi dir="ltr">{n.phone}</bdi>
                </span>
              )}
            </p>
            <p className="text-muted-foreground mt-0.5 text-xs">
              {n.kind === "SEND"
                ? n.desks.length > 0
                  ? t("numbers.usedBy", { desks: n.desks.map((d) => t(`desk.${d}.title`)).join("، ") })
                  : t("numbers.unused")
                : [
                    t(`desk.${n.desk}.title`),
                    n.user_name,
                    n.waiting > 0 ? t("numbers.waiting", { n: n.waiting }) : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
            </p>
            {load && load.sent_today !== null && (
              <p className="text-muted-foreground mt-0.5 text-xs tabular-nums">
                {t("numbers.load", { sent: load.sent_today, cap: load.daily_cap ?? 0, queue: load.queue ?? 0 })}
              </p>
            )}
          </div>
          <StatusBadge status={n.status} />
        </div>

        {pairing?.id === n.id && (
          <div className="bg-muted/40 flex flex-col items-center gap-2 rounded-xl p-3 text-center" role="status">
            {pairing.qr ? (
              // A data URL from the gateway: nothing for the image optimiser to fetch.
              // eslint-disable-next-line @next/next/no-img-element
              <img src={pairing.qr} alt={t("numbers.qrAlt")} className="size-52 rounded-lg bg-white p-2" />
            ) : (
              <Loader2 className="text-primary size-6 animate-spin" aria-hidden />
            )}
            <p className="text-muted-foreground max-w-sm text-xs">{t(`numbers.qrSteps.${n.kind}`)}</p>
            <Button variant="ghost" size="sm" onClick={() => setPairing(null)}>
              {t("cancel")}
            </Button>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2">
          {!up && pairing?.id !== n.id && (
            <Button size="sm" disabled={busy} onClick={() => void connect(n.kind, n.id)} data-testid={`desk-number-connect-${n.id}`}>
              <QrCode className="size-3.5" aria-hidden />
              {t(n.status === "NEW" ? "numbers.connect" : "numbers.reconnect")}
            </Button>
          )}
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() =>
              setDraft({ id: n.id, kind: n.kind, name: n.name, desk: n.kind === "READ" ? n.desk : "SALES", user_id: n.kind === "READ" ? n.user_id : null })
            }
          >
            <Pencil className="size-3.5" aria-hidden />
            {t("edit")}
          </Button>
          {removing === n.id ? (
            <>
              <Button size="sm" variant="destructive" disabled={busy} onClick={() => void remove(n)} data-testid={`desk-number-remove-${n.id}`}>
                <Trash2 className="size-3.5" aria-hidden />
                {t("removeConfirm")}
              </Button>
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => setRemoving("")}>
                {t("cancel")}
              </Button>
            </>
          ) : (
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => setRemoving(n.id)}>
              <Trash2 className="size-3.5" aria-hidden />
              {t("remove")}
            </Button>
          )}
        </div>
        {removing === n.id && <p className="text-muted-foreground text-xs">{t(`numbers.removeHint.${n.kind}`)}</p>}
      </li>
    );
  }

  const ownUp = home.own.linked && home.own.state === "CONNECTED";

  return (
    <SectionCard
      icon={Smartphone}
      title={t("numbers.title")}
      description={t("numbers.description")}
      iconClassName="bg-gradient-to-br from-emerald-500 to-green-600 shadow-emerald-500/25"
      testId="desk-numbers"
    >
      <div className="space-y-5">
        {error && <AlertBanner variant="error" message={error} onDismiss={() => setError("")} />}

        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border p-3">
          <div className="min-w-0">
            <p className="text-sm font-semibold">{t("numbers.own")}</p>
            <p className="text-muted-foreground mt-0.5 text-xs">{t("numbers.ownHint")}</p>
          </div>
          <StatusBadge status={ownUp ? "CONNECTED" : home.own.linked ? "DISCONNECTED" : "NEW"} />
        </div>

        <section className="space-y-2" aria-label={t("numbers.sendTitle")}>
          <h4 className="flex items-center gap-2 text-sm font-semibold">
            <Send className="size-4" aria-hidden />
            {t("numbers.sendTitle")}
            <span className="text-muted-foreground text-xs font-normal tabular-nums">
              {sending.length}/{home.limits.send}
            </span>
          </h4>
          <p className="text-muted-foreground text-xs">{t("numbers.sendHint")}</p>
          {sending.length > 0 && <ul className="space-y-2">{sending.map(row)}</ul>}
        </section>

        <section className="space-y-2" aria-label={t("numbers.readTitle")}>
          <h4 className="flex items-center gap-2 text-sm font-semibold">
            <BookOpen className="size-4" aria-hidden />
            {t("numbers.readTitle")}
            <span className="text-muted-foreground text-xs font-normal tabular-nums">
              {reading.length}/{home.limits.read}
            </span>
          </h4>
          <p className="text-muted-foreground text-xs">{t("numbers.readHint")}</p>
          {reading.length > 0 && <ul className="space-y-2">{reading.map(row)}</ul>}
        </section>

        {draft && draft.id === null
          ? form(draft)
          : !(full.SEND && full.READ) && (
              <Button
                variant="outline"
                disabled={busy}
                onClick={() => setDraft({ id: null, kind: full.SEND ? "READ" : "SEND", name: "", desk: "SALES", user_id: null })}
                data-testid="desk-number-add"
              >
                <Plus className="size-4" aria-hidden />
                {t("numbers.add")}
              </Button>
            )}

        {reading.length > 0 && <ReadingForm key={JSON.stringify(home.reading)} initial={home.reading} onSaved={onChanged} />}
      </div>
    </SectionCard>
  );
}

/**
 * How the read numbers are watched: how long somebody may wait for an answer before the desk is
 * told, inside which hours, and the day's report. One set for the three desks.
 */
function ReadingForm({ initial, onSaved }: { initial: ReadingSettings; onSaved: () => Promise<void> | void }) {
  const t = useTranslations("whatsappDesks");
  const toast = useToast();
  const errorText = useDeskError();
  const [s, setS] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const dirty = JSON.stringify(s) !== JSON.stringify(initial);
  const set = (patch: Partial<ReadingSettings>) => setS({ ...s, ...patch });

  async function save() {
    if (s.escalate_minutes <= s.reply_minutes) {
      setError(t("reading.escalateAfter"));
      return;
    }
    setBusy(true);
    setError("");
    try {
      await saveReadingSettings(s);
      toast.success(t("reading.saved"));
      await onSaved();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="space-y-3 rounded-xl border p-3" aria-label={t("reading.title")} data-testid="desk-reading">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h4 className="text-sm font-semibold">{t("reading.title")}</h4>
          <p className="text-muted-foreground mt-0.5 text-xs">{t("reading.hint")}</p>
        </div>
        <Switch checked={s.alerts} onChange={(e) => set({ alerts: e.target.checked })} aria-label={t("reading.title")} data-testid="desk-reading-alerts" />
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <label className="block space-y-1.5">
          <span className="text-xs font-medium">{t("reading.replyMinutes")}</span>
          <input
            type="number"
            inputMode="numeric"
            dir="ltr"
            min={1}
            max={720}
            className={inputClass}
            value={s.reply_minutes}
            onChange={(e) => set({ reply_minutes: Number(e.target.value) })}
            data-testid="desk-reading-reply"
          />
        </label>
        <label className="block space-y-1.5">
          <span className="text-xs font-medium">{t("reading.escalateMinutes")}</span>
          <input
            type="number"
            inputMode="numeric"
            dir="ltr"
            min={2}
            max={1440}
            className={inputClass}
            value={s.escalate_minutes}
            onChange={(e) => set({ escalate_minutes: Number(e.target.value) })}
          />
        </label>
        <label className="block space-y-1.5">
          <span className="text-xs font-medium">{t("reading.from")}</span>
          <input type="time" dir="ltr" className={inputClass} value={s.from} onChange={(e) => set({ from: e.target.value })} />
        </label>
        <label className="block space-y-1.5">
          <span className="text-xs font-medium">{t("reading.to")}</span>
          <input type="time" dir="ltr" className={inputClass} value={s.to} onChange={(e) => set({ to: e.target.value })} />
        </label>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={s.report} onChange={(e) => set({ report: e.target.checked })} />
          {t("reading.report")}
        </label>
        {s.report && (
          <input
            type="time"
            dir="ltr"
            className={cn(inputClass, "w-32")}
            value={s.report_time}
            aria-label={t("reading.reportTime")}
            onChange={(e) => set({ report_time: e.target.value })}
          />
        )}
      </div>
      {error && <AlertBanner variant="error" message={error} onDismiss={() => setError("")} />}
      {dirty && (
        <div className="flex justify-end">
          <Button disabled={busy} onClick={() => void save()} data-testid="desk-reading-save">
            {busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Check className="size-4" aria-hidden />}
            {t("save")}
          </Button>
        </div>
      )}
    </section>
  );
}
