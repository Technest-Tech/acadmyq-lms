import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import ar from "../../../../messages/ar.json";
import { coursePlatform, detail, service } from "../testing";
import { quietDay } from "../testing-answers";
import { openPanel } from "../testing-panel";
import { groupFeatures } from "./features";
import { ClientFileScreen } from "./screen";

// «الخدمات والربط»: the one place a client's services, limits, features and connections are changed.

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/admin/clients/c1",
  useSearchParams: () => new URLSearchParams("tab=services"),
}));
vi.mock("@/lib/api", async (actual) => (await import("../testing")).offline(await actual<typeof import("@/lib/api")>()));
vi.mock("@/lib/sales-api", async (actual) => (await import("../testing")).offline(await actual<typeof import("@/lib/sales-api")>()));
vi.mock("@/lib/company-api", async (actual) => (await import("../testing")).offline(await actual<typeof import("@/lib/company-api")>()));
vi.mock("@/lib/support-api", async (actual) => (await import("../testing")).offline(await actual<typeof import("@/lib/support-api")>()));

import * as api from "@/lib/api";

const text = ar.platform.file;
const trial = (over: Partial<api.ModuleSubscription> = {}) => service({ is_trial: true, trial_end: "2026-12-25T10:00:00Z", ...over });

beforeEach(quietDay);

const open = async (client: api.ClientDetail = detail(), permissions?: string[]) => {
  vi.mocked(api.getClient).mockResolvedValue(client);
  const view = openPanel(<ClientFileScreen clientId="c1" />, permissions);
  await screen.findByTestId("client-services");
  return view;
};
const submit = (dialog: string) => userEvent.click(within(screen.getByTestId(dialog)).getByTestId("form-submit"));

describe("a client's services", () => {
  it("lists what its kind may hold, and offers neither video nor courses to a school", async () => {
    await open(detail({ modules: [trial()] }));
    expect(screen.getByTestId("module-row-MANAGEMENT")).toHaveTextContent("3");
    expect(screen.getByTestId("enable-WHATSAPP")).toBeInTheDocument();
    expect(screen.queryByTestId("module-row-VIDEO")).toBeNull();
    expect(screen.queryByTestId("module-row-LMS")).toBeNull();
  });

  it("never hides one it holds, retired or sold by hand", async () => {
    await open(detail({ modules: [service(), service({ module: "VIDEO" }), service({ module: "LMS" })] }));
    expect(screen.getByTestId("module-row-VIDEO")).toBeInTheDocument();
    expect(screen.getByTestId("module-row-LMS")).toBeInTheDocument();
  });

  it("changes nothing for someone without the right to billing", async () => {
    await open(detail({ modules: [trial()] }), ["academy.read"]);
    expect(within(screen.getByTestId("client-modules")).queryAllByRole("button")).toEqual([]);
    expect(screen.getByTestId("feature-invoicing")).toBeDisabled();
    expect(screen.queryByTestId("client-profile-open")).toBeNull();
    expect(screen.queryByTestId("open-gateway")).toBeNull();
  });

  it("turns one on as a trial, at the platform's own price", async () => {
    vi.mocked(api.getPlatformSettings).mockResolvedValue({ settings: { module_pricing: { WHATSAPP: { price_minor: 40_000, currency: "EGP" } } } } as never);
    vi.mocked(api.enableClientModule).mockResolvedValue({} as never);
    await open();
    await userEvent.click(screen.getByTestId("enable-WHATSAPP"));
    await submit("enable-service");
    await waitFor(() =>
      expect(api.enableClientModule).toHaveBeenCalledWith("c1", "WHATSAPP", {
        mode: "trial",
        price_minor: 40_000,
        currency: "EGP",
        billing_interval: "MONTHLY",
        trial_days: 5,
      }),
    );
    expect(api.getClient).toHaveBeenCalledTimes(2);
  });

  it("refuses a trial of no days before asking the server", async () => {
    await open();
    await userEvent.click(screen.getByTestId("enable-WHATSAPP"));
    const days = within(screen.getByTestId("enable-service")).getByRole("spinbutton");
    await userEvent.clear(days);
    await userEvent.type(days, "0");
    await submit("enable-service");
    expect(await screen.findByRole("alert")).toHaveTextContent(text.service.daysWrong);
    expect(api.enableClientModule).not.toHaveBeenCalled();
  });

  it("extends a trial by the days typed", async () => {
    vi.mocked(api.extendClientModuleTrial).mockResolvedValue({} as never);
    await open(detail({ modules: [trial()] }));
    await userEvent.click(screen.getByTestId("extend-MANAGEMENT"));
    const days = within(screen.getByTestId("extend-service")).getByRole("spinbutton");
    await userEvent.clear(days);
    await userEvent.type(days, "10");
    await submit("extend-service");
    await waitFor(() => expect(api.extendClientModuleTrial).toHaveBeenCalledWith("c1", "MANAGEMENT", 10));
  });

  it("ends a trial by the agreement when there is none yet, and by a confirmation when there is", async () => {
    vi.mocked(api.activateClientModule).mockResolvedValue({} as never);
    vi.mocked(api.getClientAccount).mockResolvedValue({ account: null } as never);
    const first = await open(detail({ account: null, modules: [trial()] }));
    await userEvent.click(screen.getByTestId("activate-MANAGEMENT"));
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    expect(screen.queryByTestId("activate-service")).toBeNull();
    expect(api.activateClientModule).not.toHaveBeenCalled();
    first.unmount();

    quietDay();
    vi.mocked(api.activateClientModule).mockResolvedValue({} as never);
    await open(detail({ modules: [trial()] }));
    await userEvent.click(screen.getByTestId("activate-MANAGEMENT"));
    await submit("activate-service");
    await waitFor(() => expect(api.activateClientModule).toHaveBeenCalledWith("c1", "MANAGEMENT"));
  });

  it("says what pausing and removing do before either is done", async () => {
    vi.mocked(api.pauseClientModule).mockResolvedValue({} as never);
    await open(detail({ modules: [service(), service({ module: "WHATSAPP" })] }));
    await userEvent.click(screen.getByTestId("more-WHATSAPP"));
    const dialog = screen.getByTestId("stop-service");
    expect(dialog).toHaveTextContent(text.service.pauseExplain);
    expect(dialog).toHaveTextContent(text.service.removeExplain);
    expect(api.pauseClientModule).not.toHaveBeenCalled();
    await userEvent.click(screen.getByTestId("pause-WHATSAPP"));
    await waitFor(() => expect(api.pauseClientModule).toHaveBeenCalledWith("c1", "WHATSAPP"));
    expect(api.endClientModule).not.toHaveBeenCalled();
  });
});

describe("a client's features", () => {
  const stored = service({ overrides: { disabled: ["certificates"], limits: { maxStudents: 120 } } as never });

  it("shows what was switched off, and saves the change in one press", async () => {
    vi.mocked(api.updateClientModuleFeatures).mockResolvedValue({} as never);
    await open(detail({ modules: [stored] }));
    expect(screen.getByTestId("feature-invoicing")).toBeChecked();
    expect(screen.getByTestId("feature-certificates")).not.toBeChecked();
    expect(screen.getByTestId("cap-maxStudents")).toHaveValue(120);
    // Nothing to save until something is changed.
    expect(screen.queryByTestId("save-MANAGEMENT")).toBeNull();

    await userEvent.click(screen.getByTestId("feature-invoicing"));
    await userEvent.click(screen.getByTestId("save-MANAGEMENT"));
    await waitFor(() =>
      expect(api.updateClientModuleFeatures).toHaveBeenCalledWith("c1", "MANAGEMENT", {
        disabled: ["certificates", "invoicing"],
        enabled: [],
        limits: { maxStudents: 120 },
      }),
    );
  });

  it("keeps an extra off until it is switched on, and sends it apart from what was switched off", async () => {
    vi.mocked(api.updateClientModuleFeatures).mockResolvedValue({} as never);
    await open(detail({ modules: [stored] }));
    expect(screen.getByTestId("feature-accounting")).not.toBeChecked();
    await userEvent.click(screen.getByTestId("feature-accounting"));
    await userEvent.clear(screen.getByTestId("cap-maxStudents"));
    await userEvent.click(screen.getByTestId("save-MANAGEMENT"));
    // An empty limit is no limit.
    await waitFor(() =>
      expect(api.updateClientModuleFeatures).toHaveBeenCalledWith("c1", "MANAGEMENT", { disabled: ["certificates"], enabled: ["accounting"], limits: {} }),
    );
  });

  it("puts everything back as it is stored", async () => {
    await open(detail({ modules: [stored] }));
    await userEvent.click(screen.getByTestId("feature-certificates"));
    await userEvent.click(within(screen.getByTestId("dirty-MANAGEMENT")).getByRole("button", { name: text.features.undo }));
    expect(screen.getByTestId("feature-certificates")).not.toBeChecked();
    expect(screen.queryByTestId("dirty-MANAGEMENT")).toBeNull();
  });

  it("shelves a feature nobody has shelved yet under the others, and the extras last", () => {
    expect(groupFeatures(["brand_new", "accounting", "payroll", "trials"], ["accounting"])).toEqual([
      { group: "teaching", keys: ["trials"] },
      { group: "money", keys: ["payroll"] },
      { group: "other", keys: ["brand_new"] },
      { group: "optIn", keys: ["accounting"] },
    ]);
  });
});

describe("the kind of school a client is run as", () => {
  const plan = (over: Partial<api.ClientProfileChange> = {}): api.ClientProfileChange => ({
    from: "QURAN",
    to: "CENTRE",
    turned_on: ["centre", "accounting"],
    turned_off: ["supervision"],
    blocker: null,
    has_management: true,
    ...over,
  });

  it("says what would change first, and switches only on the confirmation", async () => {
    vi.mocked(api.updateClientProfile).mockResolvedValue(plan());
    await open();
    await userEvent.click(screen.getByTestId("client-profile-open"));
    expect(await screen.findByTestId("profile-turnedOn")).toBeInTheDocument();
    expect(screen.getByTestId("profile-turnedOff")).toBeInTheDocument();
    expect(vi.mocked(api.updateClientProfile).mock.calls).toEqual([["c1", "CENTRE", true]]);

    await userEvent.click(screen.getByTestId("client-profile-confirm"));
    await waitFor(() => expect(api.updateClientProfile).toHaveBeenLastCalledWith("c1", "CENTRE"));
    await waitFor(() => expect(screen.queryByTestId("profile-dialog")).toBeNull());
  });

  it("offers a centre the way back to a Quran academy", async () => {
    vi.mocked(api.updateClientProfile).mockResolvedValue(plan());
    await open(detail({ profile: "CENTRE" }));
    await userEvent.click(screen.getByTestId("client-profile-open"));
    await waitFor(() => expect(api.updateClientProfile).toHaveBeenCalledWith("c1", "QURAN", true));
  });

  it("says why it cannot, while hour packages are still open", async () => {
    vi.mocked(api.updateClientProfile).mockResolvedValue(plan({ blocker: { code: "open_packages", count: 4 } }));
    await open();
    await userEvent.click(screen.getByTestId("client-profile-open"));
    expect(await screen.findByTestId("client-profile-blocked")).toHaveTextContent("4");
    expect(screen.getByTestId("client-profile-confirm")).toBeDisabled();
  });
});

describe("a course platform's limits", () => {
  const GIB = 1024 ** 3;
  const platform = detail({ client: { client_type: "LMS" }, modules: [service({ module: "LMS" })] });
  const storage = (used: number, state: string) => ({ storage: { used_bytes: used, limit_bytes: 5 * GIB, percent: 0, state, over_bytes: 0, near_percent: 80 } }) as never;

  it("measures the storage in the unit its limit is counted in", async () => {
    vi.mocked(api.getLmsAcademy).mockResolvedValue(coursePlatform(storage(5 * GIB, "full")));
    await open(platform);
    expect(screen.getByTestId("usage-storage")).toHaveTextContent("5 / 5");
    expect(screen.getByTestId("client-usage")).toHaveTextContent(text.usage.full);
  });

  it("says there is no limit where there is none", async () => {
    vi.mocked(api.getLmsAcademy).mockResolvedValue(coursePlatform({ academy: { lms_limits: {}, lms_overrides: null } }));
    await open(platform);
    expect(screen.getByTestId("usage-storage")).toHaveTextContent(ar.platform.noLimit);
  });

  it("saves the limits typed, leaves the empty ones to the plan, and asks why", async () => {
    vi.mocked(api.setLmsLimits).mockResolvedValue({} as never);
    await open(platform);
    await userEvent.click(screen.getByTestId("lms-limits-open"));
    const dialog = within(screen.getByTestId("limits-dialog"));
    const learners = dialog.getByLabelText(new RegExp(text.usage.limit.learners));
    await userEvent.type(learners, "50");
    await submit("limits-dialog");
    expect(api.setLmsLimits).not.toHaveBeenCalled();
    await userEvent.type(dialog.getByLabelText(new RegExp(text.usage.reason)), "Agreed on the phone");
    await submit("limits-dialog");
    await waitFor(() => expect(api.setLmsLimits).toHaveBeenCalledWith("c1", { maxStorageGb: 5, maxLearners: 50 }, "Agreed on the phone"));
  });

  it("stops new sales with a reason, and offers to resume them once stopped", async () => {
    vi.mocked(api.setLmsSales).mockResolvedValue({} as never);
    vi.mocked(api.getLmsAcademy).mockResolvedValue(coursePlatform());
    await open(platform);
    expect(screen.getByTestId("usage-sale")).toHaveTextContent(text.usage.open);
    vi.mocked(api.getLmsAcademy).mockResolvedValue(coursePlatform({ academy: { sales_paused_at: "2026-12-22T10:00:00Z" } }));
    await userEvent.click(screen.getByTestId("lms-sales-open"));
    const dialog = within(screen.getByTestId("sales-dialog"));
    expect(screen.getByTestId("sales-dialog")).toHaveTextContent(text.usage.stopExplain);
    await userEvent.type(dialog.getByLabelText(new RegExp(text.usage.reason)), "A refund dispute");
    await submit("sales-dialog");
    await waitFor(() => expect(api.setLmsSales).toHaveBeenCalledWith("c1", true, "A refund dispute"));
    await waitFor(() => expect(screen.getByTestId("usage-sale")).toHaveTextContent(text.usage.stopped));
    expect(screen.getByTestId("lms-sales-open")).toHaveTextContent(text.usage.resume);
  });

  it("names the limits a trial brought with it, which are not this client's own", async () => {
    const own = { maxCourses: 2, maxLearners: 25, maxStorageGb: 5 };
    vi.mocked(api.getLmsAcademy).mockResolvedValue(coursePlatform({ academy: { lms_limits: own, lms_overrides: null, lms_trial_limits: own } }));
    await open(platform);
    await userEvent.click(screen.getByTestId("lms-limits-open"));
    const learners = within(screen.getByTestId("limits-dialog")).getByLabelText(new RegExp(text.usage.limit.learners));
    expect(learners).toHaveValue(null);
    expect(learners.closest("label")).toHaveTextContent("25");
  });
});

describe("a client's connections", () => {
  const whatsapp = { academy_id: "c1", wasender_session_status: "connected", type2_lessons_enabled: false, sent_count: 40, failed_count: 2, api_key_count: 0 };

  it("says whether its number is connected, and switches its lesson reminders on after a confirmation", async () => {
    vi.mocked(api.getAutomationOverview).mockResolvedValue({ academies: [whatsapp as never] });
    vi.mocked(api.updateAcademyAutomation).mockResolvedValue({} as never);
    await open(detail({ modules: [service(), service({ module: "WHATSAPP" })] }));
    const box = await screen.findByTestId("wa-reminder").then(() => screen.getByTestId("client-whatsapp"));
    expect(box).toHaveTextContent(text.whatsapp.connected);
    expect(box).toHaveTextContent("40");
    await userEvent.click(screen.getByTestId("wa-reminder"));
    expect(api.updateAcademyAutomation).not.toHaveBeenCalled();
    await submit("reminder-dialog");
    await waitFor(() => expect(api.updateAcademyAutomation).toHaveBeenCalledWith("c1", { type2_lessons_enabled: true }));
  });

  it("shows the client's own domain once it works, and the one still waiting beside it", async () => {
    vi.mocked(api.getClientDomains).mockResolvedValue({
      enabled: true,
      instructions: { origin_ip: "", cname_target: null },
      subdomain: "bright",
      domains: [
        { host: "old.test", status: "LIVE", is_primary: false },
        { host: "bright.test", status: "LIVE", is_primary: true },
        { host: "next.test", status: "PENDING", is_primary: false },
      ] as never,
    });
    vi.mocked(api.getClientXpay).mockResolvedValue({ xpay: { is_active: true, configured: true, mode: "live" } } as never);
    await open();
    const box = screen.getByTestId("client-address");
    await waitFor(() => expect(box).toHaveTextContent("bright.test"));
    expect(box).toHaveTextContent("next.test");
    expect(box).toHaveTextContent(text.address.on);
    expect(screen.getByTestId("open-domains")).toHaveAttribute("href", "/admin/clients/c1?tab=services&view=domains");
  });
});
