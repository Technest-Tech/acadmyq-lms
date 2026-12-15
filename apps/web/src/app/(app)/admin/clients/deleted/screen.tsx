"use client";

import { ArchiveRestore, ChevronRight, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";
import { AdminPageHeader } from "@/components/admin/page-header";
import { TableCard, Th, TR_HEAD } from "@/components/admin/table";
import { useAuth } from "@/components/auth-provider";
import { ClientAvatar } from "@/components/clients/client-header";
import { fmtDate } from "@/components/clients/client-summary";
import { AlertBanner } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { useToast } from "@/components/ui/toast";
import { ApiError, listDeletedClients, restoreClient, type ClientDirectoryEntry } from "@/lib/api";
import { formatNumber } from "@/lib/money";

/**
 * /admin/clients/deleted — the clients that were deleted and can come back. A deleted client is in
 * no other list: it is closed (nobody signs in, nothing runs for it) and every row it had is kept.
 * Restore puts it back on the roster where it stood. A row opens the client's own page, where its
 * data can be looked at and — in Settings — wiped for good.
 */
export function DeletedClientsScreen() {
  const t = useTranslations("clients.trash");
  const ts = useTranslations("clients");
  const locale = useLocale();
  const router = useRouter();
  const toast = useToast();
  const { can } = useAuth();

  const [clients, setClients] = useState<ClientDirectoryEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [restoring, setRestoring] = useState<ClientDirectoryEntry | null>(null);
  const [busy, setBusy] = useState(false);
  // Stable on purpose: Modal re-runs its focus trap whenever onClose changes.
  const close = useCallback(() => setRestoring(null), []);

  const load = useCallback(async () => {
    try {
      setClients((await listDeletedClients()).clients);
      setError(null);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : String(e));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const restore = async () => {
    if (restoring === null || busy) return;
    setBusy(true);
    try {
      await restoreClient(restoring.id);
      toast.success(t("restored", { name: restoring.name }));
      setRestoring(null);
      await load();
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5" data-testid="deleted-clients-screen">
      <AdminPageHeader title={t("listTitle")} subtitle={t("listSubtitle")} backHref="/admin/clients" backLabel={ts("title")} />

      {error !== null && <AlertBanner variant="error" message={error} />}

      <TableCard testId="deleted-clients-table">
        <table className="w-full text-sm">
          <thead>
            <tr className={TR_HEAD}>
              <Th>{t("columns.client")}</Th>
              <Th className="hidden md:table-cell">{t("columns.size")}</Th>
              <Th className="hidden sm:table-cell">{t("columns.deleted")}</Th>
              <Th />
            </tr>
          </thead>
          <tbody>
            {clients === null ? (
              [0, 1].map((k) => (
                <tr key={k} className="border-b last:border-b-0">
                  <td colSpan={4} className="px-4 py-3">
                    <div className="bg-muted h-11 animate-pulse rounded-xl" />
                  </td>
                </tr>
              ))
            ) : clients.length === 0 ? (
              <tr>
                <td colSpan={4} className="text-muted-foreground px-4 py-14 text-center">
                  <Trash2 className="mx-auto mb-2 size-7 opacity-40" aria-hidden />
                  {t("empty")}
                </td>
              </tr>
            ) : (
              clients.map((c) => {
                const when = c.deleted_by_name
                  ? t("deletedOnBy", { date: fmtDate(c.deleted_at, locale), name: c.deleted_by_name })
                  : t("deletedOn", { date: fmtDate(c.deleted_at, locale) });
                return (
                  <tr
                    key={c.id}
                    data-testid={`deleted-client-row-${c.id}`}
                    onClick={() => router.push(`/admin/clients/${c.id}`)}
                    className="hover:bg-muted/50 group cursor-pointer border-b transition-colors last:border-b-0"
                  >
                    <td className="px-4 py-3.5">
                      <div className="flex min-w-0 items-center gap-3">
                        <ClientAvatar name={c.name} logoUrl={null} className="size-11" />
                        <div className="min-w-0">
                          <p className="truncate font-bold">
                            <bdi>{c.name}</bdi>
                          </p>
                          <p className="text-muted-foreground truncate text-xs">
                            {ts(`type.${c.client_type}`)}
                            {c.status_before_delete ? <> · {t("was", { status: ts(`status.${c.status_before_delete}`) })}</> : null}
                          </p>
                          {/* On a phone the two hidden columns fold under the name. */}
                          <p className="text-muted-foreground mt-0.5 truncate text-xs sm:hidden">{when}</p>
                        </div>
                      </div>
                    </td>
                    <td className="text-muted-foreground hidden px-4 py-3.5 text-xs md:table-cell">
                      {t("size", {
                        students: formatNumber(c.student_count, locale),
                        teachers: formatNumber(c.teacher_count, locale),
                      })}
                    </td>
                    <td className="text-muted-foreground hidden px-4 py-3.5 text-xs sm:table-cell">{when}</td>
                    <td className="px-3 py-3.5">
                      <div className="flex items-center justify-end gap-2">
                        {can("academy.delete") && (
                          <Button
                            size="sm"
                            variant="outline"
                            className="bg-card"
                            onClick={(e) => {
                              e.stopPropagation();
                              setRestoring(c);
                            }}
                            data-testid={`deleted-client-restore-${c.id}`}
                          >
                            <ArchiveRestore className="size-4" aria-hidden />
                            {t("restore")}
                          </Button>
                        )}
                        <ChevronRight
                          className="text-muted-foreground/50 group-hover:text-foreground hidden size-5 transition-colors sm:block rtl:rotate-180"
                          aria-hidden
                        />
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </TableCard>

      <Modal open={restoring !== null} onClose={close} title={t("restoreTitle", { name: restoring?.name ?? "" })} size="sm">
        <div className="space-y-4">
          <p className="text-muted-foreground text-sm leading-relaxed">{t("restoreBody")}</p>
          <div className="flex justify-end gap-2">
            <Button variant="outline" size="sm" onClick={close} disabled={busy}>
              {ts("subs.cancel")}
            </Button>
            <Button size="sm" disabled={busy} onClick={() => void restore()} data-testid="deleted-client-restore-confirm">
              {busy && <span className="size-3.5 animate-spin rounded-full border border-current border-t-transparent" />}
              {t("restore")}
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
