import { SUPPORT_OPEN, type SupportPriority, type SupportRequestRow, type SupportStatus } from "@/lib/support-api";
import type { Tone } from "../parts";
import { belongsTo, type Scope } from "../scope";
import type { ClientDirectoryEntry } from "../types";

/** What the team can set. A request the client took back can only be opened again. */
export const TEAM_STATUSES = ["NEW", "IN_PROGRESS", "WAITING", "DONE", "REJECTED"] as const satisfies readonly SupportStatus[];
/** The client reads these with what was written beside them, so they are not set without words. */
export const NEEDS_WORDS: readonly SupportStatus[] = ["WAITING", "REJECTED"];

export const TICKET_TONE: Record<SupportStatus, Tone> = { NEW: "blue", IN_PROGRESS: "gray", WAITING: "orange", DONE: "green", REJECTED: "red", CANCELLED: "gray" };
export const PRIORITY_TONE: Record<SupportPriority, Tone> = { NORMAL: "gray", URGENT: "red" };

/** What the state select offers: groups first, then each state. */
export const TICKET_STATES = ["unread", "open", "NEW", "IN_PROGRESS", "WAITING", "DONE", "REJECTED", "CANCELLED"] as const;
export type TicketState = (typeof TICKET_STATES)[number];

export const isOpen = (ticket: Pick<SupportRequestRow, "status">) => SUPPORT_OPEN.includes(ticket.status);
export const inState = (ticket: SupportRequestRow, state: TicketState | null) =>
  state === null || (state === "unread" ? ticket.unread : state === "open" ? isOpen(ticket) : ticket.status === state);

/** The tickets of a scope that a search keeps, the last to move on top. One whose client is gone shows over the whole company only. */
export function ticketsOf(
  tickets: readonly SupportRequestRow[],
  clients: readonly ClientDirectoryEntry[],
  { scope, kind, search }: { scope: Scope; kind: SupportRequestRow["kind"] | null; search: string },
): SupportRequestRow[] {
  const index = new Map(clients.map((client) => [client.id, client]));
  const asked = search.trim().toLowerCase();
  return tickets
    .filter((ticket) => {
      const client = ticket.academy && index.get(ticket.academy.id);
      return (
        (scope === "all" || (client !== undefined && belongsTo(client, scope))) &&
        (kind === null || ticket.kind === kind) &&
        (asked === "" || `${ticket.title} ${ticket.academy?.name ?? ""} #${ticket.number}`.toLowerCase().includes(asked))
      );
    })
    .sort((a, b) => b.lastActivityAt.localeCompare(a.lastActivityAt));
}
