import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import ar from "../../../../messages/ar.json";
import { client as plain, company, due, dues, payment, ticket } from "../testing";
import { quietDay } from "../testing-answers";
import { InScope, openPanel } from "../testing-panel";
import { AssistantScreen } from "./assistant-screen";

// «المساعد»: ready answers read off the panel's own data, and a talk with Claude about anything else.

const nav = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock("next/navigation", () => {
  const router = { push: nav.push, replace: vi.fn(), refresh: vi.fn() };
  const params = new URLSearchParams();
  return { useRouter: () => router, usePathname: () => "/admin/assistant", useSearchParams: () => params };
});
vi.mock("@/lib/api", async (actual) => (await import("../testing")).offline(await actual<typeof import("@/lib/api")>()));
vi.mock("@/lib/sales-api", async (actual) => (await import("../testing")).offline(await actual<typeof import("@/lib/sales-api")>()));
vi.mock("@/lib/company-api", async (actual) => (await import("../testing")).offline(await actual<typeof import("@/lib/company-api")>()));
vi.mock("@/lib/assistant-api", async (actual) => (await import("../testing")).offline(await actual<typeof import("@/lib/assistant-api")>()));
vi.mock("@/lib/support-api", async (actual) => (await import("../testing")).offline(await actual<typeof import("@/lib/support-api")>()));

import * as api from "@/lib/api";
import { askPlatformAssistant } from "@/lib/assistant-api";
import { getCompany } from "@/lib/company-api";
import { getSupportInbox } from "@/lib/support-api";

const text = ar.platform.assistant;
const client: typeof plain = (id, over) =>
  plain(id, { created_at: "2026-01-01T08:00:00Z", last_login_at: "2026-12-22T08:00:00Z", student_count: 0, teacher_count: 0, owner_name: null, owner_phone: null, account: { id: `acc-${id}` } as never, ...over });
const rows = (list: unknown[]) => ({ rows: list, total: list.length, page: 1, pageSize: 100 }) as never;
const answer = () => screen.getByTestId("assistant-answer");
const ask = async (question: string) => {
  const input = screen.getByTestId("assistant-input");
  await userEvent.clear(input);
  await userEvent.type(input, question);
  await userEvent.click(screen.getByTestId("assistant-send"));
};

beforeEach(() => {
  quietDay();
  vi.mocked(api.listClients).mockResolvedValue({ clients: [client("q", { name: "أكاديمية النور" }), client("t", { name: "معهد الهدى", status: "TRIAL", last_login_at: null })] } as never);
  vi.mocked(api.getDues).mockResolvedValue(dues({ late: [due("q", { academy_name: "أكاديمية النور" })] }));
  vi.mocked(api.listFinancePayments).mockResolvedValue(rows([payment("acc-q", "2026-12-20", 900_000)]));
  vi.mocked(getSupportInbox).mockResolvedValue(rows([ticket("1", "q", { title: "مشكلة في الدخول" })]));
  vi.mocked(getCompany).mockResolvedValue(company());
});

it("opens on the day's work, and leads to it", async () => {
  openPanel(<AssistantScreen />);
  await waitFor(() => expect(answer()).toHaveTextContent("أكاديمية النور • تحصيل 1,000 ج.م"));
  await userEvent.click(screen.getByTestId("assistant-open"));
  expect(nav.push).toHaveBeenCalledWith("/admin");
  // It says what it is.
  expect(screen.getByTestId("assistant")).toHaveTextContent(text.about);
});

it("answers each of its questions from the panel's own numbers", async () => {
  openPanel(<AssistantScreen />);
  await waitFor(() => expect(answer()).toHaveTextContent("أكاديمية النور • تحصيل 1,000 ج.م"));
  const said: Record<string, string> = {
    dues: "حساب واحد متأخر بإجمالي 1,000 ج.م: أكاديمية النور (1,000 ج.م).",
    best: "أكاديميات القرآن • فائض تقديري 9,000 ج.م",
    trials: "معهد الهدى",
    tickets: "طلب مفتوح واحد",
    reminders: "مسودة واحدة",
  };
  for (const [key, words] of Object.entries(said)) {
    await userEvent.click(screen.getByTestId(`ask-${key}`));
    await waitFor(() => expect(answer()).toHaveTextContent(words));
  }
  // The last of them opens the drafts here, and sends nothing.
  await userEvent.click(screen.getByTestId("assistant-open"));
  expect((within(screen.getByTestId("drafts")).getByRole("textbox") as HTMLTextAreaElement).value).toContain("1,000 ج.م");
});

it("sends a typed question to Claude, and what follows in the same conversation", async () => {
  vi.mocked(askPlatformAssistant)
    .mockResolvedValueOnce({ status: "answered", answer: "عميل واحد.\nأكاديمية النور", conversation_id: "c1" })
    .mockResolvedValueOnce({ status: "answered", answer: "عليه 1,000 ج.م", conversation_id: "c1" });
  openPanel(<AssistantScreen />);
  await ask("عندي كام عميل؟");
  await waitFor(() => expect(screen.getByTestId("assistant-turn")).toHaveTextContent("أكاديمية النور"));
  expect(screen.queryByTestId("assistant-answer")).toBeNull();
  await ask("عليه كام؟");
  await waitFor(() => expect(screen.getAllByTestId("assistant-turn")[1]).toHaveTextContent("عليه 1,000 ج.م"));
  expect(vi.mocked(askPlatformAssistant).mock.calls).toEqual([
    ["عندي كام عميل؟", null, false],
    ["عليه كام؟", "c1", false],
  ]);
  // A new chat starts from nothing.
  await userEvent.click(screen.getByTestId("assistant-new"));
  expect(screen.queryByTestId("assistant-thread")).toBeNull();
});

it("talks about the system too, looks deeper when asked to, and its answer can be copied", async () => {
  vi.mocked(askPlatformAssistant).mockResolvedValue({ status: "answered", answer: "ابدأ بصفحة الرواتب", conversation_id: "c1" });
  openPanel(<AssistantScreen />);
  await userEvent.click(screen.getByTestId("talk-errors"));
  await waitFor(() => expect(screen.getByTestId("assistant-turn")).toHaveTextContent("ابدأ بصفحة الرواتب"));
  await userEvent.click(screen.getByTestId("assistant-deep"));
  // Shift+Enter starts a line, Enter sends.
  await userEvent.type(screen.getByTestId("assistant-input"), "الصفحة دي{Shift>}{Enter}{/Shift}تتحسن ازاي؟{Enter}");
  await waitFor(() => expect(screen.getAllByTestId("assistant-turn")).toHaveLength(2));
  expect(vi.mocked(askPlatformAssistant).mock.calls).toEqual([
    [text.talk.errors, null, false],
    ["الصفحة دي\nتتحسن ازاي؟", "c1", true],
  ]);
  // Dearer, so it is asked for each time.
  expect(screen.getByTestId("assistant-deep")).not.toBeChecked();
  const written = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", { value: { writeText: written }, configurable: true });
  await userEvent.click((await screen.findAllByTestId("assistant-copy"))[0]!);
  expect(written).toHaveBeenCalledWith("ابدأ بصفحة الرواتب");
  await waitFor(() => expect(screen.getAllByTestId("assistant-copy")[0]).toHaveTextContent(text.copied));
});

it("says why there is no answer, and asks again on request", async () => {
  vi.mocked(askPlatformAssistant)
    .mockResolvedValueOnce({ status: "capped", answer: null, conversation_id: "c1" })
    .mockRejectedValueOnce(new api.ApiError(429, "slow down"))
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValueOnce({ message: "Server Error" } as never)
    .mockResolvedValueOnce({ status: "deep_capped", answer: null, conversation_id: "c1" })
    .mockResolvedValueOnce({ status: "answered", answer: "تمام", conversation_id: "c1" });
  openPanel(<AssistantScreen />);
  const said = [text.note.capped, text.note.rateLimited, text.note.failed, text.note.failed, text.note.deep_capped];
  for (const [i, words] of said.entries()) {
    await ask(`سؤال ${i}`);
    await waitFor(() => expect(screen.getAllByTestId("assistant-turn")[i]).toHaveTextContent(words));
  }
  await userEvent.click(screen.getAllByTestId("assistant-retry")[1]!);
  await waitFor(() => expect(screen.getAllByTestId("assistant-turn")[5]).toHaveTextContent("تمام"));
  expect(askPlatformAssistant).toHaveBeenLastCalledWith("سؤال 3", "c1", false);
});

it("keeps to the scope that was chosen", async () => {
  openPanel(
    <InScope scope="courses">
      <AssistantScreen />
    </InScope>,
  );
  await userEvent.click(await screen.findByTestId("ask-dues"));
  await waitFor(() => expect(answer()).toHaveTextContent(text.noDues));
});
