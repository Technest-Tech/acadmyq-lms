"use client";

import { ClipboardCheck, Clock, Headset, Loader2, Pencil, Plus, Send, Trash2, User, Users, Wallet, type LucideIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { SectionCard } from "@/components/settings/section-card";
import { AlertBanner } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { useToast } from "@/components/ui/toast";
import {
  deleteDeskTarget,
  testDeskTarget,
  updateDesk,
  updateDeskTarget,
  type Desk,
  type DeskState,
  type DeskTarget,
  type DesksHome,
} from "@/lib/whatsapp-desks-api";
import { DeskWatchBlock, watchKey } from "./desk-watch";
import { PaymentClaimsBlock } from "./payment-claims";
import { agentKey, SalesAgentBlock } from "./sales-agent";
import { inputClass, StatusBadge, useDeskError, useSince } from "./shared";
import { TargetDialog } from "./target-dialog";
import { TrialRemindersBlock } from "./trial-reminders";

const LOOK: Record<Desk, { icon: LucideIcon; chip: string }> = {
  SALES: { icon: Headset, chip: "bg-gradient-to-br from-sky-500 to-blue-600 shadow-sky-500/25" },
  SUPERVISION: { icon: ClipboardCheck, chip: "bg-gradient-to-br from-violet-500 to-purple-600 shadow-violet-500/25" },
  PAYMENTS: { icon: Wallet, chip: "bg-gradient-to-br from-amber-500 to-orange-600 shadow-amber-500/25" },
};

type Editing = { type: "group" | "person"; target: DeskTarget | null };

/**
 * One desk — sales, supervision or payments: the number its messages leave from, the numbers it
 * is read on, and the places its reminders go (a staff group, or a person privately) with what
 * each of them hears. The sales desk also carries its trial-lesson reminders and its assistant,
 * and the payments desk the transfers read off WhatsApp.
 */
export function DeskCard({ desk, home, onChanged }: { desk: DeskState; home: DesksHome; onChanged: () => Promise<void> | void }) {
  const t = useTranslations("whatsappDesks");
  const toast = useToast();
  const errorText = useDeskError();
  const since = useSince();

  const [editing, setEditing] = useState<Editing | null>(null);
  const [removing, setRemoving] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");

  const senders = home.numbers.filter((n) => n.kind === "SEND");
  // Payments has no number of its own: a transfer is read off whichever read number it arrives on.
  const borrows = desk.desk === "PAYMENTS";
  const readers = home.numbers.filter((n) => n.kind === "READ" && (borrows || n.desk === desk.desk));
  const sender = senders.find((n) => n.id === desk.send_line_id) ?? null;
  const senderDown = sender !== null && sender.status !== "CONNECTED";
  const ownDown = sender === null && !(home.own.linked && home.own.state === "CONNECTED");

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

  const chooseSender = (id: string) =>
    run("sender", async () => {
      await updateDesk(desk.desk, { send_line_id: id || null });
      await onChanged();
      toast.success(t("sender.saved"));
    });

  const toggle = (target: DeskTarget, on: boolean) =>
    run(target.id, async () => {
      await updateDeskTarget(target.id, { label: target.label, events: target.events, notices: target.notices, is_active: on });
      await onChanged();
    });

  const test = (target: DeskTarget) =>
    run(target.id, async () => {
      await testDeskTarget(target.id);
      toast.success(t("targets.tested", { name: target.name }));
    });

  const remove = (target: DeskTarget) =>
    run(target.id, async () => {
      await deleteDeskTarget(target.id);
      setRemoving("");
      await onChanged();
      toast.success(t("targets.removed"));
    });

  return (
    <SectionCard
      icon={LOOK[desk.desk].icon}
      title={t(`desk.${desk.desk}.title`)}
      description={t(`desk.${desk.desk}.description`)}
      iconClassName={LOOK[desk.desk].chip}
      testId={`desk-${desk.desk}`}
    >
      <div className="space-y-5">
        {error && <AlertBanner variant="error" message={error} onDismiss={() => setError("")} />}

        {/* The number it sends from */}
        <section className="space-y-2">
          <label className="block space-y-1.5">
            <span className="flex items-center gap-2 text-sm font-semibold">
              <Send className="size-4" aria-hidden />
              {t("sender.label")}
            </span>
            <select
              className={inputClass}
              value={desk.send_line_id ?? ""}
              disabled={busy !== ""}
              onChange={(e) => void chooseSender(e.target.value)}
              data-testid={`desk-sender-${desk.desk}`}
            >
              <option value="">{t("sender.own")}</option>
              {senders.map((n) => (
                <option key={n.id} value={n.id}>
                  {n.name}
                  {n.phone ? ` · ${n.phone}` : ""}
                  {n.status !== "CONNECTED" ? ` — ${t("sender.notLinked")}` : ""}
                </option>
              ))}
            </select>
          </label>
          <p className="text-muted-foreground text-xs">{t(`desk.${desk.desk}.sends`)}</p>
          {senderDown && <p className="text-xs text-amber-700 dark:text-amber-400">{t("sender.fallback")}</p>}
          {ownDown && <p className="text-destructive text-xs">{t("sender.ownDown")}</p>}
          {senders.length === 0 && <p className="text-muted-foreground text-xs">{t("sender.addFirst")}</p>}
        </section>

        {/* The numbers it is read on */}
        <section className="space-y-2">
          <h4 className="text-sm font-semibold">{t("readers.title")}</h4>
          {readers.length === 0 ? (
            <p className="text-muted-foreground text-xs">{t(borrows ? "readers.nonePayments" : "readers.none")}</p>
          ) : (
            <ul className="flex flex-wrap gap-2">
              {readers.map((n) => (
                <li key={n.id} className="flex items-center gap-2 rounded-xl border px-2.5 py-1.5 text-sm">
                  <span className="font-medium">{n.name}</span>
                  {borrows && n.kind === "READ" && n.desk !== desk.desk && <span className="text-muted-foreground text-xs">{t(`desk.${n.desk}.title`)}</span>}
                  {n.kind === "READ" && n.waiting > 0 && <span className="text-xs text-amber-700 dark:text-amber-400">{t("numbers.waiting", { n: n.waiting })}</span>}
                  <StatusBadge status={n.status} />
                </li>
              ))}
            </ul>
          )}
          {borrows && readers.length > 0 && (
            <p className="text-muted-foreground text-xs" data-testid="desk-readers-shared">
              {t("readers.shared")}
            </p>
          )}
        </section>

        {/* Where its reminders go */}
        <section className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="text-sm font-semibold">{t("targets.title")}</h4>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" onClick={() => setEditing({ type: "group", target: null })} data-testid={`desk-add-group-${desk.desk}`}>
                <Plus className="size-3.5" aria-hidden />
                {t("targets.addGroup")}
              </Button>
              <Button size="sm" variant="outline" onClick={() => setEditing({ type: "person", target: null })} data-testid={`desk-add-person-${desk.desk}`}>
                <Plus className="size-3.5" aria-hidden />
                {t("targets.addPerson")}
              </Button>
            </div>
          </div>
          {desk.targets.length === 0 ? (
            <p className="text-muted-foreground rounded-xl border border-dashed p-3 text-xs">{t("targets.none")}</p>
          ) : (
            <ul className="space-y-2">
              {desk.targets.map((target) => {
                const hears = [...target.events.map((e) => t(`events.${e}.label`)), ...target.notices.map((n) => t(`notices.${n}.label`))];
                return (
                  <li key={target.id} className="space-y-2 rounded-xl border p-3" data-testid={`desk-target-${target.id}`}>
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex min-w-0 items-start gap-2.5">
                        <span className="bg-muted mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg">
                          {target.type === "group" ? <Users className="size-4" aria-hidden /> : <User className="size-4" aria-hidden />}
                        </span>
                        <div className="min-w-0">
                          <p className="text-sm font-semibold">{target.name}</p>
                          <p className="text-muted-foreground text-xs">
                            {t(`targets.type.${target.type}`)}
                            {target.phone && (
                              <>
                                {" · "}
                                <bdi dir="ltr">{target.phone}</bdi>
                              </>
                            )}
                            {target.label && ` · ${target.label}`}
                          </p>
                        </div>
                      </div>
                      <Switch
                        checked={target.is_active}
                        disabled={busy !== ""}
                        onChange={(e) => void toggle(target, e.target.checked)}
                        aria-label={t("targets.active", { name: target.name })}
                        data-testid={`desk-target-active-${target.id}`}
                      />
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {hears.length === 0 ? (
                        <span className="text-xs text-amber-700 dark:text-amber-400">{t("targets.hearsNothing")}</span>
                      ) : (
                        hears.map((h) => (
                          <span key={h} className="bg-muted rounded-full px-2 py-0.5 text-xs">
                            {h}
                          </span>
                        ))
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <Button size="sm" variant="outline" disabled={busy !== ""} onClick={() => void test(target)} data-testid={`desk-target-test-${target.id}`}>
                        {busy === target.id ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <Send className="size-3.5" aria-hidden />}
                        {t("targets.test")}
                      </Button>
                      <Button size="sm" variant="outline" disabled={busy !== ""} onClick={() => setEditing({ type: target.type, target })}>
                        <Pencil className="size-3.5" aria-hidden />
                        {t("edit")}
                      </Button>
                      {removing === target.id ? (
                        <>
                          <Button size="sm" variant="destructive" disabled={busy !== ""} onClick={() => void remove(target)} data-testid={`desk-target-remove-${target.id}`}>
                            <Trash2 className="size-3.5" aria-hidden />
                            {t("removeConfirm")}
                          </Button>
                          <Button size="sm" variant="ghost" onClick={() => setRemoving("")}>
                            {t("cancel")}
                          </Button>
                        </>
                      ) : (
                        <Button size="sm" variant="ghost" disabled={busy !== ""} onClick={() => setRemoving(target.id)}>
                          <Trash2 className="size-3.5" aria-hidden />
                          {t("remove")}
                        </Button>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
          {desk.targets.some((x) => x.type === "group") && <p className="text-muted-foreground text-xs">{t("targets.memberHint")}</p>}
        </section>

        {desk.desk === "SALES" && desk.trial && <TrialRemindersBlock key={JSON.stringify(desk.trial)} desk={desk} home={home} onChanged={onChanged} />}

        {desk.desk === "SALES" && desk.agent && <SalesAgentBlock key={agentKey(desk.agent)} desk={desk} onChanged={onChanged} />}

        {desk.desk === "PAYMENTS" && desk.payments && <PaymentClaimsBlock desk={desk} home={home} onChanged={onChanged} />}

        <DeskWatchBlock key={watchKey(desk.watch)} desk={desk} home={home} onChanged={onChanged} />

        {desk.followups && (
          <p className="text-muted-foreground flex items-start gap-2 text-xs" data-testid="desk-followups">
            <Clock className="mt-0.5 size-3.5 shrink-0" aria-hidden />
            {desk.followups.enabled && desk.followups.times.length > 0
              ? t("followups.on", { times: desk.followups.times.join("، ") })
              : t("followups.off")}
          </p>
        )}

        {desk.waiting.length > 0 && (
          <section className="space-y-2" data-testid={`desk-waiting-${desk.desk}`}>
            <h4 className="text-sm font-semibold">{t("waiting.title", { n: desk.waiting.length })}</h4>
            <ul className="divide-y rounded-xl border">
              {desk.waiting.map((w) => (
                <li key={w.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm">
                  <span className="min-w-0">
                    <span className="font-medium">{w.name ?? <bdi dir="ltr">{w.phone}</bdi>}</span>
                    {w.known_as && <span className="text-muted-foreground"> · {t(`waiting.knownAs.${w.known_as}`)}</span>}
                  </span>
                  <span className="text-muted-foreground text-xs">
                    {t("waiting.since", { time: since(w.waiting_since) })} · {w.line_name}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>

      {editing && (
        <TargetDialog
          desk={desk}
          home={home}
          type={editing.type}
          target={editing.target}
          onClose={() => setEditing(null)}
          onSaved={async () => {
            await onChanged();
            toast.success(t("targets.saved"));
          }}
        />
      )}
    </SectionCard>
  );
}
