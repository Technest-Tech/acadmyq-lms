import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import ar from "../../../messages/ar.json";
import { NewClientDialog } from "./new-client";
import { client } from "./testing";
import { quietDay } from "./testing-answers";
import type { Scope } from "./scope";
import { InScope, openPanel } from "./testing-panel";

// «إضافة عميل» in three steps: what it takes, who to call, what it pays. A WhatsApp-only client has no login.

const nav = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: nav.push, replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/admin/clients/new",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/lib/api", async (actual) => (await import("./testing")).offline(await actual<typeof import("@/lib/api")>()));
vi.mock("@/lib/sales-api", async (actual) => (await import("./testing")).offline(await actual<typeof import("@/lib/sales-api")>()));
vi.mock("@/lib/company-api", async (actual) => (await import("./testing")).offline(await actual<typeof import("@/lib/company-api")>()));
vi.mock("@/lib/support-api", async (actual) => (await import("./testing")).offline(await actual<typeof import("@/lib/support-api")>()));

import * as api from "@/lib/api";

const wrong = ar.platform.addClient.wrong;
const type = (id: string, value: string) => userEvent.type(screen.getByTestId(id), value);
const next = () => userEvent.click(screen.getByTestId("create-next"));
const create = () => userEvent.click(screen.getByTestId("create-submit"));

beforeEach(() => {
  quietDay();
  vi.mocked(api.listClients).mockResolvedValue({ clients: [client("old", { name: "Taken Academy" })] } as never);
  vi.mocked(api.getAcademyTypes).mockResolvedValue({ academyTypes: [{ id: "t-quran", code: "QURAN" }, { id: "t-centre", code: "CENTRE" }] } as never);
  vi.mocked(api.getPlatformSettings).mockResolvedValue({
    settings: { module_pricing: { MANAGEMENT: { price_minor: 99_900, currency: "EGP" }, WHATSAPP: { price_minor: 20_000, currency: "EGP" } } },
  } as never);
  vi.mocked(api.createAcademy).mockResolvedValue({ academyId: "new-1" } as never);
  vi.mocked(api.createWhatsappOnlyClient).mockResolvedValue({ clientId: "wa-1" });
  vi.mocked(api.setClientAgreement).mockResolvedValue({} as never);
});

const open = async (scope: Scope = "all") => {
  openPanel(
    <InScope scope={scope}>
      <NewClientDialog />
    </InScope>,
  );
  await screen.findByTestId("new-client-screen");
};
const owner = async () => {
  await type("create-owner-name", "Omar Salem");
  await type("create-owner-phone", "+20 100 123 4567");
  await type("create-email", "omar@alnoor.test");
  await type("create-password", "longenough");
};

describe("adding a client", () => {
  it("offers the three services sold, and not video", async () => {
    await open();
    for (const kind of ["MANAGEMENT", "LMS", "WHATSAPP"]) expect(screen.getByTestId(`kind-${kind}`)).toBeInTheDocument();
    expect(screen.queryByTestId("kind-VIDEO")).toBeNull();
  });

  it("walks the three steps and creates a trial with everything typed", async () => {
    await open();
    await screen.findByTestId("create-school");
    await type("create-name", "Al-Noor Academy");
    await type("create-subdomain", "Al Noor!");
    expect(screen.getByTestId("create-subdomain")).toHaveValue("alnoor");
    await userEvent.click(screen.getByTestId("create-whatsapp"));
    await next();
    await owner();
    await next();

    // The platform's price for a month stands until another is typed, and a year is twelve of it.
    expect(screen.getByTestId("create-price")).toHaveValue(999);
    await userEvent.selectOptions(screen.getByTestId("create-interval"), "YEARLY");
    expect(screen.getByTestId("create-price")).toHaveValue(11_988);
    expect(screen.getByTestId("create-wa-price")).toHaveValue(2_400);
    await userEvent.clear(screen.getByTestId("create-price"));
    await type("create-price", "12000");
    await userEvent.clear(screen.getByTestId("create-trial-days"));
    await type("create-trial-days", "10");
    await userEvent.click(screen.getByTestId("create-modern"));
    expect(screen.getByTestId("create-summary")).toHaveTextContent("Al-Noor Academy");
    expect(screen.getByTestId("create-summary")).toHaveTextContent("14,400");
    await create();

    await waitFor(() =>
      expect(api.createAcademy).toHaveBeenCalledWith(
        expect.objectContaining({
          name: "Al-Noor Academy",
          academy_type_id: "t-quran",
          client_type: "MANAGEMENT",
          status: "TRIAL",
          trial_days: 10,
          subdomain: "alnoor",
          email: "omar@alnoor.test",
          password: "longenough",
          owner_name: "Omar Salem",
          owner_phone: "+20 100 123 4567",
          enable_features: ["modern_look"],
          modules: [
            { module: "MANAGEMENT", price_minor: 1_200_000, billing_interval: "YEARLY" },
            { module: "WHATSAPP", price_minor: 240_000, billing_interval: "YEARLY" },
          ],
        }),
      ),
    );
    // Its agreement is made when the trial ends, not before.
    expect(api.setClientAgreement).not.toHaveBeenCalled();
    await waitFor(() => expect(nav.push).toHaveBeenCalledWith("/admin/clients/new-1"));
  });

  it("does not move on with something missing, a name that is taken, or an address that cannot be used", async () => {
    await open();
    await waitFor(() => expect(api.listClients).toHaveBeenCalled());
    await next();
    expect(screen.getByRole("alert")).toHaveTextContent(wrong.name);
    await type("create-name", "Taken Academy");
    await next();
    expect(screen.getByRole("alert")).toHaveTextContent(wrong.taken);
    await type("create-name", " 2");
    await type("create-subdomain", "admin");
    await next();
    expect(screen.getByRole("alert")).toHaveTextContent(wrong.subdomain);
    await type("create-subdomain", "2");
    await next();
    expect(screen.getByTestId("step-owner")).toBeInTheDocument();

    await next();
    expect(screen.getByRole("alert")).toHaveTextContent(wrong.owner);
    await type("create-owner-name", "Omar");
    await type("create-owner-phone", "0100 123 4567");
    await type("create-email", "not-an-address");
    await next();
    expect(screen.getByRole("alert")).toHaveTextContent(wrong.email);
    expect(api.createAcademy).not.toHaveBeenCalled();
  });

  it("writes the agreement at once for a client that pays from today, and opens on it", async () => {
    await open("centre");
    await screen.findByTestId("create-school");
    expect(screen.getByTestId("create-school")).toHaveValue("CENTRE");
    await type("create-name", "Bright Centre");
    await next();
    await owner();
    await next();
    // A centre always has the modern look: there is nothing to switch on.
    expect(screen.queryByTestId("create-modern")).toBeNull();
    await userEvent.selectOptions(screen.getByTestId("create-start"), "paid");
    await create();

    await waitFor(() => expect(api.setClientAgreement).toHaveBeenCalled());
    const sent = vi.mocked(api.createAcademy).mock.calls[0]![0];
    expect(sent).toMatchObject({ academy_type_id: "t-centre", status: "ACTIVE" });
    expect(sent.enable_features).toBeUndefined();
    expect(sent.trial_days).toBeUndefined();
    expect(vi.mocked(api.setClientAgreement).mock.calls[0]).toMatchObject(["new-1", { plan: "MONTHLY", currency: "EGP", recurring: { amount_minor: 99_900 } }]);
    await waitFor(() => expect(nav.push).toHaveBeenCalledWith("/admin/clients/new-1?tab=subscription"));
  });

  it("still opens the client, and says so, when only its agreement could not be written", async () => {
    vi.mocked(api.setClientAgreement).mockRejectedValue(new Error("no book"));
    await open("whatsapp");
    await type("create-name", "Sunrise");
    await next();
    await userEvent.selectOptions(screen.getByTestId("create-start"), "paid");
    await create();
    expect(await screen.findByText(/no book/)).toBeInTheDocument();
    expect(nav.push).toHaveBeenCalledWith("/admin/clients/wa-1?tab=subscription");
  });

  it("creates a WhatsApp-only client in two steps, with no login", async () => {
    await open("whatsapp");
    expect(screen.getByTestId("kind-WHATSAPP")).toHaveAttribute("aria-pressed", "true");
    await type("create-name", "Sunrise Nursery");
    await next();
    expect(screen.queryByTestId("step-owner")).toBeNull();
    expect(screen.getByTestId("create-price")).toHaveValue(200);
    await create();
    await waitFor(() =>
      expect(api.createWhatsappOnlyClient).toHaveBeenCalledWith({ name: "Sunrise Nursery", mode: "trial", price_minor: 20_000, billing_interval: "MONTHLY", trial_days: 5 }),
    );
    expect(api.createAcademy).not.toHaveBeenCalled();
  });

  it("keeps everything typed when the server refuses", async () => {
    vi.mocked(api.createWhatsappOnlyClient).mockRejectedValue(new Error("refused"));
    await open("whatsapp");
    await type("create-name", "Sunrise");
    await next();
    await create();
    expect(await screen.findByRole("alert")).toHaveTextContent("refused");
    await userEvent.click(screen.getByTestId("create-back"));
    expect(screen.getByTestId("create-name")).toHaveValue("Sunrise");
    expect(nav.push).not.toHaveBeenCalled();
  });
});
