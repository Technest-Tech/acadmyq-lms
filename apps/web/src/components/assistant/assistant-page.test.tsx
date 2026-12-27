import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AuthContext } from "@/components/auth-provider";
import { ApiError } from "@/lib/api";
import { authValue, makeSession } from "@/test/auth";
import enMessages from "../../../messages/en.json";
import { AssistantPage } from "./assistant-page";

// The panel's question box: what a person asks, what comes back, and what they are told when
// nothing can come back (the month is used up, too many questions, the service is down).

vi.mock("@/lib/assistant-api", async (importActual) => ({
  ...(await importActual<typeof import("@/lib/assistant-api")>()),
  getAssistant: vi.fn(),
  getAssistantConversation: vi.fn(),
  askAssistant: vi.fn(),
}));

import * as api from "@/lib/assistant-api";

const T = enMessages.assistant;

const home = (over: Partial<api.AssistantHome> = {}): api.AssistantHome => ({
  standing: { state: "ok", used_percent: 12 },
  conversations: [],
  ...over,
});

const reply = (over: Partial<api.AskResult> = {}): api.AskResult => ({
  status: "answered",
  answer: "Three families still owe 1,540.00 EGP.",
  error: null,
  conversation_id: "c-1",
  turn_id: "t-1",
  standing: { state: "ok", used_percent: 13 },
  ...over,
});

const wrap = (
  permissions: string[] = ["assistant.use", "invoice.read", "session.read", "student.read"],
  { role = "ACADEMY_OWNER", capabilities = ["ai.assistant"] }: { role?: Parameters<typeof makeSession>[0]; capabilities?: string[] } = {},
) => (
  <NextIntlClientProvider locale="en" messages={enMessages}>
    <AuthContext.Provider
      value={authValue(makeSession(role, { permissions, capabilities }))}
    >
      <AssistantPage />
    </AuthContext.Provider>
  </NextIntlClientProvider>
);

describe("AssistantPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.history.replaceState(null, "", "/assistant");
    vi.mocked(api.getAssistant).mockResolvedValue(home());
  });

  it("sends a typed question and shows the answer under it", async () => {
    const user = userEvent.setup();
    vi.mocked(api.askAssistant).mockResolvedValue(reply());
    // The page re-reads its list after an answer; by then the server's share has moved too.
    vi.mocked(api.getAssistant)
      .mockResolvedValueOnce(home())
      .mockResolvedValue(home({ standing: { state: "ok", used_percent: 13 } }));

    render(wrap());
    await screen.findByTestId("assistant-usage");
    await user.type(screen.getByTestId("assistant-input"), "Who has not paid?{Enter}");

    expect(await screen.findByTestId("assistant-answer")).toHaveTextContent("Three families still owe 1,540.00 EGP.");
    expect(api.askAssistant).toHaveBeenCalledWith("Who has not paid?", null);
    // The month's share moves with the answer, and the box is ready for the next question.
    expect(screen.getByTestId("assistant-usage")).toHaveTextContent("13%");
    expect(screen.getByTestId("assistant-input")).toHaveValue("");
  });

  it("keeps a follow-up in the same conversation, and a new conversation starts clean", async () => {
    const user = userEvent.setup();
    vi.mocked(api.askAssistant).mockResolvedValue(reply());

    render(wrap());
    await screen.findByTestId("assistant-usage");
    await user.type(screen.getByTestId("assistant-input"), "Lessons tomorrow?{Enter}");
    await screen.findByTestId("assistant-answer");
    await user.type(screen.getByTestId("assistant-input"), "And the day after?{Enter}");

    await waitFor(() => expect(api.askAssistant).toHaveBeenLastCalledWith("And the day after?", "c-1"));

    await user.click(screen.getByTestId("assistant-new"));
    expect(screen.queryByTestId("assistant-turn")).not.toBeInTheDocument();
    await user.type(screen.getByTestId("assistant-input"), "Unmarked lessons?{Enter}");
    await waitFor(() => expect(api.askAssistant).toHaveBeenLastCalledWith("Unmarked lessons?", null));
  });

  it("offers only the starters the person may read about", async () => {
    render(wrap(["assistant.use", "session.read"]));
    await screen.findByTestId("assistant-usage");

    expect(screen.getByTestId("assistant-suggestion-tomorrow")).toBeInTheDocument();
    expect(screen.getByTestId("assistant-suggestion-unmarked")).toBeInTheDocument();
    expect(screen.queryByTestId("assistant-suggestion-unpaid")).not.toBeInTheDocument();
    expect(screen.queryByTestId("assistant-suggestion-activeStudents")).not.toBeInTheDocument();
  });

  it("offers questions about the WhatsApp chats to the owner of an academy with the desks alone", async () => {
    const permissions = ["assistant.use", "settings.manage"];
    const desks = ["ai.assistant", "whatsapp.desks"];
    const owner = render(wrap(permissions, { capabilities: desks }));
    expect(await screen.findByTestId("assistant-suggestion-lateReplies")).toHaveTextContent(T.suggestions.lateReplies);
    expect(screen.getByTestId("assistant-suggestion-waReview")).toBeInTheDocument();
    owner.unmount();

    for (const who of [{ capabilities: ["ai.assistant"] }, { role: "SUPERVISOR" as const, capabilities: desks }]) {
      const page = render(wrap(permissions, who));
      await screen.findByTestId("assistant-usage");
      expect(screen.queryByTestId("assistant-suggestion-lateReplies")).not.toBeInTheDocument();
      expect(screen.queryByTestId("assistant-suggestion-waReview")).not.toBeInTheDocument();
      page.unmount();
    }
  });

  it("leads from an answer about the chats to the WhatsApp page", async () => {
    const user = userEvent.setup();
    vi.mocked(api.askAssistant).mockResolvedValue(reply({ answer: "Hana answered two late.", sources: ["whatsapp_replies", "whatsapp_messages"] }));
    render(wrap(["assistant.use", "settings.manage"], { capabilities: ["ai.assistant", "whatsapp.desks"] }));
    await user.click(await screen.findByTestId("assistant-suggestion-lateReplies"));
    const links = within(await screen.findByTestId("assistant-sources")).getAllByRole("link");
    expect(links.map((a) => a.getAttribute("href"))).toEqual(["/whatsapp"]);
  });

  it("leads from an answer about who is still to pay to the bills, the CRM, the packages and WhatsApp", async () => {
    const user = userEvent.setup();
    vi.mocked(api.askAssistant).mockResolvedValue(reply({ sources: ["whatsapp_payment_requests", "bills", "leads", "packages"] }));
    render(wrap(["assistant.use", "settings.manage", "invoice.read", "crm.read", "package.read"], { capabilities: ["ai.assistant", "whatsapp.desks"] }));
    await user.click(await screen.findByTestId("assistant-suggestion-lateReplies"));
    const links = within(await screen.findByTestId("assistant-sources")).getAllByRole("link");
    expect(links.map((a) => a.getAttribute("href"))).toEqual(["/whatsapp", "/invoices", "/crm", "/packages"]);
  });

  it("asks a starter when it is pressed", async () => {
    const user = userEvent.setup();
    vi.mocked(api.askAssistant).mockResolvedValue(reply());

    render(wrap());
    await user.click(await screen.findByTestId("assistant-suggestion-unpaid"));

    await waitFor(() => expect(api.askAssistant).toHaveBeenCalledWith(T.suggestions.unpaid, null));
  });

  it("says the month is used up and takes no more questions", async () => {
    vi.mocked(api.getAssistant).mockResolvedValue(home({ standing: { state: "capped", used_percent: 100 } }));

    render(wrap());

    expect(await screen.findByTestId("assistant-capped")).toHaveTextContent(T.note.capped);
    expect(screen.getByTestId("assistant-input")).toBeDisabled();
    expect(screen.getByTestId("assistant-send")).toBeDisabled();
    expect(screen.queryByTestId("assistant-suggestion-unpaid")).not.toBeInTheDocument();
  });

  it("explains a question that hit the month's ceiling while the page was open", async () => {
    const user = userEvent.setup();
    vi.mocked(api.askAssistant).mockResolvedValue(
      reply({ status: "capped", answer: null, error: "cap_reached", turn_id: null, standing: { state: "capped", used_percent: 100 } }),
    );

    render(wrap());
    await screen.findByTestId("assistant-usage");
    await user.type(screen.getByTestId("assistant-input"), "Who has not paid?{Enter}");

    expect(await screen.findByTestId("assistant-note")).toHaveTextContent(T.note.capped);
    expect(screen.getByTestId("assistant-input")).toBeDisabled();
  });

  it("offers another try when no answer could be given, and tells a slowed-down asker to wait", async () => {
    const user = userEvent.setup();
    vi.mocked(api.askAssistant)
      .mockResolvedValueOnce(reply({ status: "failed", answer: null, error: "overloaded" }))
      .mockResolvedValueOnce(reply());

    render(wrap());
    await screen.findByTestId("assistant-usage");
    await user.type(screen.getByTestId("assistant-input"), "Who has not paid?{Enter}");

    const note = await screen.findByTestId("assistant-note");
    expect(note).toHaveTextContent(T.note.failed);
    await user.click(within(note).getByRole("button", { name: T.retry }));
    expect(await screen.findByTestId("assistant-answer")).toBeInTheDocument();
    expect(api.askAssistant).toHaveBeenCalledTimes(2);
    // Answered where it stood: the question is not on the page twice.
    expect(screen.getAllByTestId("assistant-turn")).toHaveLength(1);

    vi.mocked(api.askAssistant).mockRejectedValueOnce(new ApiError(429, "Too Many Attempts."));
    await user.type(screen.getByTestId("assistant-input"), "Again?{Enter}");
    await waitFor(() =>
      expect(screen.getAllByTestId("assistant-note").some((el) => el.textContent?.includes(T.note.rateLimited))).toBe(true),
    );
  });

  it("opens one of the person's past conversations and continues it", async () => {
    const user = userEvent.setup();
    vi.mocked(api.getAssistant).mockResolvedValue(
      home({ conversations: [{ id: "c-9", title: "Who cancels most?", questions: 2, last_at: "2026-12-22T10:00:00Z" }] }),
    );
    vi.mocked(api.getAssistantConversation).mockResolvedValue({
      id: "c-9",
      turns: [
        { id: "t1", question: "Who cancels most?", answer: "Teacher Omar: 4 cancelled lessons.", status: "ANSWERED", created_at: "2026-12-22T10:00:00Z" },
        { id: "t2", question: "And last month?", answer: null, status: "FAILED", created_at: "2026-12-22T10:01:00Z" },
      ],
    });
    vi.mocked(api.askAssistant).mockResolvedValue(reply({ conversation_id: "c-9" }));

    render(wrap());
    await user.click(await screen.findByRole("button", { name: /Who cancels most\?/ }));

    expect(await screen.findByText("Teacher Omar: 4 cancelled lessons.")).toBeInTheDocument();
    expect(screen.getByTestId("assistant-note")).toHaveTextContent(T.note.failed);

    await user.type(screen.getByTestId("assistant-input"), "And this week?{Enter}");
    await waitFor(() => expect(api.askAssistant).toHaveBeenCalledWith("And this week?", "c-9"));
  });

  it("leads from an answer to the pages its numbers came from, and copies it", async () => {
    const user = userEvent.setup();
    vi.mocked(api.askAssistant).mockResolvedValue(reply({ sources: ["bills", "bills_summary", "salaries"] }));

    render(wrap());
    await screen.findByTestId("assistant-usage");
    await user.type(screen.getByTestId("assistant-input"), "Who has not paid?{Enter}");

    // One page for the two looks at the bills; none for salaries, which this person cannot open.
    const links = within(await screen.findByTestId("assistant-sources")).getAllByRole("link");
    expect(links.map((a) => a.getAttribute("href"))).toEqual(["/invoices"]);
    await user.click(screen.getByTestId("assistant-copy"));
    expect(await screen.findByText(T.copied)).toBeInTheDocument();
    expect(await navigator.clipboard.readText()).toBe("Three families still owe 1,540.00 EGP.");
  });

  it("comes back to the open conversation after a refresh, and forgets one that is gone", async () => {
    window.history.replaceState(null, "", "/assistant?c=c-9");
    vi.mocked(api.getAssistantConversation).mockResolvedValueOnce({
      id: "c-9",
      turns: [
        { id: "t1", question: "Trials?", answer: null, status: "FAILED", created_at: "2026-12-22T10:00:00Z" },
        { id: "t2", question: "Trials?", answer: "Two.", status: "ANSWERED", sources: ["trials"], created_at: "2026-12-22T10:01:00Z" },
      ],
    });
    const first = render(wrap());
    expect(await screen.findByTestId("assistant-answer")).toHaveTextContent("Two.");
    // The try that failed before it is not told again.
    expect(screen.getAllByTestId("assistant-turn")).toHaveLength(1);
    first.unmount();

    vi.mocked(api.getAssistantConversation).mockRejectedValueOnce(new ApiError(404, "Not found."));
    render(wrap());
    await waitFor(() => expect(window.location.search).toBe(""));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("groups past conversations by day and finds one by its words", async () => {
    const user = userEvent.setup();
    const ago = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
    vi.mocked(api.getAssistant).mockResolvedValue(
      home({ conversations: [0, 1, 3, 30, 31, 32, 33, 34].map((days, i) => ({ id: `c${i}`, title: `Question ${i}`, questions: 1, last_at: ago(days) })) }),
    );
    render(wrap());

    const past = await screen.findByTestId("assistant-past");
    await waitFor(() => expect(within(past).getAllByRole("heading").map((h) => h.textContent)).toEqual([T.group.today, T.group.yesterday, T.group.week, T.group.older]));
    await user.type(screen.getByTestId("assistant-search"), "question 3");
    expect(within(past).getAllByRole("button").map((b) => b.textContent)).toEqual(["Question 3"]);
  });

  it("does not send an empty or one-letter question", async () => {
    const user = userEvent.setup();

    render(wrap());
    await screen.findByTestId("assistant-usage");
    await user.type(screen.getByTestId("assistant-input"), "a{Enter}");

    expect(api.askAssistant).not.toHaveBeenCalled();
    expect(screen.getByTestId("assistant-send")).toBeDisabled();
  });
});
