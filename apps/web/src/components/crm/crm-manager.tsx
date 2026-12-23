"use client";

import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import css from "./customer.module.css";
import { Workspace } from "./workspace";
import {
  Assignment,
  Composer,
  DelaySettings,
  FollowUpForm,
} from "./work-forms";
import { isOffice } from "./lead-badges";
import { Commissions } from "./commissions";
import styles from "./workspace.module.css";
import { TeamSettings } from "./team-settings";
import { InboxSettings } from "./inbox-settings";
import { InboxWaiting } from "./inbox-waiting";
import { INBOX_CAPABILITY } from "@/lib/inbox-api";
import { useAuth } from "@/components/auth-provider";
import { BookLeadTrialForm } from "@/components/crm/book-lead-trial-form";
import { ConvertLeadFlow } from "@/components/crm/convert-lead-flow";
import { LeadBoard } from "@/components/crm/lead-board";
import { LeadDetail } from "@/components/crm/lead-detail";
import { LeadForm } from "@/components/crm/lead-form";
import { AlertBanner } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";

import {
  ApiError,
  deleteLead,
  getLeadSummary,
  getSalesWorkspace,
  type SalesWorkspace,
  updateLead,
  type ContactResult,
  type LeadRow,
  type LeadStatus,
  type LeadSummary,
} from "@/lib/api";

type ModalState =
  | { kind: "closed" }
  | { kind: "settings"; team?: boolean; lines?: boolean }
  | { kind: "commissions" }
  | { kind: "log" | "wa" | "assign"; lead: LeadRow; preset?: ContactResult }
  | { kind: "create" }
  | { kind: "detail"; leadId: string; edit?: boolean }
  | { kind: "trial"; lead: LeadRow }
  | { kind: "convert"; lead: LeadRow }
  | { kind: "lost"; lead: LeadRow }
  | { kind: "delete"; lead: LeadRow };

export function CrmManager() {
  const t = useTranslations("crm");
  const { can, session } = useAuth();
  const canManage = can("crm.manage");
  // Setting a stage by hand (dragging a card, the stepper) is the manager's correction.
  const manager =
    session?.role === "ACADEMY_OWNER" || session?.role === "SUPER_ADMIN";

  // The reps' own WhatsApp numbers, linked for reading: only where the academy has them.
  const inbox = session?.capabilities?.includes(INBOX_CAPABILITY) ?? false;

  const [workspace, setWorkspace] = useState<SalesWorkspace | null>(null);
  const [failed, setFailed] = useState(false);
  const [modal, setModal] = useState<ModalState>({ kind: "closed" });
  const [refreshToken, setRefreshToken] = useState(0);
  const [summary, setSummary] = useState<LeadSummary | null>(null);
  const [alert, setAlert] = useState<{
    variant: "success" | "error";
    message: string;
  } | null>(null);
  const [lostReason, setLostReason] = useState("");
  const [busy, setBusy] = useState(false);

  function refresh() {
    setRefreshToken((n) => n + 1);
  }

  function showAlert(variant: "success" | "error", message: string) {
    setAlert({ variant, message });
  }
  useEffect(() => {
    if (!alert) return;
    const id = setTimeout(() => setAlert(null), 5000);
    return () => clearTimeout(id);
  }, [alert]);
  useEffect(() => {
    let live = true;
    void Promise.all([getSalesWorkspace(), getLeadSummary()])
      .then(([config, stats]) => {
        if (live) {
          setWorkspace(config);
          setSummary(stats);
          setFailed(false);
        }
      })
      .catch(() => {
        if (live) setFailed(true);
      });
    return () => {
      live = false;
    };
  }, [refreshToken]);
  function done(message: string, conflict = false) {
    setModal({ kind: "closed" });
    refresh();
    showAlert(conflict ? "error" : "success", message);
  }
  function stale() {
    done(t("work.conflict"), true);
  }
  /**
   * Every status move funnels through here (drag-drop, card menu, detail stepper, table action).
   * The two backed stages open their form first — the server refuses a bare status write to
   * either, so this is the UI honouring the same rule rather than guessing at it.
   */
  async function requestMove(lead: LeadRow, target: LeadStatus) {
    if (lead.status === target || lead.converted_student_id !== null) return;
    if (target === "SUBSCRIBED") {
      setModal({ kind: "convert", lead });
      return;
    }
    if (target === "TRIAL") {
      // A live trial already satisfies the stage — asking for the details again would be
      // asking the user to re-book a lesson that exists.
      const hasLiveTrial =
        lead.trial_id !== null && lead.trial_status !== "CANCELLED";
      if (!hasLiveTrial) {
        setModal({ kind: "trial", lead });
        return;
      }
    }
    if (target === "LOST") {
      setLostReason("");
      setModal({ kind: "lost", lead });
      return;
    }
    try {
      await updateLead(lead.id, { status: target, version: lead.work_version });
      setModal({ kind: "closed" });
      refresh();
      showAlert(
        "success",
        t("alerts.moved", { status: t(`status.${target}`) }),
      );
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        stale();
        return;
      }
      setModal({ kind: "closed" });
      showAlert("error", t("alerts.failed"));
      refresh();
    }
  }

  async function confirmLost(lead: LeadRow) {
    setBusy(true);
    try {
      await updateLead(lead.id, {
        status: "LOST",
        version: lead.work_version,
        lost_reason: lostReason.trim() || null,
      });
      setModal({ kind: "closed" });
      refresh();
      showAlert("success", t("alerts.moved", { status: t("status.LOST") }));
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        stale();
        return;
      }
      setModal({ kind: "closed" });
      showAlert("error", t("alerts.failed"));
    } finally {
      setBusy(false);
    }
  }

  async function confirmDelete(lead: LeadRow) {
    setBusy(true);
    try {
      await deleteLead(lead.id);
      setModal({ kind: "closed" });
      refresh();
      showAlert("success", t("alerts.deleted"));
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        stale();
        return;
      }
      setModal({ kind: "closed" });
      showAlert("error", t("alerts.failed"));
    } finally {
      setBusy(false);
    }
  }

  const shared = { onConflict: stale, onSaved: () => done(t("work.saved")) };
  return (
    <>
      {alert && (
        <div
          className="fixed top-3 inset-x-3 mx-auto max-w-md z-50"
          role="status"
        >
          <AlertBanner
            variant={alert.variant}
            message={alert.message}
            onDismiss={() => setAlert(null)}
          />
        </div>
      )}
      <Workspace
        refreshToken={refreshToken}
        summary={summary}
        workspace={workspace}
        error={failed}
        onRetry={refresh}
        onNew={() => setModal({ kind: "create" })}
        onSettings={() => setModal({ kind: "settings" })}
        onCommissions={() => setModal({ kind: "commissions" })}
        onClaim={(conflict) => (conflict ? stale() : done(t("work.changed")))}
        onOpen={(kind, lead) =>
          setModal(
            kind === "detail" || kind === "edit"
              ? { kind: "detail", leadId: lead.id, edit: kind === "edit" }
              : kind === "pay" || kind === "paid"
                ? {
                    kind: "log",
                    lead,
                    preset: kind === "pay" ? "PENDING" : "CONFIRMED",
                  }
                : { kind, lead },
          )
        }
        banner={
          inbox ? (
            <InboxWaiting
              refreshToken={refreshToken}
              onOpenLead={(leadId) => setModal({ kind: "detail", leadId })}
              onChanged={refresh}
            />
          ) : undefined
        }
        board={
          <LeadBoard
            refreshToken={refreshToken}
            canManage={canManage && manager}
            onOpen={(lead) => setModal({ kind: "detail", leadId: lead.id })}
            onMove={(lead, status) => void requestMove(lead, status)}
            onBookTrial={(lead) => setModal({ kind: "trial", lead })}
            onConvert={(lead) => setModal({ kind: "convert", lead })}
            onEdit={(lead) =>
              setModal({ kind: "detail", leadId: lead.id, edit: true })
            }
            onDelete={(lead) => setModal({ kind: "delete", lead })}
          />
        }
      />
      {workspace && modal.kind === "log" && (
        <Modal
          themeClassName={styles.dialog}
          closeLabel={t("work.close")}
          open
          onClose={() => setModal({ kind: "closed" })}
          title={
            modal.preset === "PENDING"
              ? t("work.step.pay")
              : modal.preset === "CONFIRMED"
                ? t("work.step.paid")
                : t("work.log")
          }
        >
          <FollowUpForm
            {...shared}
            lead={modal.lead}
            preset={modal.preset}
            workspace={workspace}
          />
        </Modal>
      )}
      {workspace && modal.kind === "assign" && (
        <Modal
          themeClassName={styles.dialog}
          closeLabel={t("work.close")}
          open
          onClose={() => setModal({ kind: "closed" })}
          title={t("work.handoff")}
        >
          <Assignment
            {...shared}
            onSaved={() => done(t("work.changed"))}
            lead={modal.lead}
            workspace={workspace}
          />
        </Modal>
      )}
      {modal.kind === "wa" && (
        <Modal
          themeClassName={styles.dialog}
          closeLabel={t("work.close")}
          open
          onClose={() => setModal({ kind: "closed" })}
          title={t("work.compose")}
        >
          <Composer
            lead={modal.lead}
            onLog={() => setModal({ kind: "log", lead: modal.lead })}
          />
        </Modal>
      )}
      {modal.kind === "commissions" && (
        <Modal
          themeClassName={styles.dialog}
          closeLabel={t("work.close")}
          open
          onClose={() => setModal({ kind: "closed" })}
          title={t("work.commission.title")}
        >
          <Commissions />
        </Modal>
      )}
      {workspace && modal.kind === "settings" && (
        <Modal
          themeClassName={styles.dialog}
          closeLabel={t("work.close")}
          open
          onClose={() => setModal({ kind: "closed" })}
          title={t("work.settings")}
        >
          <div className={css.tabs}>
            <button
              aria-pressed={!modal.team && !modal.lines}
              onClick={() => setModal({ kind: "settings" })}
            >
              {t("work.settingsTabs.timing")}
            </button>
            <button
              aria-pressed={!!modal.team}
              onClick={() => setModal({ kind: "settings", team: true })}
            >
              {t("work.settingsTabs.team")}
            </button>
            {inbox && (
              <button
                aria-pressed={!!modal.lines}
                onClick={() => setModal({ kind: "settings", lines: true })}
              >
                {t("inbox.tab")}
              </button>
            )}
          </div>
          {modal.lines ? (
            <InboxSettings
              workspace={workspace}
              // Stays open: linking a number is several steps on the same screen.
              onSaved={(message) => {
                refresh();
                showAlert("success", message);
              }}
            />
          ) : modal.team ? (
            <TeamSettings
              workspace={workspace}
              // Stays open: "send now" is the next thing to press.
              onSaved={() => {
                refresh();
                showAlert("success", t("work.reminders.saved"));
              }}
            />
          ) : (
            <DelaySettings
              initial={workspace.delays}
              onSaved={() => done(t("work.configured"))}
            />
          )}
        </Modal>
      )}
      {/* ── New lead ──────────────────────────────────────────────────── */}
      <Modal
        themeClassName={styles.dialog}
        closeLabel={t("work.close")}
        open={modal.kind === "create"}
        onClose={() => setModal({ kind: "closed" })}
        title={t("form.title")}
        size="md"
      >
        {modal.kind === "create" && (
          <LeadForm
            workspace={workspace}
            onCancel={() => setModal({ kind: "closed" })}
            onCreated={() => {
              setModal({ kind: "closed" });
              refresh();
              showAlert("success", t("alerts.created"));
            }}
          />
        )}
      </Modal>

      {/* ── Lead detail + timeline ────────────────────────────────────── */}
      <Modal
        themeClassName={styles.dialog + " " + css.drawer}
        closeLabel={t("work.close")}
        open={modal.kind === "detail"}
        onClose={() => setModal({ kind: "closed" })}
        title={t("work.profile.title")}
        size="md"
      >
        {modal.kind === "detail" && (
          <LeadDetail
            key={`${modal.leadId}-${modal.edit === true}`}
            leadId={modal.leadId}
            startEditing={modal.edit === true}
            onWork={(kind, lead) => setModal({ kind, lead })}
            workspace={workspace}
            canManage={canManage}
            canMove={manager}
            onConvert={
              isOffice(session?.role)
                ? (lead) => setModal({ kind: "convert", lead })
                : undefined
            }
            refreshToken={refreshToken}
            onChanged={refresh}
            onMove={(lead, status) => void requestMove(lead, status)}
            onBookTrial={(lead) => setModal({ kind: "trial", lead })}
            onDelete={(lead) => setModal({ kind: "delete", lead })}
          />
        )}
      </Modal>

      {/* ── Book the trial (the TRIAL stage) ──────────────────────────── */}
      <Modal
        themeClassName={styles.dialog}
        closeLabel={t("work.close")}
        open={modal.kind === "trial"}
        onClose={() => setModal({ kind: "closed" })}
        title={t("trial.title")}
        size="md"
      >
        {modal.kind === "trial" && (
          <BookLeadTrialForm
            lead={modal.lead}
            onCancel={() => setModal({ kind: "closed" })}
            onBooked={(warnings) => {
              setModal({ kind: "closed" });
              refresh();
              // A clash never blocks the booking, but it must not pass silently either.
              showAlert(
                "success",
                warnings.length > 0
                  ? `${t("alerts.trialBooked")} ${warnings.join(" · ")}`
                  : t("alerts.trialBooked"),
              );
            }}
          />
        )}
      </Modal>

      {/* ── Convert to student ────────────────────────────────────────── */}
      <Modal
        themeClassName={styles.dialog}
        closeLabel={t("work.close")}
        open={modal.kind === "convert"}
        onClose={() => setModal({ kind: "closed" })}
        title={t("convert.title")}
        description={t("convert.description")}
        size="xl"
      >
        {modal.kind === "convert" && (
          <ConvertLeadFlow
            lead={modal.lead}
            onCancel={() => setModal({ kind: "closed" })}
            onDone={(created) => {
              setModal({ kind: "closed" });
              refresh();
              showAlert(
                "success",
                created ? t("alerts.converted") : t("alerts.linked"),
              );
            }}
          />
        )}
      </Modal>

      {/* ── Mark lost (reason) ────────────────────────────────────────── */}
      <Modal
        themeClassName={styles.dialog}
        closeLabel={t("work.close")}
        open={modal.kind === "lost"}
        onClose={() => setModal({ kind: "closed" })}
        title={t("lost.title")}
        size="sm"
      >
        {modal.kind === "lost" && (
          <div className="space-y-4">
            <label className="block space-y-1.5">
              <span className="text-sm font-medium">
                {t("lost.reasonLabel")}
              </span>
              <textarea
                value={lostReason}
                onChange={(e) => setLostReason(e.target.value)}
                rows={3}
                maxLength={500}
                placeholder={t("lost.reasonPlaceholder")}
                className="border-input bg-background placeholder:text-muted-foreground focus:border-primary focus:ring-primary/15 w-full rounded-xl border px-3.5 py-2.5 text-sm outline-none transition-colors focus:ring-3"
                data-testid="crm-lost-reason"
              />
            </label>
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setModal({ kind: "closed" })}
                disabled={busy}
              >
                {t("lost.cancel")}
              </Button>
              <Button
                type="button"
                variant="destructive"
                size="sm"
                disabled={busy}
                onClick={() => void confirmLost(modal.lead)}
                className="gap-1.5"
                data-testid="crm-lost-confirm"
              >
                {busy && (
                  <span className="size-3.5 animate-spin rounded-full border border-current border-t-transparent" />
                )}
                {t("lost.confirm")}
              </Button>
            </div>
          </div>
        )}
      </Modal>

      {/* ── Delete confirmation ───────────────────────────────────────── */}
      <Modal
        themeClassName={styles.dialog}
        closeLabel={t("work.close")}
        open={modal.kind === "delete"}
        onClose={() => setModal({ kind: "closed" })}
        title={t("deleteModal.title")}
        size="sm"
      >
        {modal.kind === "delete" && (
          <div className="space-y-4">
            <p className="text-muted-foreground text-sm">
              {t.rich("deleteModal.body", {
                name: modal.lead.full_name,
                b: (chunks) => (
                  <span className="font-semibold text-foreground">
                    {chunks}
                  </span>
                ),
              })}
            </p>
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setModal({ kind: "closed" })}
                disabled={busy}
              >
                {t("deleteModal.keep")}
              </Button>
              <Button
                type="button"
                variant="destructive"
                size="sm"
                disabled={busy}
                onClick={() => void confirmDelete(modal.lead)}
                className="gap-1.5"
                data-testid="crm-delete-confirm"
              >
                {busy && (
                  <span className="size-3.5 animate-spin rounded-full border border-current border-t-transparent" />
                )}
                {t("deleteModal.confirm")}
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </>
  );
}
