import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { beforeEach, describe, expect, it, vi } from "vitest";
import enMessages from "../../../../messages/en.json";
import { ApiError } from "@/lib/api";
import { AutoFollow } from "./auto-follow";

// WhatsApp page → عين المدير → the forgotten customers' follow-up: its trial-run list and switch.

vi.mock("@/lib/whatsapp-desks-api", async (original) => ({
  ...(await original<typeof import("@/lib/whatsapp-desks-api")>()),
  getAutoFollowUps: vi.fn(),
  setAutoFollowUps: vi.fn(),
}));

import * as api from "@/lib/whatsapp-desks-api";

const m = enMessages.whatsappDesks.auto;

const page = (over: Partial<api.AutoFollow> = {}): api.AutoFollow => ({
  enabled: true,
  mode: "DRY",
  cap: 20,
  most: 2,
  gap_days: 3,
  hours: { from: 10, to: 20 },
  today: 1,
  week: { total: 2, by_kind: { UNANSWERED: 1, FORM: 1 }, by_lang: { ar: 1, fr: 1 } },
  rows: [
    { id: "r1", lead_id: "l1", who: "Test Parent", kind: "UNANSWERED", step: 1, lang: "ar", text: "السلام عليكم", status: "DRY", line: "Sales FR", at: "2026-05-16T10:00:00+00:00" },
    { id: "r2", lead_id: "l2", who: "", kind: "FORM", step: 2, lang: "fr", text: "Assalamou alaykoum", status: "DRY", line: null, at: "2026-05-16T09:00:00+00:00" },
  ],
  ...over,
});

const show = () =>
  render(
    <NextIntlClientProvider locale="en" messages={enMessages} timeZone="Africa/Cairo">
      <AutoFollow />
    </NextIntlClientProvider>,
  );

describe("AutoFollow", () => {
  beforeEach(() => vi.clearAllMocks());

  it("shows who would be written to, why, in which language, and says nothing is sent", async () => {
    vi.mocked(api.getAutoFollowUps).mockResolvedValue(page());
    show();

    expect(await screen.findByText(m.dry)).toBeInTheDocument();
    const first = screen.getByTestId("auto-follow-r1");
    expect(first).toHaveTextContent("Test Parent");
    expect(first).toHaveTextContent(m.kind.UNANSWERED);
    expect(first).toHaveTextContent(m.lang.ar);
    expect(first).toHaveTextContent("Sales FR");
    const second = screen.getByTestId("auto-follow-r2");
    expect(second).toHaveTextContent(m.noName);
    expect(second).toHaveTextContent(m.last);
    expect(second).toHaveTextContent(m.lang.fr);
    expect(screen.getByTestId("auto-follow-counts")).toHaveTextContent("1 of 20");
  });

  it("switches the trial run off and shows what the server sends back", async () => {
    vi.mocked(api.getAutoFollowUps).mockResolvedValue(page());
    vi.mocked(api.setAutoFollowUps).mockResolvedValue(page({ enabled: false, rows: [] }));
    show();

    await userEvent.click(await screen.findByTestId("auto-follow-switch"));

    await waitFor(() => expect(api.setAutoFollowUps).toHaveBeenCalledWith(false));
    expect(await screen.findByText(m.off)).toBeInTheDocument();
  });

  it("shows nothing where the academy does not have it", async () => {
    vi.mocked(api.getAutoFollowUps).mockRejectedValue(new ApiError(402, "not entitled"));
    const { container } = show();

    await waitFor(() => expect(api.getAutoFollowUps).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
  });
});
