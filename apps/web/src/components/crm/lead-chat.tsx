"use client";

import { ArrowLeftCircle, Check, ChevronDown, MessagesSquare } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { getLeadChats, minutesSince, settleInboxChat, type InboxChat, type InboxMessage } from "@/lib/inbox-api";
import { formatLocalDateTime } from "@/lib/time";
import css from "./inbox.module.css";

/**
 * The lead's WhatsApp conversations with the desk's linked numbers, on the lead's card: Claude's
 * two lines on where things stand, the next step, whether the customer is waiting, and the last
 * messages for whoever wants the words themselves. Read only: answering happens on the rep's phone.
 */
export function LeadChats({
  leadId,
  refreshToken,
  canManage,
  onChanged,
}: {
  leadId: string;
  refreshToken: number;
  canManage: boolean;
  onChanged: () => void;
}) {
  const [chats, setChats] = useState<InboxChat[]>([]);
  const [reload, setReload] = useState(0);
  useEffect(() => {
    let live = true;
    void getLeadChats(leadId)
      .then((r) => {
        if (live) setChats(r.chats);
      })
      // The card is an extra: the lead's page stands without it.
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [leadId, refreshToken, reload]);

  return (
    <>
      {chats.map((chat) => (
        <ChatCard
          key={chat.id}
          chat={chat}
          onSettle={
            canManage
              ? async () => {
                  await settleInboxChat(chat.id);
                  setReload((n) => n + 1);
                  onChanged();
                }
              : undefined
          }
        />
      ))}
    </>
  );
}

export function ChatCard({
  chat,
  onSettle,
  startOpen = false,
}: {
  chat: InboxChat;
  onSettle?: () => Promise<void>;
  startOpen?: boolean;
}) {
  const t = useTranslations("crm.inbox");
  const locale = useLocale();
  const [open, setOpen] = useState(startOpen);
  const [busy, setBusy] = useState(false);

  return (
    <section className={css.chat} data-testid="crm-lead-chat">
      <div className={css.chatHead}>
        <span>
          <MessagesSquare size={18} />
          {t("chatTitle")} · {chat.line_name}
        </span>
        {chat.waiting_since ? (
          <span className={css.chip} data-tone="wait">
            {t("waitingFor", { time: sinceWords(t, minutesSince(chat.waiting_since)) })}
          </span>
        ) : (
          chat.stage && <span className={css.chip}>{t(`stage.${chat.stage}`)}</span>
        )}
      </div>
      {chat.summary ? (
        <>
          <p className={css.summary}>{chat.summary}</p>
          {chat.waiting_since && chat.stage && <span className={css.chip}>{t(`stage.${chat.stage}`)}</span>}
          {chat.next_step && (
            <p className={css.next}>
              <ArrowLeftCircle size={17} className="ltr:rotate-180" />
              <span>
                {t("nextStep")}: {chat.next_step}
                {chat.next_on && (
                  <>
                    {" "}
                    · <bdi dir="ltr">{chat.next_on}</bdi>
                  </>
                )}
              </span>
            </p>
          )}
          <small className={css.muted}>{t(chat.reading_current ? "readByAi" : "readStale")}</small>
        </>
      ) : (
        <small className={css.muted}>{t("notRead")}</small>
      )}
      {chat.waiting_since && onSettle && (
        <button
          type="button"
          className={css.settle}
          disabled={busy}
          title={t("settleHint")}
          onClick={async () => {
            setBusy(true);
            try {
              await onSettle();
            } finally {
              setBusy(false);
            }
          }}
        >
          <Check size={15} />
          {t("settle")}
        </button>
      )}
      {chat.messages.length > 0 && (
        <button type="button" className={css.toggle} aria-expanded={open} onClick={() => setOpen(!open)}>
          <ChevronDown size={17} className={open ? "rotate-180" : undefined} />
          {t(open ? "hideMessages" : "showMessages", { n: chat.messages.length })}
        </button>
      )}
      {open && (
        <div className={css.thread} data-testid="crm-chat-thread">
          {chat.total > chat.messages.length && <small className={css.muted}>{t("olderHidden")}</small>}
          {chat.messages.map((m) => (
            <p key={m.id} className={css.bubble} data-mine={m.from_me}>
              {said(t, m)}
              <time dateTime={m.sent_at}>{formatLocalDateTime(m.sent_at, locale)}</time>
            </p>
          ))}
        </div>
      )}
    </section>
  );
}

/** "20 دقيقة", "3 ساعات", "يومين": how long, in the desk's words. */
export function sinceWords(t: (key: string, values?: Record<string, number>) => string, minutes: number): string {
  if (minutes >= 1440) return t("days", { n: Math.floor(minutes / 1440) });
  if (minutes >= 60) return t("hours", { n: Math.floor(minutes / 60) });
  return t("minutes", { n: Math.max(1, minutes) });
}

/** A message's words; what was not text is named, since it is neither kept nor heard. */
function said(t: (key: string) => string, m: InboxMessage): string {
  if (m.kind === "text") return m.body ?? "";
  const tag = `[${t(`kind.${m.kind}`)}]`;
  return m.body ? `${tag} ${m.body}` : tag;
}
