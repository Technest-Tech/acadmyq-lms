import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { beforeEach, describe, expect, it, vi } from "vitest";
import enMessages from "../../../../messages/en.json";
import { ApiError } from "@/lib/api";
import { ClosureFollow } from "./closure-follow";

// WhatsApp page → عين المدير → the owner's follow-up: what is still open and why it is stuck,
// the week's figures each with what it is out of, and a switch for every piece.

vi.mock("@/lib/whatsapp-desks-api", async (original) => ({
  ...(await original<typeof import("@/lib/whatsapp-desks-api")>()),
  setOwnerFeature: vi.fn(),
}));

import * as api from "@/lib/whatsapp-desks-api";

const m = enMessages.whatsappDesks.closure;

const closure = (over: Partial<api.Closure> = {}): api.Closure => ({
  since: "2026-12-28",
  from: "2026-12-28T00:00:00+02:00",
  to: "2026-12-29T10:00:00+02:00",
  week_done: false,
  features: ["voice", "ladder", "recheck", "evidence", "coverage"].map((name) => ({ name, on: true, locked: false })),
  open: [],
  settle: [],
  week: {
    raised: 12,
    closed_seen: 7,
    closed_word: 2,
    not_urgent: 1,
    let_go: 1,
    replaced: 0,
    open: 1,
    median_minutes: 9,
    said: { FIRST: 8, ASK: 2, STILL: 1, REMINDER: 0 },
    said_total: 11,
    repeats: 0,
    notes: { total: 5, done: 3, wrong: 0, open: 2 },
    late: { due: 40, shown_24h: 31 },
    coaching: { total: 0, by_skill: {} },
    cost: { usd: 4.5, calls: 200, plan_calls: 150, per_closed_usd: 0.5 },
  },
  coaching: [],
  ...over,
});

const show = (value: api.Closure, onChange = vi.fn()) => {
  render(
    <NextIntlClientProvider locale="en" messages={enMessages} timeZone="Africa/Cairo">
      <ClosureFollow closure={value} onChange={onChange} />
    </NextIntlClientProvider>,
  );
  return onChange;
};

describe("ClosureFollow", () => {
  beforeEach(() => vi.clearAllMocks());

  it("shows every figure with what it is out of", () => {
    show(closure());

    expect(within(screen.getByTestId("closure-closedSeen")).getByText("7")).toBeInTheDocument();
    expect(screen.getByTestId("closure-closedSeen")).toHaveTextContent("12");
    expect(screen.getByTestId("closure-late")).toHaveTextContent("31");
    expect(screen.getByTestId("closure-late")).toHaveTextContent("40");
    expect(screen.getByTestId("closure-planCalls")).toHaveTextContent("150");
    expect(screen.getByTestId("closure-planCalls")).toHaveTextContent("200");
    expect(screen.getByText(m.openEmpty)).toBeInTheDocument();
    expect(screen.queryByTestId("closure-coaching-log")).not.toBeInTheDocument();
  });

  it("lists what is still open with its step and the reason it is stuck", () => {
    show(
      closure({
        open: [
          {
            id: "u1",
            kind: "TRIAL",
            who: "Test Family",
            lead_id: "l1",
            note: "trial at 9:00",
            raised_at: "2026-12-29T09:00:00+02:00",
            told_at: "2026-12-29T09:01:00+02:00",
            step: "OWNER",
            reminders: 2,
            stuck: "NO_ANSWER",
          },
        ],
      }),
    );

    const row = screen.getByTestId("closure-open-u1");
    expect(row).toHaveTextContent("Test Family");
    expect(row).toHaveTextContent(m.kind.TRIAL);
    expect(row).toHaveTextContent(m.stuck.NO_ANSWER);
    expect(row).toHaveTextContent("trial at 9:00");
  });

  it("turns one piece off and shows the report the server sends back", async () => {
    const after = closure({ features: closure().features.map((f) => (f.name === "ladder" ? { ...f, on: false } : f)) });
    vi.mocked(api.setOwnerFeature).mockResolvedValue({ closure: after });
    const onChange = show(closure());

    await userEvent.click(screen.getByTestId("closure-switch-ladder"));

    await waitFor(() => expect(api.setOwnerFeature).toHaveBeenCalledWith("ladder", false));
    await waitFor(() => expect(onChange).toHaveBeenCalledWith(after));
  });

  it("does not let a piece the server locked be switched, and says why", () => {
    show(closure({ features: closure().features.map((f) => (f.name === "voice" ? { ...f, on: false, locked: true } : f)) }));

    expect(screen.getByTestId("closure-switch-voice")).toBeDisabled();
    expect(screen.getByText(m.locked)).toBeInTheDocument();
    expect(screen.getByTestId("closure-switch-ladder")).not.toBeDisabled();
  });

  it("says so when the switch is refused and leaves the report as it was", async () => {
    vi.mocked(api.setOwnerFeature).mockRejectedValue(new ApiError(422, "locked", { error: "FEATURE_LOCKED" }));
    const onChange = show(closure());

    await userEvent.click(screen.getByTestId("closure-switch-recheck"));

    await waitFor(() => expect(screen.getByRole("alert")).toBeInTheDocument());
    expect(onChange).not.toHaveBeenCalled();
  });
});
