import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AuthContext } from "@/components/auth-provider";
import { ToastProvider } from "@/components/ui/toast";
import type { LmsAcademyDetail, LmsStorageUsage } from "@/lib/api";
import { authValue, makeSession } from "@/test/auth";
import enMessages from "../../../messages/en.json";
import { ClientLmsTab } from "./client-lms";

// The client page's course-platform tab, storage tile (docs/lms/v1 V1-06): the figure is what the
// client's cap counts, and from 80% of the cap the line under it says how close the client is.

vi.mock("@/lib/api", async (importActual) => ({
  ...(await importActual<typeof import("@/lib/api")>()),
  getLmsAcademy: vi.fn(),
  renewClientModule: vi.fn(),
}));

import * as api from "@/lib/api";

const GIB = 1024 ** 3;

function detail(storage: LmsStorageUsage | undefined, maxStorageGb: number | null = 5): LmsAcademyDetail {
  return {
    academy: {
      id: "c1",
      name: "Bright Steps",
      subdomain: "bright",
      created_at: "2026-03-01T00:00:00Z",
      currency: "EGP",
      plan_name: null,
      lms_plan_name: null,
      lms_status: "ACTIVE",
      lms_enabled: true,
      trial_start: null,
      trial_end: null,
      lms_limits: maxStorageGb === null ? {} : { maxStorageGb },
      lms_overrides: null,
    },
    subscription: null,
    stats: {
      courses_total: 4,
      courses_published: 3,
      courses_draft: 1,
      lessons: 40,
      learners: 25,
      active_learners: 20,
      enrollments: 30,
      active_enrollments: 28,
      codes: 50,
      active_codes: 20,
      redeemed_codes: 30,
      storage_bytes: storage?.used_bytes ?? 0,
      media_processing: 0,
      media_failed: 0,
      certificates: 5,
      quiz_attempts: 12,
      completed_lessons: 90,
    },
    courses: [],
    learners: [],
    recent_enrollments: [],
    site: { subdomain: "bright", url: "https://bright.acadmyq.com", root_domain: "acadmyq.com", configured: true },
    storage,
  } as LmsAcademyDetail;
}

const usage = (used: number, over: Partial<LmsStorageUsage> = {}): LmsStorageUsage => ({
  used_bytes: used,
  limit_bytes: 5 * GIB,
  percent: Math.floor((used * 100) / (5 * GIB)),
  state: "ok",
  over_bytes: 0,
  near_percent: 80,
  ...over,
});

const wrap = (permissions: string[] = ["platform.manage"]) => (
  <NextIntlClientProvider locale="en" messages={enMessages}>
    <AuthContext.Provider value={authValue(makeSession("SUPER_ADMIN", { permissions }))}>
      <ToastProvider>
        <ClientLmsTab clientId="c1" />
      </ToastProvider>
    </AuthContext.Provider>
  </NextIntlClientProvider>
);

describe("ClientLmsTab — storage against the cap", () => {
  beforeEach(() => vi.clearAllMocks());

  it("shows only the cap while the client is well inside it", async () => {
    vi.mocked(api.getLmsAcademy).mockResolvedValue(detail(usage(2 * GIB)));
    render(wrap());

    const tile = await screen.findByTestId("lms-storage-tile");
    expect(tile).toHaveTextContent("of 5 GB");
    expect(tile).not.toHaveTextContent("close to the cap");
  });

  it("says the client is close to the cap from 80% of it", async () => {
    vi.mocked(api.getLmsAcademy).mockResolvedValue(detail(usage(4.3 * GIB, { state: "near", percent: 86 })));
    render(wrap());

    expect(await screen.findByTestId("lms-storage-tile")).toHaveTextContent("86% of 5 GB, close to the cap");
  });

  it("says the storage is full at the cap, and by how much it is over past it", async () => {
    vi.mocked(api.getLmsAcademy).mockResolvedValue(detail(usage(5 * GIB, { state: "full", percent: 100 })));
    const first = render(wrap());
    expect(await screen.findByTestId("lms-storage-tile")).toHaveTextContent("Full: 100% of 5 GB");
    first.unmount();

    vi.mocked(api.getLmsAcademy).mockResolvedValue(
      detail(usage(5 * GIB + 3e8, { state: "full", percent: 105, over_bytes: 3e8 })),
    );
    render(wrap());
    expect(await screen.findByTestId("lms-storage-tile")).toHaveTextContent("Over 5 GB by 300 MB");
  });

  it("stays as it was for a client with no cap, and for an API that sends no usage block", async () => {
    vi.mocked(api.getLmsAcademy).mockResolvedValue(detail(usage(9 * GIB, { limit_bytes: null }), null));
    const first = render(wrap());
    expect(await screen.findByTestId("lms-storage-tile")).toHaveTextContent(enMessages.adminLms.detail.uncapped);
    first.unmount();

    vi.mocked(api.getLmsAcademy).mockResolvedValue(detail(undefined));
    render(wrap());
    expect(await screen.findByTestId("lms-storage-tile")).toHaveTextContent("of 5 GB");
  });
});

// The paid period (docs/lms/v1 V1-07): its end, an "ended, not renewed" flag, and a renew button
// that sends one reference per confirmation — the same one again on a retry.

type Period = NonNullable<LmsAcademyDetail["period"]>;
const PER = enMessages.adminLms.detail.period;
const END = "2027-03-10T12:00:00Z";

const withPeriod = (period: Partial<Period> & { standing: Period["standing"] }): LmsAcademyDetail => ({
  ...detail(usage(GIB)),
  period: {
    module: "LMS",
    activated_at: "2026-03-10T12:00:00Z",
    current_period_start: "2026-03-10T12:00:00Z",
    current_period_end: END,
    renewals: [],
    ...period,
  },
});

const ended = { state: "ended", ends_at: END, days_left: null, since: END, interval: "YEARLY", warn: true } as const;
const active = { state: "active", ends_at: END, days_left: 80, since: null, interval: "YEARLY", warn: false } as const;

const renewal = (reference: string) => ({
  subscription: {} as never,
  renewal: {
    id: "r1",
    reference,
    billing_interval: "YEARLY" as const,
    previous_period_end: END,
    period_start: "2027-12-22T10:00:00Z",
    period_end: "2028-12-22T10:00:00Z",
    renewed_by: "sa",
    created_at: "2027-12-22T10:00:00Z",
  },
  replayed: false,
});

describe("ClientLmsTab — the caps of a trial", () => {
  it("names the trial's own caps in the empty fields, and says nothing of a trial for a paid client", async () => {
    const onTrial = detail(undefined, 5);
    onTrial.academy.lms_limits = { maxCourses: 2, maxLearners: 25, maxStorageGb: 5 };
    onTrial.academy.lms_trial_limits = { maxCourses: 2, maxLearners: 25, maxStorageGb: 5 };
    vi.mocked(api.getLmsAcademy).mockResolvedValue(onTrial);
    const first = render(wrap());
    expect(await screen.findByTestId("lms-limits-trial")).toBeInTheDocument();
    expect(screen.getByTestId("lms-limit-maxLearners")).toHaveAttribute("placeholder", "Trial: 25");
    expect(screen.getByTestId("lms-limit-maxLearners")).toHaveValue(null);
    first.unmount();

    vi.mocked(api.getLmsAcademy).mockResolvedValue(detail(undefined, 5));
    render(wrap());
    expect(await screen.findByTestId("lms-limit-maxLearners")).toHaveAttribute("placeholder", "Inherit");
    expect(screen.queryByTestId("lms-limits-trial")).toBeNull();
  });
});

describe("ClientLmsTab — paid period and renewal", () => {
  beforeEach(() => vi.clearAllMocks());

  it("flags a paid period that ended without a renewal", async () => {
    vi.mocked(api.getLmsAcademy).mockResolvedValue(withPeriod({ standing: ended }));
    render(wrap());

    expect(await screen.findByTestId("lms-period-state")).toHaveAttribute("data-state", "ended");
    expect(screen.getByTestId("lms-period-ended")).toHaveTextContent("has not been renewed");
    // No billing rights, no button.
    expect(screen.queryByTestId("lms-period-renew")).toBeNull();
  });

  it("shows the end of a running period and the latest renewals", async () => {
    vi.mocked(api.getLmsAcademy).mockResolvedValue(
      withPeriod({ standing: active, renewals: [renewal("pay-2027").renewal] }),
    );
    render(wrap(["platform.manage", "academy_billing.manage"]));

    expect(await screen.findByTestId("lms-period-end")).toHaveTextContent("Paid until");
    expect(screen.queryByTestId("lms-period-ended")).toBeNull();
    expect(screen.getByTestId("lms-period-renewals")).toHaveTextContent("pay-2027");
    expect(screen.getByTestId("lms-period-renew")).toBeInTheDocument();
  });

  it("offers no renewal for a trial, only the way to start a paid period", async () => {
    vi.mocked(api.getLmsAcademy).mockResolvedValue(
      withPeriod({
        standing: { state: "trial", ends_at: END, days_left: 4, since: null, interval: null, warn: false },
      }),
    );
    render(wrap(["platform.manage", "academy_billing.manage"]));

    expect(await screen.findByTestId("lms-period-end")).toHaveTextContent("Trial ends");
    expect(screen.getByText(PER.notPaidHint)).toBeInTheDocument();
    expect(screen.queryByTestId("lms-period-renew")).toBeNull();
  });

  it("renews only after the confirmation, and sends the same reference again on a retry", async () => {
    vi.mocked(api.getLmsAcademy).mockResolvedValue(withPeriod({ standing: ended }));
    vi.mocked(api.renewClientModule)
      .mockRejectedValueOnce(new Error("network"))
      .mockImplementationOnce(async (_c, _m, ref) => renewal(ref));
    render(wrap(["platform.manage", "academy_billing.manage"]));

    fireEvent.click(await screen.findByTestId("lms-period-renew"));
    expect(api.renewClientModule).not.toHaveBeenCalled();
    expect(screen.getByTestId("lms-period-confirm")).toHaveTextContent("The renewal starts today and runs one year");

    fireEvent.click(screen.getByTestId("lms-period-confirm-renew"));
    await waitFor(() => expect(api.renewClientModule).toHaveBeenCalledTimes(1));
    // The first try failed: the confirmation stays, and the retry carries the same reference.
    await waitFor(() => expect(screen.getByTestId("lms-period-confirm-renew")).not.toBeDisabled());
    fireEvent.click(screen.getByTestId("lms-period-confirm-renew"));
    await waitFor(() => expect(api.renewClientModule).toHaveBeenCalledTimes(2));

    const [first, second] = vi.mocked(api.renewClientModule).mock.calls;
    expect(first?.[0]).toBe("c1");
    expect(first?.[1]).toBe("LMS");
    expect(first?.[2]).toMatch(/^[0-9a-f-]{36}$/);
    expect(second?.[2]).toBe(first?.[2]);
    await waitFor(() => expect(screen.queryByTestId("lms-period-confirm")).toBeNull());
    expect(api.getLmsAcademy).toHaveBeenCalledTimes(2);
  });

  it("sends a typed payment reference instead, and a fresh one for the next confirmation", async () => {
    vi.mocked(api.getLmsAcademy).mockResolvedValue(withPeriod({ standing: active }));
    vi.mocked(api.renewClientModule).mockImplementation(async (_c, _m, ref) => renewal(ref));
    render(wrap(["platform.manage", "academy_billing.manage"]));

    fireEvent.click(await screen.findByTestId("lms-period-renew"));
    expect(screen.getByTestId("lms-period-confirm")).toHaveTextContent("Adds one year after");
    fireEvent.change(screen.getByTestId("lms-period-reference"), { target: { value: "  TRX-991  " } });
    fireEvent.click(screen.getByTestId("lms-period-confirm-renew"));
    await waitFor(() => expect(api.renewClientModule).toHaveBeenCalledWith("c1", "LMS", "TRX-991"));

    fireEvent.click(await screen.findByTestId("lms-period-renew"));
    fireEvent.click(screen.getByTestId("lms-period-confirm-renew"));
    await waitFor(() => expect(api.renewClientModule).toHaveBeenCalledTimes(2));
    expect(vi.mocked(api.renewClientModule).mock.calls[1]?.[2]).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("names the module an old client's period lives on", async () => {
    vi.mocked(api.getLmsAcademy).mockResolvedValue(withPeriod({ standing: ended, module: "MANAGEMENT" }));
    vi.mocked(api.renewClientModule).mockImplementation(async (_c, _m, ref) => renewal(ref));
    render(wrap(["platform.manage", "academy_billing.manage"]));

    fireEvent.click(await screen.findByTestId("lms-period-renew"));
    fireEvent.click(screen.getByTestId("lms-period-confirm-renew"));
    await waitFor(() => expect(api.renewClientModule).toHaveBeenCalledTimes(1));
    expect(vi.mocked(api.renewClientModule).mock.calls[0]?.[1]).toBe("MANAGEMENT");
  });
});
