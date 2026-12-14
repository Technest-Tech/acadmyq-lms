import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { beforeEach, describe, expect, it, vi } from "vitest";
import enMessages from "../../../messages/en.json";
import { AuthContext } from "@/components/auth-provider";
import { weekOf } from "@/components/payroll/substitutes-panel";
import { authValue, makeSession } from "@/test/auth";
import { AwaitingTimeBoard } from "./awaiting-time-lessons";
import { RescheduleModal } from "./reschedule-modal";
import { SubstituteChip, SubstituteModal } from "./substitute-modal";

// أنا مسلم, support requests #2 (a substitute on one lesson) and #4 (excused, the time comes later).

vi.mock("@/lib/api", async (importActual) => ({
  ...(await importActual<typeof import("@/lib/api")>()),
  setSessionSubstitute: vi.fn(),
  postponeSession: vi.fn(),
  pickSessionTime: vi.fn(),
  undoPostponeSession: vi.fn(),
}));

import * as api from "@/lib/api";
import type { DaySession, TeacherRow } from "@/lib/api";

// The office desk by default: it assigns substitutes but does not decide pay.
const wrap = (node: React.ReactNode, permissions: string[] = ["session.cancel"]) => (
  <NextIntlClientProvider locale="en" messages={enMessages} timeZone="Africa/Cairo">
    <AuthContext.Provider value={authValue(makeSession("ACADEMY_OWNER", { permissions }))}>{node}</AuthContext.Provider>
  </NextIntlClientProvider>
);

const lesson = {
  id: "s1",
  student_id: "st1",
  teacher_id: "main",
  scheduled_at_utc: "2026-06-08T10:00:00Z",
  duration_minutes: 60,
  status: "SCHEDULED",
  student_name: "Laila",
  teacher_name: "Main Teacher",
  student_status: "ACTIVE",
  pending_cancel_type: null,
  original_teacher_id: null,
  original_teacher_name: null,
  substitute_kind: null,
} as DaySession;

const teachers = [
  { id: "main", full_name: "Main Teacher" },
  { id: "sub", full_name: "Sub Teacher" },
] as TeacherRow[];

const okSession = {
  session: {
    id: "s1",
    teacher_id: "sub",
    teacher_name: "Sub Teacher",
    original_teacher_id: "main",
    original_teacher_name: "Main Teacher",
    substitute_kind: "LEAVE" as const,
    substitute_rate_minor: null,
  },
  warnings: [],
};

describe("SubstituteModal", () => {
  beforeEach(() => vi.clearAllMocks());

  it("hands the lesson to the picked teacher with the kind chosen", async () => {
    vi.mocked(api.setSessionSubstitute).mockResolvedValue(okSession);
    const onDone = vi.fn();
    render(wrap(<SubstituteModal session={lesson} teachers={teachers} open onClose={() => {}} onDone={onDone} />));

    // The lesson's own teacher is not offered as their own substitute.
    const select = screen.getByTestId("substitute-teacher");
    expect(Array.from((select as HTMLSelectElement).options).map((o) => o.value)).toEqual(["", "sub"]);

    fireEvent.change(select, { target: { value: "sub" } });
    fireEvent.click(screen.getByTestId("substitute-kind-LEAVE"));
    fireEvent.click(screen.getByTestId("substitute-save"));

    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(api.setSessionSubstitute).toHaveBeenCalledWith("s1", { teacher_id: "sub", kind: "LEAVE" });
  });

  it("lets whoever decides pay type this lesson's own hourly price, and nobody else", async () => {
    vi.mocked(api.setSessionSubstitute).mockResolvedValue(okSession);
    const first = render(wrap(<SubstituteModal session={lesson} teachers={teachers} open onClose={() => {}} onDone={() => {}} />));
    expect(screen.queryByTestId("substitute-price")).not.toBeInTheDocument();
    first.unmount();

    const onDone = vi.fn();
    render(
      wrap(<SubstituteModal session={lesson} teachers={teachers} open onClose={() => {}} onDone={onDone} />, ["session.cancel", "payout.adjust"]),
    );
    fireEvent.change(screen.getByTestId("substitute-teacher"), { target: { value: "sub" } });
    fireEvent.click(screen.getByTestId("substitute-kind-LEAVE"));

    // Not a number: nothing is sent.
    fireEvent.change(screen.getByTestId("substitute-price"), { target: { value: "sixty" } });
    fireEvent.click(screen.getByTestId("substitute-save"));
    expect(screen.getByTestId("substitute-error")).toBeInTheDocument();
    expect(api.setSessionSubstitute).not.toHaveBeenCalled();

    fireEvent.change(screen.getByTestId("substitute-price"), { target: { value: "60" } });
    fireEvent.click(screen.getByTestId("substitute-save"));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(api.setSessionSubstitute).toHaveBeenCalledWith("s1", { teacher_id: "sub", kind: "LEAVE", rate_minor: 6000 });
  });

  it("asks for a teacher before saving", () => {
    render(wrap(<SubstituteModal session={lesson} teachers={teachers} open onClose={() => {}} onDone={() => {}} />));
    fireEvent.click(screen.getByTestId("substitute-save"));
    expect(screen.getByTestId("substitute-error")).toHaveTextContent("Pick a teacher");
    expect(api.setSessionSubstitute).not.toHaveBeenCalled();
  });

  it("hands a covered lesson back to its own teacher", async () => {
    vi.mocked(api.setSessionSubstitute).mockResolvedValue(okSession);
    const covered = {
      ...lesson,
      teacher_id: "sub",
      teacher_name: "Sub Teacher",
      original_teacher_id: "main",
      original_teacher_name: "Main Teacher",
      substitute_kind: "BACKUP" as const,
    };
    const onDone = vi.fn();
    render(wrap(<SubstituteModal session={covered} teachers={teachers} open onClose={() => {}} onDone={onDone} />));

    fireEvent.click(screen.getByTestId("substitute-hand-back"));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(api.setSessionSubstitute).toHaveBeenCalledWith("s1", { teacher_id: null });
  });

  it("says who a substitute covers and why", () => {
    render(wrap(<SubstituteChip session={{ original_teacher_name: "Main Teacher", substitute_kind: "BACKUP" }} />));
    expect(screen.getByTestId("substitute-chip")).toHaveTextContent("Covering Main Teacher · Backup");
  });
});

describe("Excused, the time comes later", () => {
  beforeEach(() => vi.clearAllMocks());

  it("postpones from the reschedule modal with the reason typed", async () => {
    vi.mocked(api.postponeSession).mockResolvedValue({ sessionId: "s1" });
    const onDone = vi.fn();
    render(wrap(<RescheduleModal session={lesson} timeZone="Africa/Cairo" open onClose={() => {}} onDone={onDone} />));

    fireEvent.change(screen.getByTestId("reschedule-reason"), { target: { value: "excused" } });
    fireEvent.click(screen.getByTestId("reschedule-later"));

    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(api.postponeSession).toHaveBeenCalledWith("s1", "excused");
  });

  it("lists the waiting lessons, picks a time and puts one back", async () => {
    vi.mocked(api.pickSessionTime).mockResolvedValue({ sessionId: "s2", originalSessionId: "s1", warnings: [] });
    vi.mocked(api.undoPostponeSession).mockResolvedValue({ sessionId: "s1" });
    const reload = vi.fn();
    const onChanged = vi.fn();
    const row = {
      id: "s1",
      student_id: "st1",
      teacher_id: "main",
      scheduled_at_utc: "2026-06-08T10:00:00Z",
      duration_minutes: 45,
      status_reason: "excused",
      awaiting_time_since: "2026-06-08T07:00:00Z",
      student_name: "Laila",
      teacher_name: "Main Teacher",
    };
    render(
      wrap(
        <AwaitingTimeBoard
          state={{ rows: [row], total: 1, loading: false, reload }}
          onChanged={onChanged}
          onError={() => {}}
        />,
      ),
    );

    expect(screen.getByTestId("awaiting-row")).toHaveTextContent("Laila");

    fireEvent.click(screen.getByTestId("awaiting-pick"));
    fireEvent.change(screen.getByTestId("awaiting-when"), { target: { value: "2026-06-14T18:00" } });
    fireEvent.click(screen.getByTestId("awaiting-pick-save"));
    await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(1));
    expect(vi.mocked(api.pickSessionTime).mock.calls[0]![0]).toBe("s1");
    expect(vi.mocked(api.pickSessionTime).mock.calls[0]![1]).toMatchObject({ local_datetime: "2026-06-14 18:00" });

    fireEvent.click(screen.getByTestId("awaiting-put-back"));
    await waitFor(() => expect(api.undoPostponeSession).toHaveBeenCalledWith("s1"));
    await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(2));
  });
});

describe("weekOf", () => {
  it("is the Saturday → Friday week holding the day", () => {
    expect(weekOf("2026-06-11")).toEqual({ from: "2026-06-06", to: "2026-06-12" }); // a Thursday
    expect(weekOf("2026-06-06")).toEqual({ from: "2026-06-06", to: "2026-06-12" }); // the Saturday itself
    expect(weekOf("2026-06-12")).toEqual({ from: "2026-06-06", to: "2026-06-12" }); // the Friday
    expect(weekOf("2026-06-13")).toEqual({ from: "2026-06-13", to: "2026-06-19" });
  });
});
