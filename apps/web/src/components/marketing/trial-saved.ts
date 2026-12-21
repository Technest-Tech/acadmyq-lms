/**
 * Where the visitor had got to with their trial, kept on this device for a few minutes so a refresh
 * or a closed tab picks up at the same step. It never holds the password: only the code request or
 * the ticket, and both stop working on the server at the same moment they are dropped here.
 */
export type SavedTrial = {
  email: string;
  until: number;
  nonce?: string;
  ticket?: string;
  /** Set for a course platform sign-up, so the academy trial page does not pick it up, nor the reverse. */
  product?: "courses";
};

const KEY = "aq-trial";
export const CODE_MS = 10 * 60_000;
export const TICKET_MS = 15 * 60_000;

export function saveTrial(trial: SavedTrial) {
  try {
    localStorage.setItem(KEY, JSON.stringify(trial));
  } catch {
    // Private browsing: the email code still brings them back.
  }
}

export function clearTrial() {
  try {
    localStorage.removeItem(KEY);
  } catch {
    // Nothing was stored.
  }
}

/** The link in the "ready" email wins over what this device remembers, and leaves the address bar. */
export function readTrial(): SavedTrial | null {
  const linked = /^#trial=([A-Za-z0-9]{64})$/.exec(window.location.hash)?.[1];
  if (linked) {
    window.history.replaceState(
      window.history.state,
      "",
      window.location.pathname + window.location.search,
    );
    const trial = { email: "", ticket: linked, until: Date.now() + TICKET_MS };
    saveTrial(trial);
    return trial;
  }
  try {
    const saved = JSON.parse(
      localStorage.getItem(KEY) ?? "null",
    ) as SavedTrial | null;
    if (
      saved &&
      saved.until > Date.now() &&
      (typeof saved.ticket === "string" || typeof saved.nonce === "string")
    )
      return saved;
  } catch {
    // Unreadable: start clean.
  }
  clearTrial();
  return null;
}
