import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AuthContext } from "@/components/auth-provider";
import { ToastProvider } from "@/components/ui/toast";
import { authValue, makeSession } from "@/test/auth";
import enMessages from "../../../messages/en.json";
import { ClientAiCard } from "./client-ai-card";

// The Super Admin's side of the assistant: which model answers a client, its monthly ceiling, and
// what the month has cost so far.

vi.mock("@/lib/assistant-api", async (importActual) => ({
  ...(await importActual<typeof import("@/lib/assistant-api")>()),
  getClientAi: vi.fn(),
  saveClientAi: vi.fn(),
}));

import * as api from "@/lib/assistant-api";

const T = enMessages.clients.detail.ai;

const state = (over: Partial<api.ClientAi> = {}): api.ClientAi => ({
  enabled: true,
  settings: { model: "claude-haiku-5-5", cap_cents: 300, on_cap: "downgrade" },
  models: [
    { id: "claude-haiku-5-5", label: "Haiku 5.5", input: 0.1, output: 0.5 },
    { id: "claude-sonnet-5-6", label: "Sonnet 5.6", input: 2, output: 10 },
  ],
  downgrade_at_percent: 80,
  month: {
    label: "2026-12",
    state: "ok",
    answering_model: "claude-haiku-5-5",
    spent_micros: 1_279,
    cap_micros: 3_000_000,
    questions: 7,
    people: 2,
    calls: 15,
  },
  ...over,
});

const wrap = (permissions: string[]) => (
  <NextIntlClientProvider locale="en" messages={enMessages}>
    <AuthContext.Provider value={authValue(makeSession("SUPER_ADMIN", { permissions }))}>
      <ToastProvider>
        <ClientAiCard clientId="c1" />
      </ToastProvider>
    </AuthContext.Provider>
  </NextIntlClientProvider>
);

const MANAGER = ["academy.read", "academy_billing.manage"];

describe("ClientAiCard", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(api.getClientAi).mockResolvedValue(state());
  });

  it("shows what the month has cost, never rounding a real cost down to zero", async () => {
    render(wrap(MANAGER));

    expect(await screen.findByTestId("client-ai-spent")).toHaveTextContent("$0.001");
    const month = screen.getByTestId("client-ai-month");
    expect(month).toHaveTextContent("of $3.00");
    expect(month).toHaveTextContent(T.state.ok);
    expect(month).toHaveTextContent("Haiku 5.5");
    expect(screen.getByText(T.statusOn)).toBeInTheDocument();
  });

  it("saves a dearer model and a new ceiling in cents", async () => {
    const user = userEvent.setup();
    vi.mocked(api.saveClientAi).mockResolvedValue(
      state({ settings: { model: "claude-sonnet-5-6", cap_cents: 1250, on_cap: "stop" } }),
    );

    render(wrap(MANAGER));
    const save = await screen.findByTestId("client-ai-save");
    expect(save).toBeDisabled(); // nothing changed yet

    await user.selectOptions(screen.getByTestId("client-ai-model"), "claude-sonnet-5-6");
    await user.clear(screen.getByTestId("client-ai-cap"));
    await user.type(screen.getByTestId("client-ai-cap"), "12.5");
    await user.click(screen.getByTestId("client-ai-oncap-stop"));
    await user.click(save);

    await waitFor(() =>
      expect(api.saveClientAi).toHaveBeenCalledWith("c1", {
        model: "claude-sonnet-5-6",
        monthly_cap_cents: 1250,
        on_cap: "stop",
      }),
    );
    expect(await screen.findByText(T.saved)).toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId("client-ai-save")).toBeDisabled());
  });

  it("refuses a ceiling outside what the server takes", async () => {
    const user = userEvent.setup();

    render(wrap(MANAGER));
    await user.clear(await screen.findByTestId("client-ai-cap"));
    await user.type(screen.getByTestId("client-ai-cap"), "5000");

    expect(screen.getByText(T.capInvalid)).toBeInTheDocument();
    expect(screen.getByTestId("client-ai-save")).toBeDisabled();
  });

  it("says where to switch it on when the client does not have it, and what stopped it at the ceiling", async () => {
    vi.mocked(api.getClientAi).mockResolvedValue(
      state({
        enabled: false,
        month: { ...state().month, state: "capped", spent_micros: 3_000_000 },
      }),
    );

    render(wrap(MANAGER));

    expect(await screen.findByText(T.offHint)).toBeInTheDocument();
    expect(screen.getByText(T.statusOff)).toBeInTheDocument();
    expect(screen.getByTestId("client-ai-month")).toHaveTextContent(T.state.capped);
    expect(screen.getByTestId("client-ai-spent")).toHaveTextContent("$3.00");
  });

  it("is read-only for someone who cannot manage billing", async () => {
    render(wrap(["academy.read"]));

    expect(await screen.findByTestId("client-ai-model")).toBeDisabled();
    expect(screen.getByTestId("client-ai-cap")).toBeDisabled();
    expect(screen.queryByTestId("client-ai-save")).not.toBeInTheDocument();
  });
});
