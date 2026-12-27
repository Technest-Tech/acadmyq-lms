"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { useDeskError } from "@/components/whatsapp/desks/shared";
import { undoAgentAction, type AgentAction, type DeskAgentState } from "@/lib/whatsapp-desks-api";
import { cn } from "@/lib/utils";
import css from "./hub.module.css";
import { Tag, useWhen, type HubData } from "./pieces";

const RECENT = 6;

const TONE: Partial<Record<AgentAction["status"], "ok" | "bad" | "gold">> = { APPROVED: "ok", PENDING: "gold", FAILED: "bad", REFUSED: "bad" };

/**
 * What a desk's assistant did, newest first, or would have done in a trial run: when, to whom, about
 * what, its words and its reason. It is what the owner reads before letting it send. A change to a
 * lead also shows the message it rests on, and can be taken back here.
 */
export function AgentLog({ agent, data }: { agent: DeskAgentState; data: Pick<HubData, "refresh" | "say"> }) {
  const d = useTranslations("whatsappDesks");
  const when = useWhen();
  const errorText = useDeskError();
  const [all, setAll] = useState(false);
  const [busy, setBusy] = useState("");
  const dry = agent.mode === "DRY";

  const title = (a: AgentAction): string => {
    if (a.kind === "SAY") return a.people.length > 0 ? d("agent.to", { names: a.people.join("، ") }) : d("agent.toGroup");
    if (a.kind === "PROPOSE" && a.proposal) return d(`agent.proposal.${a.proposal}`);
    if (a.kind === "HANDOVER" && a.handed_to?.desk) {
      const desk = d(`desk.${a.handed_to.desk}.title`);
      return d("agent.handedTo", { desk: a.handed_to.section ? `${desk} · ${a.handed_to.section}` : desk });
    }
    return d(`agent.kind.${a.kind}`);
  };
  // A thing passed on waits for the other desk's next look, not for anybody's yes.
  const status = (a: AgentAction): string =>
    a.kind === "HANDOVER" && (a.status === "PENDING" || a.status === "EXPIRED") ? d(`agent.handover.${a.status}`) : d(`agent.status.${a.status}`);

  const about = (a: AgentAction): string => {
    const leads = a.leads.map((l) => l.name ?? d("agent.unnamed"));
    const things = (a.about ?? []).map((x) => {
      const name = x.name || d("agent.about.noName");
      return x.kind ? d(`agent.about.${x.kind}`, { name }) : name;
    });
    return [...leads, ...things].join("، ");
  };

  async function undo(a: AgentAction) {
    setBusy(a.id);
    try {
      await undoAgentAction(a.id);
      data.say(d("agent.undone"));
    } catch (err) {
      data.say(errorText(err));
    }
    await data.refresh().catch(() => {});
    setBusy("");
  }

  return (
    <div className={css.wide} data-testid="hub-agent-log">
      <span className={css.lab}>{d(dry ? "agent.logTitleDry" : "agent.logTitle")}</span>
      {agent.log.length === 0 ? (
        <p className={css.hint}>{d("agent.logEmpty")}</p>
      ) : (
        <ul className={css.dests}>
          {(all ? agent.log : agent.log.slice(0, RECENT)).map((a) => {
            const subject = about(a);
            return (
              <li key={a.id} className={css.quote} data-testid={`hub-agent-row-${a.id}`}>
                <div className={css.logTop}>
                  <b>{title(a)}</b>
                  <span>
                    {a.at && <small className={cn(css.hint, css.n)}>{when(a.at)}</small>}
                    {a.urgent && <Tag tone="gold">{d(`agent.urgent.${a.urgent}`)}</Tag>}
                    {a.status !== "DONE" && <Tag tone={TONE[a.status]}>{status(a)}</Tag>}
                  </span>
                </div>
                {a.group && <p className={css.hint}>{d("agent.onGroup", { group: a.group })}</p>}
                {subject !== "" && <p className={css.hint}>{d("agent.about.label", { things: subject })}</p>}
                {a.answers && <p className={css.hint}>{d("agent.answers", { text: a.answers })}</p>}
                {(a.result || a.due) && (
                  <p className={css.hint}>
                    {a.result && d(`agent.result.${a.result}`)}
                    {a.result && a.due && " · "}
                    {a.due && (
                      <>
                        {d("agent.due")} <bdi dir="ltr">{a.due.replace("T", " ")}</bdi>
                      </>
                    )}
                  </p>
                )}
                {a.text && <p className={cn(a.status === "UNDONE" && css.struck)}>{a.text}</p>}
                {a.reason && <p className={css.hint}>{d("agent.why", { reason: a.reason })}</p>}
                {a.evidence?.who && <p className={css.hint}>{d(`agent.evidence.${a.evidence.who}`, { by: a.evidence.by ?? "", text: a.evidence.text })}</p>}
                {a.approved_by && <p className={css.hint}>{d("agent.approvedBy", { name: a.approved_by })}</p>}
                {a.undone_by && <p className={css.hint}>{d("agent.undoneBy", { name: a.undone_by })}</p>}
                {a.undoable && (
                  <button type="button" className={css.btn} disabled={busy !== ""} onClick={() => void undo(a)} data-testid={`hub-agent-undo-${a.id}`}>
                    {d("agent.undo")}
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {!all && agent.log.length > RECENT && (
        <button type="button" className={cn(css.btn, css.plain)} onClick={() => setAll(true)} data-testid="hub-agent-log-all">
          {d("agent.showAll", { n: agent.log.length })}
        </button>
      )}
    </div>
  );
}
