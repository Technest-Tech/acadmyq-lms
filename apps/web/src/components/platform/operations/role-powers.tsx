"use client";

import { Lock } from "lucide-react";
import { useTranslations } from "next-intl";
import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import { useToast } from "@/components/ui/toast";
import { getRoles, setRolePermissions, type RoleCatalog } from "@/lib/api";
import { PfFormDialog } from "../form-dialog";
import { PfEmpty, PfPanel, PfQuery } from "../parts";

/** The built-in roles whose powers are the platform's to set; an academy makes its own beside them. */
const ROLES = ["SUPER_ADMIN", "ACADEMY_OWNER", "TEACHER"] as const;
type Role = (typeof ROLES)[number];
type Powers = Record<string, ReadonlySet<string>>;

const powersOf = (catalog: RoleCatalog): Powers => Object.fromEntries(catalog.roles.map((one) => [one.role, new Set(one.permissions)]));
const same = (a: ReadonlySet<string>, b: ReadonlySet<string>) => a.size === b.size && [...a].every((code) => b.has(code));

/** «صلاحيات الأدوار»: each power, in words, and which role has it. Kept only when «حفظ» says so, and confirmed first. */
export function RolePowers() {
  const t = useTranslations("platform.operations.powers");
  const tPanel = useTranslations("platform");
  const tForm = useTranslations("platform.form");
  const tPower = useTranslations("permissions");
  const tRole = useTranslations("roleEditor.role");
  const toast = useToast();
  const [catalog, setCatalog] = useState<RoleCatalog | null>(null);
  const [failed, setFailed] = useState(false);
  const [held, setHeld] = useState<Powers>({});
  const [query, setQuery] = useState("");
  const [asking, setAsking] = useState(false);

  const read = useCallback(async () => {
    try {
      const answer = await getRoles();
      setCatalog(answer);
      setHeld(powersOf(answer));
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, []);
  useEffect(() => {
    void read();
  }, [read]);

  const changed = useMemo(() => {
    if (catalog === null) return [];
    const stored = powersOf(catalog);
    return ROLES.filter((role) => stored[role] !== undefined && !same(stored[role], held[role] ?? new Set()));
  }, [catalog, held]);

  const nameOf = (code: string) => {
    const key = `items.${code.replaceAll(".", "_")}.label`;
    return tPower.has(key) ? tPower(key) : code;
  };
  const groups = useMemo(() => {
    const byArea = new Map<string, string[]>();
    for (const code of catalog?.catalog ?? []) {
      const area = code.split(".")[0] ?? code;
      byArea.set(area, [...(byArea.get(area) ?? []), code]);
    }
    return [...byArea];
  }, [catalog]);
  const asked = query.trim().toLowerCase();
  const areaName = (area: string) => (tPower.has(`groups.${area}`) ? tPower(`groups.${area}`) : area);
  const shown = groups
    .map(([area, codes]) => [area, asked === "" || areaName(area).toLowerCase().includes(asked) ? codes : codes.filter((code) => `${nameOf(code)} ${code}`.toLowerCase().includes(asked))] as const)
    .filter(([, codes]) => codes.length > 0);

  // Taking these from the platform's own role would lock the company out of its panel.
  const locked = (role: Role, code: string) => role === "SUPER_ADMIN" && catalog?.lockoutCritical.includes(code) === true;
  const flip = (role: Role, code: string) =>
    setHeld((prev) => {
      const next = new Set(prev[role]);
      if (!next.delete(code)) next.add(code);
      return { ...prev, [role]: next };
    });

  return (
    <div data-testid="role-powers">
      <PfPanel title={t("title")}>
        {catalog === null ? (
          <PfEmpty title={failed ? t("unread") : tPanel("loading")} />
        ) : (
          <>
            <div className="pf-tools">
              <PfQuery value={query} onChange={setQuery} placeholder={t("search")} data-testid="powers-search" />
            </div>
            {shown.length === 0 ? (
              <PfEmpty title={tPanel("none")} />
            ) : (
              <div className="pf-scroll pf-powers">
                <table>
                  <thead>
                    <tr>
                      <th>{t("power")}</th>
                      {ROLES.map((role) => (
                        <th key={role}>{tRole(role)}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {shown.map(([area, codes]) => (
                      <Fragment key={area}>
                        <tr className="pf-powers-area">
                          <th colSpan={ROLES.length + 1} scope="colgroup">
                            {areaName(area)}
                          </th>
                        </tr>
                        {codes.map((code) => (
                          <tr key={code} data-power={code}>
                            <td title={code}>{nameOf(code)}</td>
                            {ROLES.map((role) => (
                              <td key={role} data-col={tRole(role)}>
                                {locked(role, code) ? (
                                  <span title={t("locked")}>
                                    <Lock size={15} aria-label={t("locked")} />
                                  </span>
                                ) : (
                                  <input
                                    type="checkbox"
                                    checked={held[role]?.has(code) ?? false}
                                    onChange={() => flip(role, code)}
                                    aria-label={`${nameOf(code)} · ${tRole(role)}`}
                                    data-testid={`grant-${role}-${code}`}
                                  />
                                )}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </Fragment>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}
      </PfPanel>
      {changed.length > 0 && (
        <div className="pf-savebar" data-testid="powers-dirty">
          <span>{t("dirty", { roles: changed.map((role) => tRole(role)).join(tPanel("task.comma")) })}</span>
          <button type="button" className="pf-btn" onClick={() => catalog !== null && setHeld(powersOf(catalog))}>
            {t("undo")}
          </button>
          <button type="button" className="pf-btn pf-primary" onClick={() => setAsking(true)} data-testid="powers-save">
            {t("save")}
          </button>
        </div>
      )}
      {asking && (
        <PfFormDialog
          title={t("confirm")}
          explain={t("confirmExplain", { roles: changed.map((role) => tRole(role)).join(tPanel("task.comma")) })}
          submit={t("apply")}
          onClose={() => setAsking(false)}
          onSubmit={async () => {
            try {
              for (const role of changed) await setRolePermissions(role, [...(held[role] ?? [])]);
            } catch (e) {
              // One role may have been kept before the next was refused: show what the server now has.
              await read();
              throw e instanceof Error ? e : new Error(tForm("failed"));
            }
            toast.success(t("saved"));
            await read();
          }}
        />
      )}
    </div>
  );
}
