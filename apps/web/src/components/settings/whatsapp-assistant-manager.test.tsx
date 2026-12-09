import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { beforeEach, describe, expect, it, vi } from "vitest";
import enMessages from "../../../messages/en.json";
import { ToastProvider } from "@/components/ui/toast";
import { ApiError } from "@/lib/api";
import { WhatsAppAssistantManager } from "./whatsapp-assistant-manager";

// WhatsApp page → the assistant: make the one group, pick the summary's hours, send one now, see
// what went out, unlink.

vi.mock("@/lib/whatsapp-assistant-api", () => ({
  getAssistant: vi.fn(),
  createAssistantGroup: vi.fn(),
  linkAssistantNumber: vi.fn(),
  updateAssistant: vi.fn(),
  sendAssistantSummaryNow: vi.fn(),
  unlinkAssistant: vi.fn(),
}));

import * as api from "@/lib/whatsapp-assistant-api";

const m = enMessages.whatsappAssistant;

const state = (
  over: Partial<NonNullable<api.AssistantState["assistant"]>> | null = {},
  messages: api.AssistantMessage[] = [],
): api.AssistantState => ({
  assistant:
    over === null
      ? null
      : {
          mode: "GROUP",
          group_name: "Daily summary",
          recipient_phone: null,
          invite_link: "https://chat.whatsapp.com/ABC",
          digest_times: ["08:00"],
          digest_lessons: true,
          digest_trials: true,
          digest_show_status: true,
          digest_compact: false,
          replies_enabled: true,
          is_active: true,
          ...over,
        },
  timezone: "Africa/Cairo",
  menu: "1 - summary\n2 - trials",
  replies_per_hour: 30,
  messages,
});

function renderManager() {
  render(
    <NextIntlClientProvider locale="en" messages={enMessages}>
      <ToastProvider>
        <WhatsAppAssistantManager />
      </ToastProvider>
    </NextIntlClientProvider>,
  );
}

describe("WhatsAppAssistantManager", () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it("makes the group from a name and the members' numbers", async () => {
    vi.mocked(api.getAssistant).mockResolvedValue(state(null));
    vi.mocked(api.createAssistantGroup).mockResolvedValue(state());
    renderManager();

    const create = await screen.findByTestId("assistant-create-button");
    expect(create).toBeDisabled();
    await userEvent.type(screen.getByTestId("assistant-name"), "Daily summary");
    await userEvent.type(
      screen.getByTestId("assistant-members"),
      "+201001234567\n+201112223334",
    );
    await userEvent.click(create);

    expect(api.createAssistantGroup).toHaveBeenCalledWith({
      name: "Daily summary",
      members: ["+201001234567", "+201112223334"],
    });
    expect(await screen.findByTestId("assistant-group-name")).toHaveTextContent(
      "Daily summary",
    );
  });

  it("says to link the number when WhatsApp is not connected", async () => {
    vi.mocked(api.getAssistant).mockResolvedValue(state(null));
    vi.mocked(api.createAssistantGroup).mockRejectedValue(
      new ApiError(409, "Link the WhatsApp number first.", {
        error: "not_connected",
      }),
    );
    renderManager();

    await userEvent.type(await screen.findByTestId("assistant-name"), "G");
    await userEvent.type(
      screen.getByTestId("assistant-members"),
      "+201001234567",
    );
    await userEvent.click(screen.getByTestId("assistant-create-button"));

    expect(await screen.findByText(m.errors.not_connected)).toBeInTheDocument();
  });

  it("adds and removes an hour of the daily summary", async () => {
    vi.mocked(api.getAssistant).mockResolvedValue(state());
    vi.mocked(api.updateAssistant).mockResolvedValue(
      state({ digest_times: ["08:00", "21:00"] }),
    );
    renderManager();

    // A 24-hour clock whatever the device: hour and minute are two lists.
    await userEvent.selectOptions(
      await screen.findByTestId("assistant-new-hour"),
      "21",
    );
    await userEvent.selectOptions(
      screen.getByTestId("assistant-new-minute"),
      "30",
    );
    await userEvent.selectOptions(
      screen.getByTestId("assistant-new-minute"),
      "00",
    );
    await userEvent.click(screen.getByTestId("assistant-add-time"));
    expect(api.updateAssistant).toHaveBeenLastCalledWith({
      digest_times: ["08:00", "21:00"],
    });

    await waitFor(() =>
      expect(screen.getByTestId("assistant-times")).toHaveTextContent("21:00"),
    );
    await userEvent.click(screen.getByRole("button", { name: "Remove 08:00" }));
    expect(api.updateAssistant).toHaveBeenLastCalledWith({
      digest_times: ["21:00"],
    });
  });

  it("switches a part of the summary and the answers off, and sends a summary now", async () => {
    vi.mocked(api.getAssistant).mockResolvedValue(state());
    vi.mocked(api.updateAssistant).mockResolvedValue(state());
    vi.mocked(api.sendAssistantSummaryNow).mockResolvedValue(state());
    renderManager();

    await userEvent.click(await screen.findByTestId("assistant-digest-trials"));
    expect(api.updateAssistant).toHaveBeenLastCalledWith({
      digest_trials: false,
    });
    await userEvent.click(screen.getByTestId("assistant-replies"));
    expect(api.updateAssistant).toHaveBeenLastCalledWith({
      replies_enabled: false,
    });

    await userEvent.click(screen.getByTestId("assistant-send-now"));
    expect(api.sendAssistantSummaryNow).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("assistant-menu")).toHaveTextContent(
      "1 - summary",
    );
  });

  it("lists what was sent, who asked, and what did not go", async () => {
    vi.mocked(api.getAssistant).mockResolvedValue(
      state({}, [
        {
          id: "1",
          kind: "REPLY",
          command: "statuses",
          asked_by_name: "Ahmed",
          asked_by_phone: "2010",
          status: "SENT",
          error: null,
          created_at: "2026-12-08T19:00:00Z",
        },
        {
          id: "2",
          kind: "DIGEST",
          command: "summary",
          asked_by_name: null,
          asked_by_phone: null,
          status: "FAILED",
          error: "http_409",
          created_at: "2026-12-08T06:00:00Z",
        },
      ]),
    );
    renderManager();

    const log = await screen.findByTestId("assistant-log");
    expect(log).toHaveTextContent(m.commands.statuses);
    expect(log).toHaveTextContent("asked by Ahmed");
    expect(log).toHaveTextContent("21:00"); // 19:00 UTC on the academy's Cairo clock
    expect(log).toHaveTextContent(m.log.kinds.DIGEST);
    expect(log).toHaveTextContent(m.log.failed);
  });

  it("links one private number instead of a group, with no answers section and the outcomes switch", async () => {
    vi.mocked(api.getAssistant).mockResolvedValue(state(null));
    const number = state({
      mode: "NUMBER",
      group_name: null,
      recipient_phone: "201001234567",
      invite_link: null,
    });
    vi.mocked(api.linkAssistantNumber).mockResolvedValue(number);
    vi.mocked(api.updateAssistant).mockResolvedValue(number);
    renderManager();

    await userEvent.click(await screen.findByTestId("assistant-target-NUMBER"));
    await userEvent.type(
      screen.getByTestId("assistant-phone"),
      "+201001234567",
    );
    await userEvent.click(screen.getByTestId("assistant-link-number"));

    expect(api.linkAssistantNumber).toHaveBeenCalledWith("+201001234567");
    expect(await screen.findByTestId("assistant-group-name")).toHaveTextContent(
      "+201001234567",
    );
    expect(screen.queryByTestId("assistant-replies")).not.toBeInTheDocument();

    await userEvent.click(screen.getByTestId("assistant-digest-status"));
    expect(api.updateAssistant).toHaveBeenLastCalledWith({
      digest_show_status: false,
    });

    await userEvent.click(screen.getByTestId("assistant-digest-compact"));
    expect(api.updateAssistant).toHaveBeenLastCalledWith({
      digest_compact: true,
    });
  });

  it("unlinks only after a second, explicit click", async () => {
    vi.mocked(api.getAssistant).mockResolvedValue(state());
    vi.mocked(api.unlinkAssistant).mockResolvedValue(state(null));
    renderManager();

    await userEvent.click(await screen.findByTestId("assistant-unlink"));
    expect(api.unlinkAssistant).not.toHaveBeenCalled();
    await userEvent.click(screen.getByTestId("assistant-unlink-confirm"));

    expect(api.unlinkAssistant).toHaveBeenCalledTimes(1);
    expect(await screen.findByTestId("assistant-create")).toBeInTheDocument();
  });
});
