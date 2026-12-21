"use client";

import { BellRing, Check, Plus, Send, Trash2, UsersRound } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import {
  ApiError,
  listSalesGroups,
  organiseSales,
  sendSalesReminder,
  type SalesDepartment,
  type SalesGroup,
  type SalesReminders,
  type SalesWorkspace,
} from "@/lib/api";
import styles from "./workspace.module.css";

type Section = Required<SalesDepartment>;
const CODE = /^[a-z0-9_-]{1,40}$/;

/**
 * The manager's set-up of the desk: the sales sections (who is in each, and its WhatsApp group)
 * and the reminder the academy's number sends those groups. One save for both, because a section's
 * group is where its reminder goes.
 */
export function TeamSettings({
  workspace,
  onSaved,
}: {
  workspace: SalesWorkspace;
  onSaved: () => void;
}) {
  const t = useTranslations("crm.work");
  const [sections, setSections] = useState<Section[]>(() =>
    (workspace.departments ?? []).map((d) => ({
      code: d.code,
      name: d.name,
      members: d.members ?? [],
      group_jid: d.group_jid ?? null,
      group_name: d.group_name ?? null,
      commission_minor: d.commission_minor ?? null,
    })),
  );
  // Leads in no section pay this; each section carries its own figure.
  const [commission, setCommission] = useState<number | null>(
    workspace.commission_minor || null,
  );
  const [reminders, setReminders] = useState<SalesReminders>(
    () =>
      workspace.reminders ?? {
        enabled: false,
        times: ["09:00", "14:00", "19:00"],
        group_jid: null,
        group_name: null,
      },
  );
  const [groups, setGroups] = useState<SalesGroup[] | null>(null);
  const [groupsError, setGroupsError] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  // What is saved on the server: "send now" reads that, not what is still being typed.
  const [dirty, setDirty] = useState(false);

  useEffect(() => {
    let live = true;
    void listSalesGroups()
      .then((r) => {
        if (live) setGroups(r.groups);
      })
      .catch((e) => {
        if (!live) return;
        setGroups([]);
        setGroupsError(
          e instanceof ApiError && e.status === 409
            ? t("reminders.notConnected")
            : t("reminders.groupsFailed"),
        );
      });
    return () => {
      live = false;
    };
  }, [t]);

  function edit(index: number, patch: Partial<Section>) {
    setDirty(true);
    setSections((list) =>
      list.map((s, i) => (i === index ? { ...s, ...patch } : s)),
    );
  }
  function remind(patch: Partial<SalesReminders>) {
    setDirty(true);
    setReminders((r) => ({ ...r, ...patch }));
  }

  /** A group picker that keeps the saved group even while the list is loading or unavailable. */
  function groupSelect(
    label: string,
    jid: string | null,
    name: string | null,
    onPick: (jid: string | null, name: string | null) => void,
  ) {
    const known = groups ?? [];
    const options =
      jid && !known.some((g) => g.id === jid)
        ? [{ id: jid, subject: name || jid, size: 0 }, ...known]
        : known;
    return (
      <label>
        {label}
        <select
          aria-label={label}
          value={jid ?? ""}
          onChange={(e) => {
            const picked = options.find((g) => g.id === e.target.value);
            onPick(picked?.id ?? null, picked?.subject ?? null);
          }}
        >
          <option value="">
            {groups === null
              ? t("reminders.loadingGroups")
              : t("sections.noGroup")}
          </option>
          {options.map((g) => (
            <option key={g.id} value={g.id}>
              {g.subject || g.id}
            </option>
          ))}
        </select>
      </label>
    );
  }

  /** A money field typed in whole units and kept in minor units; empty = no commission. */
  function amount(
    label: string,
    minor: number | null,
    onChange: (minor: number | null) => void,
  ) {
    return (
      <label>
        {label}
        <input
          dir="ltr"
          type="number"
          inputMode="decimal"
          min="0"
          step="0.01"
          aria-label={label}
          value={minor ? String(minor / 100) : ""}
          placeholder="0"
          onChange={(e) => {
            const value = Math.round(Number(e.target.value) * 100);
            onChange(value > 0 ? value : null);
          }}
        />
      </label>
    );
  }

  async function save() {
    const codes = sections.map((s) => s.code.trim().toLowerCase());
    if (
      sections.some((s) => !s.name.trim()) ||
      codes.some((c) => !CODE.test(c)) ||
      new Set(codes).size !== codes.length
    ) {
      setError(t("sections.invalid"));
      return;
    }
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await organiseSales({
        departments: sections.map((s, i) => ({
          ...s,
          code: codes[i] ?? s.code,
        })),
        reminders: { ...reminders, times: reminders.times.filter(Boolean) },
        commission_minor: commission,
      });
      setDirty(false);
      onSaved();
    } catch {
      setError(t("error"));
    } finally {
      setBusy(false);
    }
  }

  async function sendNow() {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const r = await sendSalesReminder();
      if (r.sent > 0)
        setNotice(t("reminders.sent", { groups: r.groups, leads: r.leads }));
      else if (r.error === "no_group") setError(t("reminders.noGroup"));
      else if (r.error === "not_connected")
        setError(t("reminders.notConnected"));
      else if (r.error) setError(t("error"));
      else setNotice(t("reminders.nothing"));
    } catch {
      setError(t("error"));
    } finally {
      setBusy(false);
    }
  }

  const team = Object.entries(workspace.team);
  return (
    <div className={styles.form}>
      <h3 className={styles.setupTitle}>
        <BellRing size={18} />
        {t("reminders.title")}
      </h3>
      <p>{t("reminders.hint")}</p>
      {groupsError && (
        <p role="alert" className="text-destructive">
          {groupsError}
        </p>
      )}
      <label className={styles.check}>
        <input
          type="checkbox"
          checked={reminders.enabled}
          onChange={(e) => remind({ enabled: e.target.checked })}
        />
        {t("reminders.enable")}
      </label>
      <div>
        <span className="text-sm font-bold">{t("reminders.times")}</span>
        <div className={styles.times}>
          {reminders.times.map((time, i) => (
            <span key={i}>
              <input
                type="time"
                dir="ltr"
                aria-label={t("reminders.times")}
                value={time}
                onChange={(e) =>
                  remind({
                    times: reminders.times.map((x, j) =>
                      j === i ? e.target.value : x,
                    ),
                  })
                }
              />
              <button
                type="button"
                aria-label={t("reminders.removeTime")}
                title={t("reminders.removeTime")}
                onClick={() =>
                  remind({ times: reminders.times.filter((_, j) => j !== i) })
                }
              >
                <Trash2 size={16} />
              </button>
            </span>
          ))}
          {reminders.times.length < 6 && (
            <button
              type="button"
              className={styles.secondary}
              onClick={() => remind({ times: [...reminders.times, "12:00"] })}
            >
              <Plus size={16} />
              {t("reminders.addTime")}
            </button>
          )}
        </div>
        <small>{t("clockShort")}</small>
      </div>
      {groupSelect(
        t(
          sections.length
            ? "reminders.generalWithSections"
            : "reminders.general",
        ),
        reminders.group_jid,
        reminders.group_name,
        (group_jid, group_name) => remind({ group_jid, group_name }),
      )}

      <h3 className={styles.setupTitle}>
        <UsersRound size={18} />
        {t("sections.title")}
      </h3>
      <p>{t("sections.hint")}</p>
      {sections.map((section, index) => (
        <fieldset key={index} className={styles.section}>
          <div className="grid grid-cols-[minmax(0,1fr)_6.5rem] gap-2">
            <label>
              {t("sections.name")}
              <input
                value={section.name}
                maxLength={80}
                placeholder={t("sections.namePlaceholder")}
                onChange={(e) => edit(index, { name: e.target.value })}
              />
            </label>
            <label>
              {t("sections.code")}
              <input
                dir="ltr"
                value={section.code}
                maxLength={40}
                placeholder="fr"
                list="crm-section-codes"
                onChange={(e) => edit(index, { code: e.target.value })}
              />
            </label>
          </div>
          <small>{t("sections.codeHint")}</small>
          <div>
            <span className="text-sm font-bold">{t("sections.members")}</span>
            <div className={styles.people}>
              {team.map(([id, name]) => (
                <label key={id} className={styles.check}>
                  <input
                    type="checkbox"
                    checked={section.members.includes(id)}
                    onChange={(e) =>
                      edit(index, {
                        members: e.target.checked
                          ? [...section.members, id]
                          : section.members.filter((m) => m !== id),
                      })
                    }
                  />
                  {name}
                </label>
              ))}
            </div>
          </div>
          {amount(
            t("commission.perSection"),
            section.commission_minor,
            (commission_minor) => edit(index, { commission_minor }),
          )}
          {groupSelect(
            t("sections.group"),
            section.group_jid,
            section.group_name,
            (group_jid, group_name) => edit(index, { group_jid, group_name }),
          )}
          <button
            type="button"
            className={styles.dropSection}
            onClick={() => {
              setDirty(true);
              setSections((list) => list.filter((_, i) => i !== index));
            }}
          >
            <Trash2 size={15} />
            {t("sections.remove")}
          </button>
        </fieldset>
      ))}
      {amount(
        t(sections.length ? "commission.general" : "commission.all"),
        commission,
        (value) => {
          setDirty(true);
          setCommission(value);
        },
      )}
      <small>{t("commission.settingHint")}</small>
      <datalist id="crm-section-codes">
        <option value="fr" />
        <option value="en" />
        <option value="ar" />
      </datalist>
      {sections.length < 12 && (
        <button
          type="button"
          className={styles.secondary}
          onClick={() => {
            setDirty(true);
            setSections((list) => [
              ...list,
              {
                code: "",
                name: "",
                members: [],
                group_jid: null,
                group_name: null,
                commission_minor: null,
              },
            ]);
          }}
        >
          <Plus size={17} />
          {t("sections.add")}
        </button>
      )}

      {error && (
        <p role="alert" className="text-destructive text-sm">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className={styles.notice}>
          {notice}
        </p>
      )}
      <button
        type="button"
        className={styles.primary}
        disabled={busy}
        onClick={() => void save()}
      >
        <Check size={18} />
        {t("saveChanges")}
      </button>
      <button
        type="button"
        className={styles.secondary}
        disabled={busy || dirty}
        title={dirty ? t("reminders.saveFirst") : undefined}
        onClick={() => void sendNow()}
      >
        <Send size={17} />
        {t("reminders.sendNow")}
      </button>
      {dirty && <small>{t("reminders.saveFirst")}</small>}
    </div>
  );
}
