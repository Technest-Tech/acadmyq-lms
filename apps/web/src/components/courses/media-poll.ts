import { ApiError, type MediaAsset } from "@/lib/api";

/**
 * Following one uploaded file's processing from the browser (docs/lms/14 R5).
 *
 * The state lives on the server; this only asks for it. So "I stopped asking" is its own outcome and
 * never the same thing as "processing failed": a long video outlasts any reasonable wait, a network
 * drop says nothing about the file, and in both cases the person can simply ask again later.
 */
export type MediaPollOutcome =
  /** Playable. */
  | { kind: "ready"; asset: MediaAsset }
  /** The server tried and could not process it. `asset.can_retry` says whether it can try again. */
  | { kind: "failed"; asset: MediaAsset }
  /**
   * Still not finished, and we are no longer asking:
   *  - `waited`       the wait ran out while the server was still working;
   *  - `unreachable`  the status could not be read (offline, signed out);
   *  - `stuck`        the server reports no worker has touched it for a whole window (`can_retry`).
   */
  | { kind: "stalled"; reason: "waited" | "unreachable" | "stuck"; asset: MediaAsset | null }
  /** No such upload any more, or one that never arrived: nothing to follow. */
  | { kind: "missing" }
  /** The caller went away (component unmounted, another file picked). */
  | { kind: "aborted" };

export interface MediaPollOptions {
  fetchAsset: (id: string) => Promise<MediaAsset>;
  /** Called with every answer that says the server is still working, so the screen can say so. */
  onProcessing?: (asset: MediaAsset) => void;
  /** Read before and after every wait; return true to stop without an outcome. */
  isAborted?: () => boolean;
  /** How long to keep asking before handing the decision back to the person. */
  maxWaitMs?: number;
  /** Failed status requests in a row tolerated before giving up asking. */
  maxErrors?: number;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

/** An hour of asking: far past a short clip, and a long video gets one click to keep going. */
export const MEDIA_POLL_MAX_WAIT_MS = 60 * 60 * 1000;

const MAX_ERRORS_IN_A_ROW = 5;

/** Quick at first — a short clip is ready in seconds — then unhurried for the long ones. */
export function mediaPollDelayMs(elapsedMs: number): number {
  return elapsedMs < 60_000 ? 2_000 : 10_000;
}

export async function pollMediaAsset(
  id: string,
  options: MediaPollOptions,
): Promise<MediaPollOutcome> {
  const {
    fetchAsset,
    onProcessing,
    isAborted = () => false,
    maxWaitMs = MEDIA_POLL_MAX_WAIT_MS,
    maxErrors = MAX_ERRORS_IN_A_ROW,
    sleep = (ms) => new Promise<void>((resolve) => setTimeout(resolve, ms)),
    now = () => Date.now(),
  } = options;

  const startedAt = now();
  let errors = 0;
  let last: MediaAsset | null = null;

  for (;;) {
    if (isAborted()) return { kind: "aborted" };

    try {
      const asset = await fetchAsset(id);
      if (isAborted()) return { kind: "aborted" };
      errors = 0;
      last = asset;

      if (asset.status === "READY") return { kind: "ready", asset };
      if (asset.status === "FAILED") return { kind: "failed", asset };
      if (asset.status !== "PROCESSING") return { kind: "missing" };
      if (asset.can_retry) return { kind: "stalled", reason: "stuck", asset };
      onProcessing?.(asset);
    } catch (e) {
      if (isAborted()) return { kind: "aborted" };
      if (e instanceof ApiError && e.status === 404) return { kind: "missing" };
      errors += 1;
      if (errors >= maxErrors) return { kind: "stalled", reason: "unreachable", asset: last };
    }

    const elapsed = now() - startedAt;
    if (elapsed >= maxWaitMs) return { kind: "stalled", reason: "waited", asset: last };
    await sleep(mediaPollDelayMs(elapsed));
  }
}
