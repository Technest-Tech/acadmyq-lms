"use client";

import { Check, ChevronDown, MessageCircleWarning, Unplug } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { useAuth } from "@/components/auth-provider";
import { Modal } from "@/components/ui/modal";
import {
  getInbox,
  getInboxChat,
  minutesSince,
  settleInboxChat,
  type InboxChat,
  type InboxHome,
  type InboxWaiting as Waiting,
} from "@/lib/inbox-api";
import { ChatCard, sinceWords } from "./lead-chat";
import css from "./inbox.module.css";
import styles from "./workspace.module.css";

const SHOWN = 5;

/**
 * Above the follow-up queue: the customers who wrote on a sales line and are still waiting for an
 * answer, longest wait first, and a line that dropped. Nothing at all when nobody waits and every
 * line is up — the queue is the page, this is only what it could not know.
 */
export function InboxWaiting({
  refreshToken,
  onOpenLead,
  onChanged,
}: {
  refreshToken: number;
  onOpenLead: (leadId: string) => void;
  /** A wait was settled: the lead's task moved, so the queue should re-read. */
  onChanged: () => void;
}) {
  const t = useTranslations("crm.inbox");
  const { can } = useAuth();
  const [home, setHome] = useState<InboxHome | null>(null);
  const [tick, setTick] = useState(0);
  const [open, setOpen] = useState(true);
  const [all, setAll] = useState(false);
  const [busy, setBusy] = useState("");
  const [chat, setChat] = useState<InboxChat | null>(null);

  useEffect(() => {
    const check = () => {
      if (document.visibilityState === "visible") setTick((n) => n + 1);
    };
    const timer = setInterval(check, 60000);
    document.addEventListener("visibilitychange", check);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", check);
    };
  }, []);
  useEffect(() => {
    let live = true;
    void getInbox()
      .then((r) => {
        if (live) setHome(r);
      })
      // The queue works without it: a failed read simply shows nothing.
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [refreshToken, tick]);

  if (!home) return null;
  const down = home.lines.filter((l) => l.status === "DISCONNECTED" || l.status === "LOGGED_OUT");
  if (home.waiting.length === 0 && down.length === 0) return null;

  async function settle(row: Waiting) {
    setBusy(row.id);
    try {
      await settleInboxChat(row.id);
      setHome((h) => (h ? { ...h, waiting: h.waiting.filter((w) => w.id !== row.id) } : h));
      onChanged();
    } catch {
      setTick((n) => n + 1);
    } finally {
      setBusy("");
    }
  }
  async function show(row: Waiting) {
    if (row.lead_id) {
      onOpenLead(row.lead_id);
      return;
    }
    try {
      setChat((await getInboxChat(row.id)).chat);
    } catch {
      setTick((n) => n + 1);
    }
  }

  const rows = all ? home.waiting : home.waiting.slice(0, SHOWN);
  return (
    <section className={css.waiting} data-testid="crm-inbox-waiting">
      {down.map((line) => (
        <p key={line.id} className={css.down} role="alert">
          <Unplug size={17} />
          {t(home.manager ? "downManager" : "down", { name: line.name })}
        </p>
      ))}
      {home.waiting.length > 0 && (
        <>
          <button type="button" className={css.waitingHead} aria-expanded={open} onClick={() => setOpen(!open)}>
            <span>
              <MessageCircleWarning size={19} />
              {t("waitingTitle")} <b>{home.waiting.length}</b>
            </span>
            <ChevronDown size={18} className={open ? "rotate-180" : undefined} />
          </button>
          {open && (
            <ul className={css.rows}>
              {rows.map((row) => (
                <li key={row.id}>
                  <button type="button" className={css.who} onClick={() => void show(row)}>
                    <strong>
                      {row.name ?? (row.phone ? <bdi dir="ltr">{row.phone}</bdi> : t("unknown"))}
                      {row.known_as && <> · {t(`known.${row.known_as}`)}</>}
                    </strong>
                    <small>
                      {t("since", { time: sinceWords(t, minutesSince(row.waiting_since)) })} · {row.line_name}
                    </small>
                    {row.summary && <small>{row.summary}</small>}
                  </button>
                  {can("crm.manage") && (
                    <button
                      type="button"
                      className={css.settle}
                      disabled={busy === row.id}
                      title={t("settleHint")}
                      onClick={() => void settle(row)}
                    >
                      <Check size={15} />
                      {t("settle")}
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
          {open && home.waiting.length > SHOWN && (
            <button type="button" className={css.more} onClick={() => setAll(!all)}>
              {all ? t("less") : t("more", { n: home.waiting.length - SHOWN })}
            </button>
          )}
        </>
      )}
      <Modal
        themeClassName={styles.dialog}
        closeLabel={t("close")}
        open={chat !== null}
        onClose={() => setChat(null)}
        title={chat?.name ?? chat?.phone ?? t("chatTitle")}
        size="md"
      >
        {chat && <ChatCard chat={chat} startOpen />}
      </Modal>
    </section>
  );
}
