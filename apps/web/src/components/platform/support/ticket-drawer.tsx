"use client";

import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import { clientTabHref } from "@/components/clients/client-summary";
import { errorMessage } from "@/components/finance/finance-format";
import { eventKey, SupportFiles, useComposer } from "@/components/support/support-ui";
import { useToast } from "@/components/ui/toast";
import { markWork } from "@/lib/company-api";
import { formatNumber } from "@/lib/money";
import {
  getSupportInboxRequest,
  respondSupportRequest,
  updateSupportRequest,
  type SupportKind,
  type SupportMessage,
  type SupportPriority,
  type SupportRequestDetail,
  type SupportStatus,
} from "@/lib/support-api";
import { cn } from "@/lib/utils";
import { troubleOf } from "../clients";
import { momentText } from "../format";
import { PfDialog } from "../parts";
import { usePlatformData } from "../platform-data";
import { useTeam } from "../use-team";
import { PickFiles } from "./files";
import { NEEDS_WORDS, TEAM_STATUSES } from "./tickets";

/** What was being written, kept while one looks at the client's file or closes the drawer by mistake. */
const DRAFTS = new Map<string, { text: string; internal: boolean }>();

/** One request from the side: what was said, who has it, where it stands, and the answer to it. */
export function TicketDrawer({ id, onClose, onSaved, inFile = false }: { id: string; onClose: () => void; onSaved?: (detail: SupportRequestDetail) => void; inFile?: boolean }) {
  const t = useTranslations("platform.support");
  const tPanel = useTranslations("platform");
  const locale = useLocale();
  const { sources, refresh } = usePlatformData();
  const [detail, setDetail] = useState<SupportRequestDetail | null>(null);
  const [failed, setFailed] = useState(false);
  // The menu's count is of unread tickets: it is read again only when this one was one of them.
  const unread = useRef(sources.tickets.some((ticket) => ticket.id === id && ticket.unread));

  useEffect(() => {
    let alive = true;
    getSupportInboxRequest(id)
      .then((answer) => {
        if (alive) setDetail(answer);
        // Opening it marked it read on the server.
        if (unread.current) refresh();
        unread.current = false;
      })
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
    };
  }, [id, refresh]);

  return (
    <PfDialog title={detail === null ? t("ticket") : t("ticketNumber", { n: formatNumber(detail.request.number, locale) })} drawer keepOpen onClose={onClose} data-testid="ticket-drawer">
      {detail === null ? (
        <div className="pf-pad">{failed ? <p className="pf-warn">{t("gone")}</p> : tPanel("loading")}</div>
      ) : (
        <Ticket
          detail={detail}
          inFile={inFile}
          onClose={onClose}
          onSaved={(next) => {
            setDetail(next);
            onSaved?.(next);
            refresh();
          }}
        />
      )}
    </PfDialog>
  );
}

function Ticket({ detail, inFile, onClose, onSaved }: { detail: SupportRequestDetail; inFile: boolean; onClose: () => void; onSaved: (detail: SupportRequestDetail) => void }) {
  const t = useTranslations("platform.support");
  const tKind = useTranslations("support.kind");
  const tClient = useTranslations("platform.clients");
  const tForm = useTranslations("platform.form");
  const toast = useToast();
  const team = useTeam();
  const composer = useComposer();
  const { sources, keepCompany } = usePlatformData();
  const { request } = detail;
  const item = `ticket:${request.id}`;
  const holder = sources.company?.marks.find((mark) => mark.item === item)?.member_id ?? "";
  const [text, setText] = useState(() => DRAFTS.get(request.id)?.text ?? "");
  const [internal, setInternal] = useState(() => DRAFTS.get(request.id)?.internal ?? false);
  const [status, setStatus] = useState<SupportStatus>(request.status);
  const [priority, setPriority] = useState<SupportPriority>(request.priority);
  const [kind, setKind] = useState<SupportKind>(request.kind);
  const [picked, setPicked] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const member = picked ?? holder;

  useEffect(() => {
    if (text === "") DRAFTS.delete(request.id);
    else DRAFTS.set(request.id, { text, internal });
  }, [request.id, text, internal]);

  const client = sources.clients.find((row) => row.id === request.academy?.id);
  const codes = sources.attention?.clients.find((row) => row.id === client?.id)?.items.map((entry) => entry.code) ?? [];
  const trouble = client === undefined ? null : troubleOf(client, codes);
  const health = client === undefined ? null : trouble === null ? tClient(`status.${client.status}`) : tClient(`health.${trouble}`);

  /** Each part is saved only when it changed: a note of ours never moves the client's status by itself. */
  const save = async () => {
    const body = text.trim();
    const moved = status !== request.status;
    const words = body !== "" || composer.files.length > 0;
    if (moved && NEEDS_WORDS.includes(status) && (body === "" || internal)) {
      setError(t(internal && body !== "" ? "needsPublic" : `needsWords.${status as "WAITING" | "REJECTED"}`));
      return;
    }
    if (!moved && !words && member === holder && priority === request.priority && kind === request.kind) {
      setError(t("nothing"));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      let next = detail;
      if (priority !== request.priority || kind !== request.kind) next = await updateSupportRequest(request.id, { priority, kind });
      if (member !== holder) keepCompany(await markWork({ item, member_id: member || null }));
      if (internal && words) {
        next = await respondSupportRequest(request.id, { body, internal: true, files: composer.files });
        if (moved) next = await respondSupportRequest(request.id, { body: "", status, files: [] });
      } else if (words || moved) {
        next = await respondSupportRequest(request.id, { body, status: moved ? status : null, files: composer.files });
      }
      setText("");
      composer.reset();
      onSaved(next);
      toast.success(t("saved"));
    } catch (e) {
      setError(errorMessage(e, tForm("failed")));
    } finally {
      setBusy(false);
    }
  };

  const first: SupportMessage = {
    id: "first",
    side: request.source,
    author: request.createdBy,
    body: request.body,
    internal: false,
    statusFrom: null,
    statusTo: null,
    attachments: request.attachments,
    createdAt: request.createdAt,
  };

  return (
    <>
      <div className="pf-fields">
        {!inFile && request.academy !== undefined && (
          <Link href={clientTabHref(request.academy.id, "overview")} className="pf-btn" data-testid="ticket-client">
            {[t("clientFile"), health].filter(Boolean).join(" · ")}
          </Link>
        )}
        <div>
          <h3 dir="auto">{request.title}</h3>
          <small>
            {[request.academy?.name, t(`priority.${request.priority}`), tKind(request.kind)].filter(Boolean).join(" · ")}
            {request.page !== null && (
              <>
                {" · "}
                <bdi dir="ltr">{request.page}</bdi>
              </>
            )}
          </small>
        </div>
        <div className="pf-messages" data-testid="ticket-messages">
          {[first, ...detail.messages].map((message) => (
            <Message key={message.id} message={message} />
          ))}
        </div>
        {team.on && (
          <Choice label={t("column.owner")} value={member} onChange={setPicked} options={team.options} name="member" />
        )}
        <Choice
          label={t("statusOf")}
          name="status"
          value={status}
          onChange={(value) => {
            setStatus(value as SupportStatus);
            setError(null);
          }}
          options={(request.status === "CANCELLED" ? (["CANCELLED", ...TEAM_STATUSES] as const) : TEAM_STATUSES).map((value) => ({ value, label: t(`status.${value}`) }))}
        />
        <label className="pf-field">
          {t(internal ? "note" : "reply")}
          <textarea
            rows={4}
            maxLength={5000}
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              setError(null);
            }}
            data-testid="ticket-reply"
          />
          <small>{t(internal ? "noteHint" : "replyHint")}</small>
        </label>
        <label className="pf-tick">
          <input type="checkbox" checked={internal} onChange={(e) => setInternal(e.target.checked)} data-testid="ticket-internal" />
          {t("internalOnly")}
        </label>
        <PickFiles composer={composer} disabled={busy} />
        <Choice label={t("column.priority")} name="priority" value={priority} onChange={(value) => setPriority(value as SupportPriority)} options={(["NORMAL", "URGENT"] as const).map((value) => ({ value, label: t(`priority.${value}`) }))} />
        <Choice label={t("kind")} name="kind" value={kind} onChange={(value) => setKind(value as SupportKind)} options={(["PROBLEM", "CHANGE"] as const).map((value) => ({ value, label: tKind(value) }))} />
        {(error ?? composer.error) !== null && (
          <p className="pf-warn" role="alert">
            {error ?? composer.error}
          </p>
        )}
      </div>
      <div className="pf-foot">
        <button type="button" className="pf-btn" onClick={onClose}>
          {tForm("cancel")}
        </button>
        <button type="button" className="pf-btn pf-primary" disabled={busy} onClick={() => void save()} data-testid="ticket-save">
          {busy ? tForm("saving") : t("save")}
        </button>
      </div>
    </>
  );
}

function Message({ message }: { message: SupportMessage }) {
  const t = useTranslations("platform.support");
  const tEvent = useTranslations("adminSupport.event");
  const locale = useLocale();
  const event = eventKey(message);
  const by = message.internal ? t("internal") : message.side === "ADMIN" ? t("team") : t("client");
  return (
    <div className={cn(message.internal && "pf-internal")} data-testid="ticket-message">
      <small>{[by, message.author, momentText(message.createdAt, locale)].filter(Boolean).join(" · ")}</small>
      {event !== null && <b>{tEvent(event)}</b>}
      {message.body !== "" && <span dir="auto">{message.body}</span>}
      <SupportFiles files={message.attachments} />
    </div>
  );
}

function Choice({ label, name, value, onChange, options }: { label: string; name: string; value: string; onChange: (value: string) => void; options: readonly { value: string; label: string }[] }) {
  return (
    <label className="pf-field">
      {label}
      <select name={name} value={value} onChange={(e) => onChange(e.target.value)}>
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
  );
}
