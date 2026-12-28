"use client";

import {
  Banknote,
  GraduationCap,
  Plus,
  UserCheck,
  Users,
  UserX,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useRef, useState, useTransition } from "react";
import { useAuth } from "@/components/auth-provider";
import { TeacherForm } from "@/components/teachers/teacher-form";
import { TeachersList } from "@/components/teachers/teachers-list";
import { AlertBanner } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { HeroPill, PageHero } from "@/components/ui/page-hero";
import { SegmentTile } from "@/components/ui/segment-tile";
import { ApiError, deactivateTeacher, deleteTeacher, listTeachers } from "@/lib/api";
import { useRosterArchive } from "@/lib/capabilities";
import { formatMoney } from "@/lib/money";

// ── Types ──────────────────────────────────────────────────────────────────────

type ModalState =
  | { kind: "closed" }
  | { kind: "new" }
  | { kind: "delete"; id: string; name: string; refused?: Refusal };

/** Why a teacher cannot be deleted for good: what they hold that is somebody else's record too. */
interface Refusal {
  /** Running groups still in their name. */
  groups: number;
  /** Group lessons they taught. */
  lessons: number;
}

function refusalOf(err: unknown): Refusal | null {
  if (!(err instanceof ApiError) || err.status !== 422) return null;
  const body = err.body as { code?: string; groups?: number; lessons?: number } | undefined;
  if (body?.code !== "teacher_has_group_lessons" && body?.code !== "teacher_has_records") return null;
  return { groups: body.groups ?? 0, lessons: body.lessons ?? 0 };
}

/**
 * The roster, cut three ways. Each tile is a saved view: the count and the rows below it come
 * from the same server filter, so they can never disagree.
 */
type SegmentKey = "total" | "active" | "inactive";

const SEGMENT_FILTERS: Record<SegmentKey, Record<string, string>> = {
  total: {},
  active: { status: "active" },
  inactive: { status: "inactive" },
};

interface Stats {
  total: number;
  active: number;
  inactive: number;
  avgRateMinor: number | null;
  currency: string;
}

// ── Component ──────────────────────────────────────────────────────────────────

/** The teachers container: roster, stats & modal flows, inside the authenticated shell. */
export function TeacherManager() {
  const t = useTranslations("teachers");
  const tArchive = useTranslations("rosterArchive");
  const archive = useRosterArchive();
  const locale = useLocale();
  const { can } = useAuth();
  const router = useRouter();

  const [modal, setModal] = useState<ModalState>({ kind: "closed" });
  const [refreshToken, setRefreshToken] = useState(0);
  const [stats, setStats] = useState<Stats | null>(null);
  const [alert, setAlert] = useState<{
    variant: "success" | "error";
    message: string;
  } | null>(null);

  function refresh() {
    setRefreshToken((n) => n + 1);
  }

  const [deleteBusy, setDeleteBusy] = useState(false);
  const [segment, setSegment] = useState<SegmentKey>("total");
  const [presetToken, setPresetToken] = useState(0);

  /** Clicking the active tile returns to the whole roster — a toggle, not a one-way trip. */
  function selectSegment(key: SegmentKey) {
    setSegment((prev) => (prev === key ? "total" : key));
    setPresetToken((n) => n + 1);
  }

  /**
   * Opening a workspace is a real navigation. Left bare it read as a dead click, so the row is
   * marked pending while React transitions, and the route is warmed on hover so most clicks land
   * on a page that has already loaded.
   */
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [, startNavigation] = useTransition();
  const prefetched = useRef<Set<string>>(new Set());

  function prefetchTeacher(id: string) {
    if (prefetched.current.has(id)) return;
    prefetched.current.add(id);
    router.prefetch(`/teachers/${id}`);
  }

  function openTeacher(id: string) {
    setPendingId(id);
    startNavigation(() => router.push(`/teachers/${id}`));
  }

  function showAlert(variant: "success" | "error", message: string) {
    setAlert({ variant, message });
    if (variant === "success") {
      setTimeout(() => setAlert(null), 4500);
    }
  }

  async function confirmDelete(id: string) {
    setDeleteBusy(true);
    try {
      await deleteTeacher(id);
      setModal({ kind: "closed" });
      refresh();
      showAlert("success", t("detail.deleted"));
    } catch (err) {
      const why = refusalOf(err);
      if (why !== null) {
        setModal((open) => (open.kind === "delete" ? { ...open, refused: why } : open));
        return;
      }
      setModal({ kind: "closed" });
      showAlert(
        "error",
        err instanceof ApiError
          ? t("detail.deleteFailed")
          : String(err),
      );
    } finally {
      setDeleteBusy(false);
    }
  }

  /** The way out of a refused delete: off the list, login closed, what they taught kept. */
  async function confirmDeactivate(id: string) {
    setDeleteBusy(true);
    try {
      await deactivateTeacher(id);
      setModal({ kind: "closed" });
      refresh();
      showAlert("success", t("detail.deactivated"));
    } catch (err) {
      setModal({ kind: "closed" });
      showAlert("error", err instanceof ApiError && err.status === 422 ? t("detail.deactivateBlocked") : t("detail.deleteFailed"));
    } finally {
      setDeleteBusy(false);
    }
  }

  useEffect(() => {
    void Promise.all([
      listTeachers({ pageSize: 1 }),
      listTeachers({ pageSize: 1, filter: { status: "inactive" } }),
      listTeachers({ pageSize: 100, filter: { status: "active" } }),
    ])
      .then(([all, inactive, active]) => {
        const rows = active.rows;
        // An hourly average: a salaried teacher has no hourly rate to average in. Without
        // teacher.set_pay the rates arrive redacted (null), so there is nothing to average.
        const hourly = rows.filter(
          (r): r is typeof r & { session_rate_minor: number } =>
            r.pay_type !== null && r.pay_type !== "FIXED" && r.session_rate_minor !== null,
        );
        const avg =
          hourly.length > 0
            ? Math.round(
                hourly.reduce((sum, r) => sum + r.session_rate_minor, 0) /
                  hourly.length,
              )
            : null;
        setStats({
          total: all.total,
          active: active.total,
          inactive: inactive.total,
          avgRateMinor: avg,
          currency: rows[0]?.currency ?? "EGP",
        });
      })
      .catch(() => {});
  }, [refreshToken]);

  const pct = (value: number | null) =>
    stats && stats.total > 0 && value !== null
      ? Math.round((value / stats.total) * 100)
      : null;

  return (
    <div className="space-y-5">
      <PageHero
        latticeId="teachers-hero-lattice"
        icon={GraduationCap}
        title={t("title")}
        subtitle={t("subtitle")}
        actions={
          <>
            {/* Average pay belongs beside the roster, not in a tile that filters nothing —
                it is a fact about the roster, not a slice of it. */}
            {stats?.avgRateMinor != null && (
              <HeroPill>
                <Banknote className="size-3.5" aria-hidden />
                {t("stat.avgRate")}{" "}
                {formatMoney(
                  { amount: stats.avgRateMinor, currency: stats.currency },
                  locale,
                )}
              </HeroPill>
            )}
            {can("teacher.create") && (
              <Button
                type="button"
                size="lg"
                onClick={() => setModal({ kind: "new" })}
                data-testid="new-teacher"
                className="gap-2 border-transparent bg-white px-4 text-emerald-800 shadow-md hover:bg-white/90"
              >
                <Plus className="size-4" aria-hidden />
                {t("new")}
              </Button>
            )}
          </>
        }
      />

      {/* ── Segment tiles ───────────────────────────────────────────────── */}
      <div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <SegmentTile
            testKey="total"
            icon={Users}
            label={t("stat.total")}
            hint={t("stat.totalSub")}
            value={stats?.total ?? null}
            share={null}
            tone="emerald"
            selected={segment === "total"}
            onSelect={() => selectSegment("total")}
          />
          <SegmentTile
            testKey="active"
            icon={UserCheck}
            label={t("stat.active")}
            hint={t("stat.activeSub")}
            value={stats?.active ?? null}
            share={pct(stats?.active ?? null)}
            tone="teal"
            selected={segment === "active"}
            onSelect={() => selectSegment("active")}
          />
          <SegmentTile
            testKey="inactive"
            icon={UserX}
            label={archive ? tArchive("tile") : t("stat.inactive")}
            hint={archive ? tArchive("tileSub") : t("stat.inactiveSub")}
            value={stats?.inactive ?? null}
            share={pct(stats?.inactive ?? null)}
            tone="slate"
            selected={segment === "inactive"}
            onSelect={() => selectSegment("inactive")}
          />
        </div>
        <p className="text-muted-foreground/80 mt-2 text-[11px]">
          {t("stat.filterHint")}
        </p>
      </div>

      {/* ── Alert ──────────────────────────────────────────────────────────── */}
      {alert && (
        <AlertBanner
          variant={alert.variant}
          message={alert.message}
          onDismiss={() => setAlert(null)}
        />
      )}

      {/* ── Roster ─────────────────────────────────────────────────────────── */}
      <TeachersList
        refreshToken={refreshToken}
        filterPreset={{ values: SEGMENT_FILTERS[segment], token: presetToken }}
        pendingRowId={pendingId}
        onPrefetch={prefetchTeacher}
        onNew={() => setModal({ kind: "new" })}
        onOpen={(id) => openTeacher(id)}
        onDelete={(id, name) => setModal({ kind: "delete", id, name })}
        onRosterChanged={(_, message) => {
          refresh();
          showAlert("success", message);
        }}
      />

      {/* ── Create teacher modal ────────────────────────────────────────────── */}
      <Modal
        open={modal.kind === "new"}
        onClose={() => setModal({ kind: "closed" })}
        title={t("new")}
        size="md"
      >
        <TeacherForm
          onCancel={() => setModal({ kind: "closed" })}
          onCreated={(id) => {
            setModal({ kind: "closed" });
            router.push(`/teachers/${id}`);
          }}
        />
      </Modal>

      {/* ── Delete (permanent) confirmation modal ───────────────────────────── */}
      <Modal
        open={modal.kind === "delete"}
        onClose={() => setModal({ kind: "closed" })}
        title={modal.kind === "delete" && modal.refused ? t("detail.cannotDelete") : t("detail.delete")}
        size="sm"
      >
        {modal.kind === "delete" && modal.refused && (
          <div className="space-y-4" data-testid="delete-teacher-refused">
            <p className="text-sm font-medium">{modal.name}</p>
            <p className="text-sm text-muted-foreground">
              {modal.refused.groups > 0
                ? t("detail.leadsGroupsBody", { count: modal.refused.groups })
                : modal.refused.lessons > 0
                  ? t("detail.groupLessonsBody", { count: modal.refused.lessons })
                  : t("detail.recordsBody")}
            </p>
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={deleteBusy}
                onClick={() => setModal({ kind: "closed" })}
              >
                {t("detail.deactivateCancel")}
              </Button>
              {/* Running groups with no teacher at their head would be worse than the delete. */}
              {modal.refused.groups === 0 && (
                <Button
                  type="button"
                  size="sm"
                  disabled={deleteBusy}
                  data-testid="deactivate-teacher-instead"
                  onClick={() => void confirmDeactivate(modal.id)}
                >
                  {t("detail.deactivate")}
                </Button>
              )}
            </div>
          </div>
        )}
        {modal.kind === "delete" && !modal.refused && (
          <div className="space-y-4">
            <p className="text-sm text-muted-foreground">
              {t("detail.deleteConfirmBody")}
            </p>
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={deleteBusy}
                onClick={() => setModal({ kind: "closed" })}
              >
                {t("detail.deactivateCancel")}
              </Button>
              <Button
                type="button"
                variant="destructive"
                size="sm"
                disabled={deleteBusy}
                className="gap-1.5"
                data-testid="confirm-delete-teacher"
                onClick={() => void confirmDelete(modal.id)}
              >
                {deleteBusy && (
                  <span className="size-3.5 animate-spin rounded-full border border-current border-t-transparent" />
                )}
                {t("detail.deleteYes")}
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
