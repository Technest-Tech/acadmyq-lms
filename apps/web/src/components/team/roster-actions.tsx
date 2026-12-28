"use client";

import { Archive, ArchiveRestore, Loader2, Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { useAuth } from "@/components/auth-provider";
import { PlanLimitReached } from "@/components/entitlements/plan-limit";
import { AlertBanner } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { ProfileCard } from "@/components/ui/profile-card";
import {
  ApiError,
  asPlanLimit,
  deactivateStaff,
  deactivateTeacher,
  deleteTeacher,
  type PlanLimitPayload,
  reactivateStaff,
  reactivateTeacher,
  removeStaff,
} from "@/lib/api";

export type RosterKind = "teacher" | "staff";
export type RosterAction = "archive" | "restore" | "remove";

const CALLS: Record<RosterKind, Record<RosterAction, (id: string) => Promise<unknown>>> = {
  teacher: { archive: deactivateTeacher, restore: reactivateTeacher, remove: deleteTeacher },
  staff: { archive: deactivateStaff, restore: reactivateStaff, remove: removeStaff },
};

/** What a teacher still has ahead of them, which the server counts before letting them go. */
interface StillTeaching {
  groups: number;
  students: number;
  upcoming: number;
}

function stillTeachingOf(err: unknown): StillTeaching | null {
  if (!(err instanceof ApiError) || err.status !== 422) return null;
  const body = err.body as ({ code?: string } & Partial<StillTeaching>) | undefined;
  if (body?.code !== "teacher_still_teaching") return null;
  return { groups: body.groups ?? 0, students: body.students ?? 0, upcoming: body.upcoming ?? 0 };
}

/**
 * Archive, bring back, delete for good — for a teacher or an employee, on their row and on their own
 * page (`roster_archive`, 2026-12-24 and 12-26). Archived comes back any time; deleted leaves
 * every list, and what they taught and were paid stays.
 */
export function RosterActions({
  kind,
  id,
  name,
  archived,
  compact = false,
  onChanged,
}: {
  kind: RosterKind;
  id: string;
  name: string;
  archived: boolean;
  /** Icons only, for a table row. */
  compact?: boolean;
  /** Done, with the line to show for it. */
  onChanged: (action: RosterAction, message: string) => void;
}) {
  const t = useTranslations("rosterArchive");
  const { can } = useAuth();
  const [asking, setAsking] = useState<RosterAction | null>(null);
  const [busy, setBusy] = useState(false);
  const [teaching, setTeaching] = useState<StillTeaching | null>(null);
  const [limit, setLimit] = useState<PlanLimitPayload | null>(null);
  const [error, setError] = useState<string | null>(null);

  const canLetGo = can(`${kind}.deactivate`);
  const canRestore = kind === "teacher" ? canLetGo : can("staff.update");

  function ask(action: RosterAction | null) {
    setAsking(action);
    setTeaching(null);
    setLimit(null);
    setError(null);
  }

  async function run(action: RosterAction) {
    setBusy(true);
    setError(null);
    try {
      await CALLS[kind][action](id);
      ask(null);
      onChanged(action, t(`done.${action}`, { name }));
    } catch (err) {
      const ahead = stillTeachingOf(err);
      const full = asPlanLimit(err);
      if (ahead !== null) setTeaching(ahead);
      else if (full !== null) setLimit(full);
      else setError(err instanceof ApiError && err.status === 422 ? err.message : t("failed"));
    } finally {
      setBusy(false);
    }
  }

  const buttons: { action: RosterAction; icon: typeof Archive; show: boolean }[] = [
    { action: "archive", icon: Archive, show: !archived && canLetGo },
    { action: "restore", icon: ArchiveRestore, show: archived && canRestore },
    { action: "remove", icon: Trash2, show: canLetGo },
  ];
  const refused = teaching !== null || limit !== null;

  return (
    // A row opens the person's page on click, and a portal's clicks still bubble through React to it.
    <span className="inline-flex items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
      {buttons
        .filter((b) => b.show)
        .map(({ action, icon: Icon }) => (
          <Button
            key={action}
            type="button"
            variant={compact ? "ghost" : action === "remove" ? "destructive" : "outline"}
            size={compact ? "xs" : "sm"}
            aria-label={compact ? t(`button.${action}`) : undefined}
            title={compact ? t(`button.${action}`) : undefined}
            className={
              compact
                ? action === "remove"
                  ? "text-muted-foreground hover:text-destructive"
                  : "text-muted-foreground hover:text-foreground"
                : "gap-1.5"
            }
            onClick={() => ask(action)}
            data-testid={`${action}-${kind}`}
          >
            <Icon className="size-3.5" aria-hidden />
            {!compact && t(`button.${action}`)}
          </Button>
        ))}

      <Modal
        open={asking !== null}
        onClose={() => !busy && ask(null)}
        title={asking === null ? "" : t(`${asking}.title`, { name })}
        size="sm"
        footer={
          <>
            <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => ask(null)}>
              {refused ? t("close") : t("cancel")}
            </Button>
            {asking !== null && !refused && (
              <Button
                type="button"
                variant={asking === "remove" ? "destructive" : "default"}
                size="sm"
                disabled={busy}
                className="gap-1.5"
                onClick={() => void run(asking)}
                data-testid={`confirm-${asking}`}
              >
                {busy && <Loader2 className="size-3.5 animate-spin" aria-hidden />}
                {t(`${asking}.yes`)}
              </Button>
            )}
          </>
        }
      >
        {asking !== null && (
          <div className="space-y-3 text-start text-sm">
            {!refused && <p className="text-muted-foreground leading-relaxed">{t(`${asking}.body.${kind}`)}</p>}
            {limit !== null && <PlanLimitReached payload={limit} />}
            {teaching !== null && (
              <div className="space-y-2" data-testid="still-teaching">
                <p className="font-medium">{t("still.title")}</p>
                <ul className="text-muted-foreground list-disc space-y-1 ps-5">
                  {(["groups", "students", "upcoming"] as const)
                    .filter((key) => teaching[key] > 0)
                    .map((key) => (
                      <li key={key}>{t(`still.${key}`, { count: teaching[key] })}</li>
                    ))}
                </ul>
                <p className="text-muted-foreground">{t("still.hint")}</p>
              </div>
            )}
            {error !== null && <AlertBanner variant="error" message={error} onDismiss={() => setError(null)} />}
          </div>
        )}
      </Modal>
    </span>
  );
}

/** The same actions as a card on the person's own page, saying what each of them does. */
export function RosterArchiveCard(props: Omit<Parameters<typeof RosterActions>[0], "compact">) {
  const t = useTranslations("rosterArchive");
  return (
    <ProfileCard
      icon={Archive}
      title={t("card.title")}
      description={props.archived ? t("card.archivedHint") : t("card.hint")}
      tone="danger"
      className="border-destructive/25"
    >
      <div className="flex justify-end">
        <RosterActions {...props} />
      </div>
    </ProfileCard>
  );
}
