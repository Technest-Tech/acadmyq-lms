import { describe, expect, it } from "vitest";

import { ApiError, type MediaAsset, type MediaStatus } from "@/lib/api";
import { MEDIA_POLL_MAX_WAIT_MS, mediaPollDelayMs, pollMediaAsset } from "./media-poll";

function asset(status: MediaStatus, extra: Partial<MediaAsset> = {}): MediaAsset {
  return {
    id: "a1",
    kind: "VIDEO",
    status,
    size_bytes: 1,
    duration_seconds: null,
    original_filename: "lesson.mp4",
    error: null,
    can_retry: false,
    ...extra,
  };
}

/** A clock the poll advances itself by sleeping, so an hour of waiting runs instantly. */
function fakeClock() {
  let t = 0;
  const slept: number[] = [];
  return {
    now: () => t,
    sleep: async (ms: number) => {
      slept.push(ms);
      t += ms;
    },
    slept,
  };
}

describe("pollMediaAsset", () => {
  it("returns ready once the server says so, however many answers it takes", async () => {
    const clock = fakeClock();
    const answers = [asset("PROCESSING"), asset("PROCESSING"), asset("READY")];
    const out = await pollMediaAsset("a1", { fetchAsset: async () => answers.shift()!, ...clock });

    expect(out.kind).toBe("ready");
    expect(clock.slept).toEqual([2000, 2000]);
  });

  it("reports a failure only when the server reports one", async () => {
    const clock = fakeClock();
    const failed = asset("FAILED", { error: "ffmpeg exploded", can_retry: true });
    const out = await pollMediaAsset("a1", { fetchAsset: async () => failed, ...clock });

    expect(out).toEqual({ kind: "failed", asset: failed });
  });

  it("stops asking after the wait, and calls that still-processing — not failed", async () => {
    const clock = fakeClock();
    let asked = 0;
    const out = await pollMediaAsset("a1", {
      fetchAsset: async () => {
        asked += 1;
        return asset("PROCESSING");
      },
      ...clock,
    });

    expect(out).toEqual({ kind: "stalled", reason: "waited", asset: asset("PROCESSING") });
    // It kept asking for the whole hour — well past the 20 minutes the old loop gave up at.
    expect(clock.now()).toBeGreaterThanOrEqual(MEDIA_POLL_MAX_WAIT_MS);
    expect(asked).toBeGreaterThan(300);
  });

  it("rides out a few dropped requests, then stops asking without blaming the file", async () => {
    const clock = fakeClock();
    // Two drops, then the answer.
    const flaky = [new TypeError("Failed to fetch"), new TypeError("Failed to fetch"), asset("READY")];
    const recovered = await pollMediaAsset("a1", {
      fetchAsset: async () => {
        const next = flaky.shift()!;
        if (next instanceof Error) throw next;
        return next;
      },
      ...clock,
    });
    expect(recovered.kind).toBe("ready");

    // Offline for good: the last known state is handed back, as "could not reach", not "failed".
    const seen = [asset("PROCESSING")];
    const offline = await pollMediaAsset("a1", {
      fetchAsset: async () => {
        const first = seen.shift();
        if (first) return first;
        throw new TypeError("Failed to fetch");
      },
      ...fakeClock(),
    });
    expect(offline).toEqual({ kind: "stalled", reason: "unreachable", asset: asset("PROCESSING") });
  });

  it("hands back a video the server says nobody is working on", async () => {
    const stuck = asset("PROCESSING", { can_retry: true });
    const out = await pollMediaAsset("a1", { fetchAsset: async () => stuck, ...fakeClock() });

    expect(out).toEqual({ kind: "stalled", reason: "stuck", asset: stuck });
  });

  it("treats an upload that is gone, or never arrived, as nothing to follow", async () => {
    const gone = await pollMediaAsset("a1", {
      fetchAsset: async () => {
        throw new ApiError(404, "Media not found.");
      },
      ...fakeClock(),
    });
    const neverArrived = await pollMediaAsset("a1", {
      fetchAsset: async () => asset("PENDING"),
      ...fakeClock(),
    });

    expect(gone).toEqual({ kind: "missing" });
    expect(neverArrived).toEqual({ kind: "missing" });
  });

  it("stops quietly when the screen that asked has gone", async () => {
    const clock = fakeClock();
    let asked = 0;
    const out = await pollMediaAsset("a1", {
      fetchAsset: async () => {
        asked += 1;
        return asset("PROCESSING");
      },
      isAborted: () => asked >= 3,
      ...clock,
    });

    expect(out).toEqual({ kind: "aborted" });
    expect(asked).toBe(3);
  });

  it("asks every 2 seconds for the first minute, then every 10", () => {
    expect(mediaPollDelayMs(0)).toBe(2000);
    expect(mediaPollDelayMs(59_999)).toBe(2000);
    expect(mediaPollDelayMs(60_000)).toBe(10_000);
  });
});
