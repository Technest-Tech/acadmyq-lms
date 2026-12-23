"use client";

import { UserPlus } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useMemo, useState } from "react";
import { useToast } from "@/components/ui/toast";
import { changeMember, paySalary, setTeamMode, undoSalary } from "@/lib/company-api";
import { wagesIn } from "../costs/rules";
import { dayOf, dayText, moneyText } from "../format";
import { PfFormDialog } from "../form-dialog";
import { PageHead } from "../page-head";
import { PfDetail, PfEmpty, PfMore, PfPanel, PfSelect, PfSwitch, PfTag } from "../parts";
import { usePlatformData } from "../platform-data";
import { PfTable, type PfColumn } from "../table";
import type { CompanyDesk } from "../types";
import { NewMemberDialog, salaryMinor } from "./new-member";
import { payMonths, payRows, type PayRow } from "./rules";

type Asking = { kind: "mode" } | { kind: "new" } | { kind: "salary" | "pay" | "undo"; row: PayRow };

/** «الفريق والرواتب»: alone or with a team, and what each person is paid. A salary here is a record; no money moves. */
export function TeamScreen() {
  const t = useTranslations("platform.team");
  const tPanel = useTranslations("platform");
  const locale = useLocale();
  const { sources, known, refresh } = usePlatformData();
  const [asking, setAsking] = useState<Asking | null>(null);
  const [picked, setPicked] = useState("");
  const desk = sources.company;
  const months = useMemo(() => (desk === null ? [] : payMonths(desk)), [desk]);
  const month = months.includes(picked) ? picked : (months[0] ?? "");
  const egp = (minor: number) => moneyText([{ currency: "EGP", minor }], locale);

  return (
    <>
      <PageHead
        title={tPanel("section.team")}
        sub={tPanel("operations.sub")}
        action={
          <button type="button" className="pf-btn" disabled={desk === null} onClick={() => setAsking({ kind: "new" })} data-testid="member-new">
            <UserPlus size={17} aria-hidden />
            {t("newMember")}
          </button>
        }
      />
      <div className="pf-ui pf-pile" data-testid="team-page">
        {desk === null ? (
          <PfPanel>
            <PfEmpty title={known.has("company") ? tPanel("loading") : tPanel("costs.unread")}>
              <button type="button" className="pf-btn" onClick={refresh}>
                {tPanel("today.retry")}
              </button>
            </PfEmpty>
          </PfPanel>
        ) : (
          <>
            <PfPanel title={t("mode")} action={<PfSwitch on={desk.team_mode} label={t("modeSwitch")} onChange={() => setAsking({ kind: "mode" })} data-testid="team-mode" />}>
              <div className="pf-pad">{t(desk.team_mode ? "modeTeam" : "modeAlone")}</div>
            </PfPanel>
            <PfPanel
              title={t("salaries", { month: dayText(`${month}-01`, locale, { month: "long" }) })}
              action={<PfMore href="/admin/operations?tab=team">{t("roles")}</PfMore>}
              data-testid="salaries"
            >
              <Salaries desk={desk} month={month} egp={egp} onAsk={setAsking} />
              <div className="pf-pad">
                <PfDetail label={t("total")} data-testid="salaries-total">
                  {egp(wagesIn(desk, month))}
                </PfDetail>
                <PfDetail
                  label={t("otherMonth")}
                  action={
                    <PfSelect aria-label={t("otherMonth")} value={month} onChange={(e) => setPicked(e.target.value)} data-testid="salaries-month">
                      {months.map((key) => (
                        <option key={key} value={key}>
                          {dayText(`${key}-01`, locale, { month: "long", year: "numeric" })}
                        </option>
                      ))}
                    </PfSelect>
                  }
                />
              </div>
            </PfPanel>
          </>
        )}
      </div>
      {desk !== null && asking !== null && <Ask desk={desk} month={month} asking={asking} egp={egp} onClose={() => setAsking(null)} />}
    </>
  );
}

function Salaries({ desk, month, egp, onAsk }: { desk: CompanyDesk; month: string; egp: (minor: number) => string; onAsk: (asking: Asking) => void }) {
  const t = useTranslations("platform.team");
  const tRole = useTranslations("platform.operations.team");
  const locale = useLocale();

  const state = ({ member, paid }: PayRow) => {
    if (paid !== null) return <PfTag tone="green">{t("paidOn", { day: dayText(dayOf(paid.paid_at), locale, { day: "numeric", month: "long" }) })}</PfTag>;
    if (!member.active) return <PfTag>{t("stopped")}</PfTag>;
    if (member.salary_minor === 0) return <PfTag>{t("noSalary")}</PfTag>;
    if (!desk.team_mode) return <PfTag>{t("leftOut")}</PfTag>;
    // Nobody knows whether someone worked here in a month gone by: what is missing there is not called a debt.
    if (month !== desk.today.slice(0, 7)) return <PfTag>{t("notRecorded")}</PfTag>;
    return <PfTag tone="orange">{t("owed")}</PfTag>;
  };
  const columns: PfColumn<PayRow>[] = [
    { key: "name", label: t("column.member"), cell: ({ member }) => member.name },
    { key: "role", label: t("column.role"), cell: ({ member }) => tRole(`role.${member.role}`) },
    { key: "salary", label: t("column.salary"), cell: ({ amount }) => egp(amount) },
    { key: "state", label: t("column.state"), cell: state },
    {
      key: "act",
      label: t("column.act"),
      cell: (row) => (
        <div className="pf-acts">
          <button type="button" className="pf-btn" onClick={() => onAsk({ kind: "salary", row })} data-testid={`salary-${row.member.id}`}>
            {t("change")}
          </button>
          {row.paid !== null ? (
            <button type="button" className="pf-btn" onClick={() => onAsk({ kind: "undo", row })} data-testid={`undo-${row.member.id}`}>
              {t("undo")}
            </button>
          ) : (
            <button
              type="button"
              className="pf-btn"
              disabled={!desk.team_mode || !row.member.active || row.member.salary_minor === 0}
              onClick={() => onAsk({ kind: "pay", row })}
              data-testid={`pay-${row.member.id}`}
            >
              {t("pay")}
            </button>
          )}
        </div>
      ),
    },
  ];

  return (
    <PfTable
      columns={columns}
      rows={payRows(desk, month)}
      rowKey={(row) => row.member.id}
      resetKey={month}
      empty={
        <PfEmpty title={t("nobody")}>
          <button type="button" className="pf-btn" onClick={() => onAsk({ kind: "new" })}>
            {t("newMember")}
          </button>
        </PfEmpty>
      }
      data-testid="salaries-table"
    />
  );
}

/** One question at a time: each says what it changes before it does. */
function Ask({ desk, month, asking, egp, onClose }: { desk: CompanyDesk; month: string; asking: Asking; egp: (minor: number) => string; onClose: () => void }) {
  const t = useTranslations("platform.team");
  const locale = useLocale();
  const toast = useToast();
  const { keepCompany } = usePlatformData();
  if (asking.kind === "new") return <NewMemberDialog onClose={onClose} />;

  const done = (next: CompanyDesk, said: string) => {
    keepCompany(next);
    toast.success(said);
  };
  if (asking.kind === "mode") {
    return (
      <PfFormDialog
        title={t("modeTitle")}
        explain={t(desk.team_mode ? "modeOff" : "modeOn")}
        submit={t("confirm")}
        onClose={onClose}
        onSubmit={async () => done(await setTeamMode(!desk.team_mode), t("saved"))}
        data-testid="mode-form"
      />
    );
  }

  const { member, paid, amount } = asking.row;
  const monthName = dayText(`${month}-01`, locale, { month: "long", year: "numeric" });
  if (asking.kind === "salary") {
    return (
      <PfFormDialog
        title={t("changeTitle", { name: member.name })}
        explain={t("changeExplain")}
        fields={[{ name: "salary", label: t("monthlySalary"), type: "number", min: 0, dir: "ltr", value: String(member.salary_minor / 100) }]}
        submit={t("save")}
        onClose={onClose}
        onSubmit={async ({ salary = "" }) => {
          const minor = salaryMinor(salary);
          if (minor === null) throw new Error(t("wrongSalary"));
          done(await changeMember(member.id, { salary_minor: minor }), t("saved"));
        }}
        data-testid="salary-form"
      />
    );
  }
  const paying = asking.kind === "pay";
  return (
    <PfFormDialog
      title={t(paying ? "payTitle" : "undoTitle")}
      explain={
        <>
          {member.name} • {egp(amount)} • {monthName}
          <br />
          {t(paying ? "payExplain" : "undoExplain")}
        </>
      }
      submit={t(paying ? "confirm" : "undo")}
      danger={!paying}
      onClose={onClose}
      onSubmit={async () => done(paying ? await paySalary(member.id, month) : await undoSalary(paid!.id), t(paying ? "paid" : "undone", { name: member.name }))}
      data-testid="pay-form"
    />
  );
}
