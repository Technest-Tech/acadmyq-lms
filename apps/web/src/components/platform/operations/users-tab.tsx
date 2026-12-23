"use client";

import { useTranslations } from "next-intl";
import { useCallback, useEffect, useRef, useState } from "react";
import { listPlatformUsers, type AppRole, type PlatformUser, type PlatformUserResult } from "@/lib/api";
import { roleLabel, SYSTEM_ROLES } from "@/lib/roles";
import { PfEmpty, PfPanel, PfQuery, PfSelect, PfTag } from "../parts";
import { usePlatformData } from "../platform-data";
import { PfTable, type PfColumn } from "../table";
import { UserDrawer } from "./user-drawer";

const PAGE = 10;
const TYPING_MS = 300;

/** «المستخدمون»: everyone with a login anywhere on the platform. The server searches and pages: there are thousands. */
export function UsersTab({
  address,
  onAddress,
}: {
  address: { q: string; client: string; role: string; state: string; page: string };
  onAddress: (patch: Partial<{ q: string; client: string; role: string; state: string; page: string }>) => void;
}) {
  const t = useTranslations("platform.operations.users");
  const tPanel = useTranslations("platform");
  const tRole = useTranslations("platformUsers.role");
  const { sources, now } = usePlatformData();
  const [result, setResult] = useState<PlatformUserResult | null>(null);
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState<PlatformUser | null>(null);
  const [asked, setAsked] = useState(address.q);
  const page = Math.max(1, Number.parseInt(address.page, 10) || 1);
  const role = (SYSTEM_ROLES as readonly string[]).includes(address.role) ? (address.role as AppRole) : undefined;
  const state = address.state === "on" || address.state === "off" ? address.state : "";

  useEffect(() => {
    const id = setTimeout(() => setAsked(address.q.trim()), TYPING_MS);
    return () => clearTimeout(id);
  }, [address.q]);

  // An answer to an older question, arriving late, must not replace the one on the screen.
  const turn = useRef(0);
  const read = useCallback(async () => {
    const mine = ++turn.current;
    try {
      const answer = await listPlatformUsers({ search: asked || undefined, academy: address.client || undefined, role, active: state === "" ? undefined : state === "on", page, pageSize: PAGE });
      if (mine !== turn.current) return;
      setResult(answer);
      setFailed(false);
    } catch {
      if (mine === turn.current) setFailed(true);
    }
  }, [asked, address.client, role, state, page]);
  useEffect(() => {
    void read();
  }, [read, now]);

  const columns: PfColumn<PlatformUser>[] = [
    {
      key: "name",
      label: t("column.name"),
      cell: (user) => (
        <span className="pf-person">
          <span>
            <b>{user.full_name}</b>
            <small>{user.email}</small>
          </span>
        </span>
      ),
    },
    { key: "space", label: t("column.space"), cell: (user) => user.academy_name ?? t("platform") },
    { key: "phone", label: t("column.phone"), cell: (user) => (user.phone === null ? "—" : <span dir="ltr">{user.phone}</span>) },
    { key: "role", label: t("column.role"), cell: (user) => (user.roles.length === 0 ? "—" : user.roles.map((one) => roleLabel(tRole, one)).join(tPanel("task.comma"))) },
    { key: "state", label: t("column.state"), cell: (user) => <PfTag tone={user.is_active ? "green" : "gray"}>{t(user.is_active ? "active" : "stopped")}</PfTag> },
  ];

  return (
    <PfPanel data-testid="users">
      <div className="pf-tools">
        <PfQuery value={address.q} onChange={(q) => onAddress({ q, page: "" })} placeholder={t("search")} data-testid="users-search" />
        <PfSelect aria-label={t("column.space")} value={address.client} onChange={(e) => onAddress({ client: e.target.value, page: "" })} data-testid="users-client">
          <option value="">{t("allSpaces")}</option>
          {sources.clients.map((client) => (
            <option key={client.id} value={client.id}>
              {client.name}
            </option>
          ))}
        </PfSelect>
        <PfSelect aria-label={t("column.role")} value={role ?? ""} onChange={(e) => onAddress({ role: e.target.value, page: "" })} data-testid="users-role">
          <option value="">{t("allRoles")}</option>
          {SYSTEM_ROLES.map((one) => (
            <option key={one} value={one}>
              {roleLabel(tRole, one)}
            </option>
          ))}
        </PfSelect>
        <PfSelect aria-label={t("column.state")} value={state} onChange={(e) => onAddress({ state: e.target.value, page: "" })} data-testid="users-state">
          <option value="">{t("allStates")}</option>
          <option value="on">{t("active")}</option>
          <option value="off">{t("stopped")}</option>
        </PfSelect>
      </div>
      {result === null ? (
        <PfEmpty title={failed ? t("unread") : tPanel("loading")} />
      ) : (
        <>
          {failed && <p className="pf-warn pf-inset">{t("unread")}</p>}
          <PfTable
            columns={columns}
            rows={result.rows}
            total={result.total}
            rowKey={(user) => user.id}
            onOpen={setOpen}
            limit={PAGE}
            page={page - 1}
            onPage={(next) => onAddress({ page: next === 0 ? "" : String(next + 1) })}
            data-testid="users-table"
          />
        </>
      )}
      {open !== null && <UserDrawer user={open} onClose={() => setOpen(null)} onChanged={() => void read()} />}
    </PfPanel>
  );
}
