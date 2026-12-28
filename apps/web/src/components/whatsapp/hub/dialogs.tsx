"use client";

import { Check, Loader2, Pencil, Plus, Send, Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import { AlertBanner } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { Switch } from "@/components/ui/switch";
import { inputClass, useDeskError } from "@/components/whatsapp/desks/shared";
import { TargetDialog } from "@/components/whatsapp/desks/target-dialog";
import { connectAcademyWhatsApp, getAcademyWhatsApp } from "@/lib/api";
import {
  connectDeskNumber,
  createDeskNumber,
  deleteDeskNumber,
  deleteDeskTarget,
  DESKS,
  getDeskNumberStatus,
  testDeskTarget,
  updateDeskNumber,
  updateDeskTarget,
  type Desk,
  type DeskNumber,
  type DeskState,
  type DeskTarget,
  type DesksHome,
  type NumberKind,
} from "@/lib/whatsapp-desks-api";
import css from "./hub.module.css";
import type { LinkTarget } from "./pieces";

/** How long the code is kept on screen before it is given up. */
const PAIRING_MS = 150_000;
const POLL_MS = 3000;

/**
 * Link a number like WhatsApp Web: its code on screen until the phone has scanned it. The same
 * dialog for the academy's own number and for a desk's sending or read-only number.
 */
export function LinkDialog({ target, onClose, onLinked }: { target: LinkTarget; onClose: () => void; onLinked: () => void }) {
  const t = useTranslations("whatsappHub");
  const d = useTranslations("whatsappDesks");
  const errorText = useDeskError();
  const [qr, setQr] = useState<string | null>(null);
  const [stage, setStage] = useState<"waiting" | "timeout" | "error">("waiting");
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const linked = useRef(onLinked);
  useEffect(() => {
    linked.current = onLinked;
  });

  useEffect(() => {
    let live = true;
    let timer: ReturnType<typeof setInterval> | undefined;
    const connect = target.own ? connectAcademyWhatsApp : () => connectDeskNumber(target.kind, target.id);
    const look = target.own ? getAcademyWhatsApp : () => getDeskNumberStatus(target.kind, target.id);
    const started = Date.now();

    void connect()
      .then((first) => {
        if (!live) return;
        if (first.state === "connected") return linked.current();
        setQr(first.qr);
        timer = setInterval(() => {
          if (Date.now() - started > PAIRING_MS) {
            clearInterval(timer);
            setStage("timeout");
            return;
          }
          void look()
            .then((now) => {
              if (!live) return;
              if (now.state === "connected") {
                clearInterval(timer);
                linked.current();
              } else if (now.qr) {
                setQr(now.qr);
              }
            })
            .catch(() => {
              /* the gateway hiccuped: ask again on the next tick */
            });
        }, POLL_MS);
      })
      .catch((err: unknown) => {
        if (!live) return;
        setStage("error");
        setError(errorText(err));
      });

    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [target, attempt, errorText]);

  const again = () => {
    setQr(null);
    setError("");
    setStage("waiting");
    setAttempt((n) => n + 1);
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={t("link.title", { name: target.name })}
      closeLabel={d("cancel")}
      footer={
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="outline" onClick={onClose}>
            {d("cancel")}
          </Button>
          {stage !== "waiting" && (
            <Button onClick={again} data-testid="hub-link-again">
              {t("link.again")}
            </Button>
          )}
        </div>
      }
    >
      <div className="space-y-4" data-testid="hub-link-dialog">
        <p className="text-muted-foreground text-sm">{d(`numbers.qrSteps.${!target.own && target.kind === "READ" ? "READ" : "SEND"}`)}</p>
        {stage === "error" ? (
          <AlertBanner variant="error" message={error} />
        ) : stage === "timeout" ? (
          <AlertBanner variant="info" message={d("numbers.pairTimeout")} />
        ) : qr ? (
          <div className={css.qr}>
            {/* A data URL from the gateway: nothing for the image optimiser to fetch. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={qr} alt={d("numbers.qrAlt")} width={200} height={200} />
          </div>
        ) : (
          <div className={css.qrWait} role="status">
            <Loader2 className="text-primary size-6 animate-spin" aria-hidden />
            {t("link.preparing")}
          </div>
        )}
        {!target.own && target.kind === "READ" && <p className="text-muted-foreground text-xs">{t("link.readOnly")}</p>}
      </div>
    </Modal>
  );
}

type NumberDraft = { kind: NumberKind; name: string; desk: Desk; user_id: string | null; department: string | null };

/**
 * A new number (what it does, its name, and for a read-only one its desk and whose phone it is),
 * or an existing one's name and desk. A new number goes straight to its code.
 */
export function NumberDialog({
  home,
  number,
  kind,
  desk,
  onClose,
  onSaved,
  onRemoved,
}: {
  home: DesksHome;
  /** The number being edited; without it a new one is added. */
  number: DeskNumber | null;
  kind: NumberKind;
  desk?: Desk;
  onClose: () => void;
  /** `made` is the new number, ready to be linked. */
  onSaved: (made: { id: string; kind: NumberKind; name: string } | null) => Promise<void> | void;
  onRemoved: () => Promise<void> | void;
}) {
  const t = useTranslations("whatsappHub");
  const d = useTranslations("whatsappDesks");
  const errorText = useDeskError();
  const full = {
    SEND: home.numbers.filter((n) => n.kind === "SEND").length >= home.limits.send,
    READ: home.numbers.filter((n) => n.kind === "READ").length >= home.limits.read,
  };
  const sections = home.desks.find((x) => x.desk === "SALES")?.agent?.sections ?? [];
  const [draft, setDraft] = useState<NumberDraft>(() =>
    number
      ? {
          kind: number.kind,
          name: number.name,
          desk: number.kind === "READ" ? number.desk : "SALES",
          user_id: number.kind === "READ" ? number.user_id : null,
          // A section that was removed since is no choice any more.
          department: number.kind === "READ" && sections.some((s) => s.code === number.department) ? number.department : null,
        }
      : { kind: full[kind] ? (kind === "SEND" ? "READ" : "SEND") : kind, name: "", desk: desk ?? "SALES", user_id: null, department: null },
  );
  const inSection = draft.kind === "READ" && draft.desk === "SALES" && sections.length > 0;
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [error, setError] = useState("");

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

  const save = () =>
    run(async () => {
      const input = { name: draft.name.trim(), ...(draft.kind === "READ" ? { desk: draft.desk, user_id: draft.user_id } : {}), ...(inSection ? { department: draft.department } : {}) };
      if (number) {
        await updateDeskNumber(number.kind, number.id, input);
        await onSaved(null);
      } else {
        const made = await createDeskNumber(draft.kind, input);
        await onSaved({ ...made, name: input.name });
      }
    });

  const remove = () =>
    run(async () => {
      if (!number) return;
      await deleteDeskNumber(number.kind, number.id);
      await onRemoved();
    });

  return (
    <Modal
      open
      onClose={onClose}
      title={number ? t("number.editTitle", { name: number.name }) : d("numbers.add")}
      closeLabel={d("cancel")}
      footer={
        <div className="flex w-full flex-wrap items-center justify-between gap-2">
          <span>
            {number &&
              (removing ? (
                <Button variant="destructive" disabled={busy} onClick={() => void remove()} data-testid="hub-number-remove-confirm">
                  <Trash2 className="size-4" aria-hidden />
                  {d("removeConfirm")}
                </Button>
              ) : (
                <Button variant="ghost" disabled={busy} onClick={() => setRemoving(true)} data-testid="hub-number-remove">
                  <Trash2 className="size-4" aria-hidden />
                  {d("remove")}
                </Button>
              ))}
          </span>
          <span className="flex flex-wrap gap-2">
            <Button variant="outline" disabled={busy} onClick={onClose}>
              {d("cancel")}
            </Button>
            <Button disabled={busy || draft.name.trim() === "" || (!number && full[draft.kind])} onClick={() => void save()} data-testid="hub-number-save">
              {busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Check className="size-4" aria-hidden />}
              {number ? d("save") : d("numbers.saveAndLink")}
            </Button>
          </span>
        </div>
      }
    >
      <div className="space-y-4" data-testid="hub-number-dialog">
        {error && <AlertBanner variant="error" message={error} onDismiss={() => setError("")} />}
        {removing && number && <AlertBanner variant="info" message={d(`numbers.removeHint.${number.kind}`)} />}
        {!number && (
          <label className="block space-y-1.5">
            <span className="text-sm font-medium">{t("number.does")}</span>
            <select
              className={inputClass}
              value={draft.kind}
              onChange={(e) => setDraft({ ...draft, kind: e.target.value as NumberKind })}
              data-testid="hub-number-kind"
            >
              {(["READ", "SEND"] as const).map((k) => (
                <option key={k} value={k} disabled={full[k]}>
                  {t(`number.kind.${k}`)}
                  {full[k] ? ` — ${d("numbers.kindFull", { n: home.limits[k === "SEND" ? "send" : "read"] })}` : ""}
                </option>
              ))}
            </select>
          </label>
        )}
        <label className="block space-y-1.5">
          <span className="text-sm font-medium">{d("numbers.name")}</span>
          <input
            className={inputClass}
            value={draft.name}
            maxLength={60}
            placeholder={d(`numbers.namePlaceholder.${draft.kind}`)}
            onChange={(e) => setDraft({ ...draft, name: e.target.value })}
            data-testid="hub-number-name"
          />
        </label>
        {draft.kind === "READ" && (
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block space-y-1.5">
              <span className="text-sm font-medium">{d("numbers.desk")}</span>
              <select className={inputClass} value={draft.desk} onChange={(e) => setDraft({ ...draft, desk: e.target.value as Desk })} data-testid="hub-number-desk">
                {DESKS.map((x) => (
                  <option key={x} value={x}>
                    {d(`desk.${x}.title`)}
                  </option>
                ))}
              </select>
            </label>
            <label className="block space-y-1.5">
              <span className="text-sm font-medium">{d("numbers.person")}</span>
              <select className={inputClass} value={draft.user_id ?? ""} onChange={(e) => setDraft({ ...draft, user_id: e.target.value || null })}>
                <option value="">{d("numbers.noPerson")}</option>
                {home.staff.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>
          </div>
        )}
        {inSection && (
          <label className="block space-y-1.5">
            <span className="text-sm font-medium">{d("numbers.section")}</span>
            <select className={inputClass} value={draft.department ?? ""} onChange={(e) => setDraft({ ...draft, department: e.target.value || null })} data-testid="hub-number-section">
              <option value="">{d("numbers.noSection")}</option>
              {sections.map((s) => (
                <option key={s.code} value={s.code}>
                  {s.name}
                </option>
              ))}
            </select>
            <span className="text-muted-foreground block text-xs">{d("numbers.sectionHint")}</span>
          </label>
        )}
        {draft.kind === "SEND" && !number && <p className="text-muted-foreground text-xs">{t("number.sendHint")}</p>}
      </div>
    </Modal>
  );
}

type Editing = { type: "group" | "person"; target: DeskTarget | null };

/**
 * Where a desk's alerts go: its groups and the people written to privately, what each of them
 * hears, a test message, and adding one. The day's report is not offered here: the page has one
 * report for the whole academy, under the numbers.
 */
export function DestinationsDialog({
  desk,
  home,
  onClose,
  onChanged,
  say,
}: {
  desk: DeskState;
  home: DesksHome;
  onClose: () => void;
  onChanged: () => Promise<void>;
  say: (text: string) => void;
}) {
  const t = useTranslations("whatsappHub");
  const d = useTranslations("whatsappDesks");
  const errorText = useDeskError();
  const [editing, setEditing] = useState<Editing | null>(null);
  const [removing, setRemoving] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");

  async function run(key: string, work: () => Promise<void>) {
    setBusy(key);
    setError("");
    try {
      await work();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy("");
    }
  }

  if (editing) {
    return (
      <TargetDialog
        desk={{ ...desk, notices: desk.notices.filter((n) => n !== "DAILY_REPORT") }}
        home={home}
        type={editing.type}
        target={editing.target}
        onClose={() => setEditing(null)}
        onSaved={async () => {
          await onChanged();
          say(d("targets.saved"));
        }}
      />
    );
  }

  const hears = (target: DeskTarget) => [
    ...target.events.map((e) => d(`events.${e}.label`)),
    ...target.notices.filter((n) => n !== "DAILY_REPORT").map((n) => d(`notices.${n}.label`)),
  ];

  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title={t("dest.title", { desk: d(`desk.${desk.desk}.title`) })}
      description={t("dest.intro")}
      closeLabel={d("cancel")}
      footer={
        <div className="flex w-full flex-wrap items-center justify-between gap-2">
          <span className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => setEditing({ type: "group", target: null })} data-testid="hub-dest-add-group">
              <Plus className="size-4" aria-hidden />
              {d("targets.addGroup")}
            </Button>
            <Button variant="outline" onClick={() => setEditing({ type: "person", target: null })} data-testid="hub-dest-add-person">
              <Plus className="size-4" aria-hidden />
              {d("targets.addPerson")}
            </Button>
          </span>
          <Button onClick={onClose}>{t("dest.close")}</Button>
        </div>
      }
    >
      <div className={css.dests} data-testid="hub-dest-dialog">
        {error && <AlertBanner variant="error" message={error} onDismiss={() => setError("")} />}
        {desk.targets.length === 0 && <p className="text-muted-foreground text-sm">{d("targets.none")}</p>}
        {desk.targets.map((target) => {
          const list = hears(target);
          return (
            <div key={target.id} className={css.dest} data-testid={`hub-dest-${target.id}`}>
              <div className={css.destTop}>
                <div>
                  <b>{target.label ?? target.name}</b>
                  <small>
                    {d(`targets.type.${target.type}`)}
                    {target.label && ` · ${target.name}`}
                    {target.phone && (
                      <>
                        {" · "}
                        <bdi dir="ltr">{target.phone}</bdi>
                      </>
                    )}
                  </small>
                </div>
                <Switch
                  checked={target.is_active}
                  disabled={busy !== ""}
                  aria-label={d("targets.active", { name: target.name })}
                  onChange={(e) =>
                    void run(target.id, async () => {
                      await updateDeskTarget(target.id, { label: target.label, events: target.events, notices: target.notices, is_active: e.target.checked });
                      await onChanged();
                    })
                  }
                />
              </div>
              <p className="text-muted-foreground text-sm">{list.length > 0 ? list.join("، ") : d("targets.hearsNothing")}</p>
              <div className={css.destActs}>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy !== ""}
                  onClick={() =>
                    void run(target.id, async () => {
                      await testDeskTarget(target.id);
                      say(d("targets.tested", { name: target.name }));
                    })
                  }
                >
                  {busy === target.id ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <Send className="size-3.5" aria-hidden />}
                  {d("targets.test")}
                </Button>
                <Button size="sm" variant="outline" disabled={busy !== ""} onClick={() => setEditing({ type: target.type, target })}>
                  <Pencil className="size-3.5" aria-hidden />
                  {d("edit")}
                </Button>
                {removing === target.id ? (
                  <>
                    <Button
                      size="sm"
                      variant="destructive"
                      disabled={busy !== ""}
                      onClick={() =>
                        void run(target.id, async () => {
                          await deleteDeskTarget(target.id);
                          setRemoving("");
                          await onChanged();
                          say(d("targets.removed"));
                        })
                      }
                    >
                      <Trash2 className="size-3.5" aria-hidden />
                      {d("removeConfirm")}
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => setRemoving("")}>
                      {d("cancel")}
                    </Button>
                  </>
                ) : (
                  <Button size="sm" variant="ghost" disabled={busy !== ""} onClick={() => setRemoving(target.id)}>
                    <Trash2 className="size-3.5" aria-hidden />
                    {d("remove")}
                  </Button>
                )}
              </div>
            </div>
          );
        })}
        {desk.targets.some((x) => x.type === "group") && <p className="text-muted-foreground text-xs">{d("targets.memberHint")}</p>}
      </div>
    </Modal>
  );
}
