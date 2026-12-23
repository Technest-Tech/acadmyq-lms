"use client";

import { KeyRound, Plus, UserCheck, UserX } from "lucide-react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";
import { clientTabHref } from "@/components/clients/client-summary";
import { useToast } from "@/components/ui/toast";
import { deactivateUser, getPlatformUser, reactivateUser, resetUserPassword, setUserRole, type AssignableRole, type PlatformUser, type PlatformUserDetail, type PlatformUserRole } from "@/lib/api";
import { roleLabel } from "@/lib/roles";
import { longDay } from "../format";
import { PfFormDialog } from "../form-dialog";
import { PfDetail, PfDialog, PfTag } from "../parts";
import { usePlatformData } from "../platform-data";

/** The roles the platform may hand out inside an academy: never its own. */
const GIVEN: readonly AssignableRole[] = ["ACADEMY_OWNER", "SUPERVISOR", "TEACHER", "STAFF"];
type Asking = { act: "reset" | "stop" | "start" | "give" } | { act: "take"; role: PlatformUserRole };

/** One login from the side: who it is, what it may do and where, and what the platform does about it. */
export function UserDrawer({ user, onClose, onChanged }: { user: PlatformUser; onClose: () => void; onChanged: () => void }) {
  const t = useTranslations("platform.operations.users");
  const tPanel = useTranslations("platform");
  const tRole = useTranslations("platformUsers.role");
  const locale = useLocale();
  const toast = useToast();
  const { sources } = usePlatformData();
  const [detail, setDetail] = useState<PlatformUserDetail | null>(null);
  const [failed, setFailed] = useState(false);
  const [asking, setAsking] = useState<Asking | null>(null);
  const { id } = user;

  const read = useCallback(async () => {
    try {
      setDetail((await getPlatformUser(id)).user);
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, [id]);
  useEffect(() => {
    void read();
  }, [read]);

  const now = detail ?? user;
  const done = async (words: string) => {
    toast.success(words);
    await read();
    onChanged();
  };
  const act = async (values: Record<string, string>) => {
    switch (asking?.act) {
      case "reset":
        // The answer says whether the mail really went.
        if (!(await resetUserPassword(id)).sent) throw new Error(t("notSent"));
        return done(t("sent"));
      case "stop":
        await deactivateUser(id);
        return done(t("stoppedNow"));
      case "start":
        await reactivateUser(id);
        return done(t("startedNow"));
      case "give":
        await setUserRole(id, { academy_id: values.space ?? "", role: values.role as AssignableRole, grant: true });
        return done(t("given"));
      case "take":
        await setUserRole(id, { academy_id: asking.role.academy_id ?? "", role: asking.role.role as AssignableRole, grant: false });
        return done(t("taken"));
    }
  };

  return (
    <PfDialog title={now.full_name} drawer onClose={onClose} data-testid="user-drawer">
      <div className="pf-pad">
        <PfDetail label={t("email")}>
          <span dir="ltr">{now.email}</span>
        </PfDetail>
        <PfDetail label={t("column.phone")}>{now.phone === null ? "—" : <span dir="ltr">{now.phone}</span>}</PfDetail>
        <PfDetail
          label={t("column.space")}
          action={
            now.academy_id !== null && (
              <Link href={clientTabHref(now.academy_id, "overview")} className="pf-btn">
                {t("file")}
              </Link>
            )
          }
        >
          {now.academy_name ?? t("platform")}
        </PfDetail>
        <PfDetail label={t("column.state")}>
          <PfTag tone={now.is_active ? "green" : "gray"}>{t(now.is_active ? "active" : "stopped")}</PfTag>
        </PfDetail>
        <PfDetail label={t("since")}>{longDay(now.created_at, locale)}</PfDetail>

        <div className="pf-group">{t("roles")}</div>
        {detail === null && (failed ? <p className="pf-warn">{t("unread")}</p> : tPanel("loading"))}
        {detail?.roles.length === 0 && <p className="pf-explain">{t("noRoles")}</p>}
        {detail?.roles.map((role) => (
          <PfDetail
            key={`${role.academy_id}:${role.role}`}
            label={roleLabel(tRole, role.role)}
            hint={role.academy_name ?? undefined}
            data-testid={`role-${role.role}`}
            action={
              // The platform's own role is not taken from here, and a role an academy made is the academy's to take.
              (GIVEN as readonly string[]).includes(role.role) && role.academy_id !== null ? (
                <button type="button" className="pf-btn" onClick={() => setAsking({ act: "take", role })}>
                  {t("take")}
                </button>
              ) : undefined
            }
          />
        ))}
      </div>
      <div className="pf-foot">
        <button type="button" className="pf-btn" onClick={() => setAsking({ act: "give" })} data-testid="user-give">
          <Plus size={17} aria-hidden />
          {t("give")}
        </button>
        <button type="button" className="pf-btn" onClick={() => setAsking({ act: "reset" })} data-testid="user-reset">
          <KeyRound size={17} aria-hidden />
          {t("reset")}
        </button>
        {now.academy_id !== null &&
          (now.is_active ? (
            <button type="button" className="pf-btn pf-danger" onClick={() => setAsking({ act: "stop" })} data-testid="user-stop">
              <UserX size={17} aria-hidden />
              {t("stop")}
            </button>
          ) : (
            <button type="button" className="pf-btn" onClick={() => setAsking({ act: "start" })} data-testid="user-start">
              <UserCheck size={17} aria-hidden />
              {t("start")}
            </button>
          ))}
      </div>
      {asking !== null && (
        <PfFormDialog
          title={t(`ask.${asking.act}.title`)}
          explain={t(`ask.${asking.act}.explain`, { name: now.full_name, role: asking.act === "take" ? roleLabel(tRole, asking.role.role) : "", space: asking.act === "take" ? (asking.role.academy_name ?? "") : "" })}
          fields={
            asking.act === "give"
              ? [
                  { name: "space", label: t("column.space"), type: "select", options: sources.clients.map((client) => ({ value: client.id, label: client.name })), value: now.academy_id ?? sources.clients[0]?.id ?? "" },
                  { name: "role", label: t("column.role"), type: "select", options: GIVEN.map((role) => ({ value: role, label: roleLabel(tRole, role) })), value: "TEACHER" },
                ]
              : []
          }
          submit={t(`ask.${asking.act}.do`)}
          back={asking.act === "take" ? tPanel("back") : undefined}
          danger={asking.act === "stop" || asking.act === "take"}
          onClose={() => setAsking(null)}
          onSubmit={act}
        />
      )}
    </PfDialog>
  );
}
