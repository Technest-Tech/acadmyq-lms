import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import ar from "../../../../messages/ar.json";
import { client as plain, company, due, dues, payment, ticket } from "../testing";
import { quietDay } from "../testing-answers";
import { InScope, openPanel } from "../testing-panel";
import { AssistantScreen } from "./assistant-screen";
import { clientOf, questionOf } from "./questions";

// «المساعد»: answers read off the panel's own data, by the words of the question.

const nav = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock("next/navigation", () => {
  const router = { push: nav.push, replace: vi.fn(), refresh: vi.fn() };
  const params = new URLSearchParams();
  return { useRouter: () => router, usePathname: () => "/admin/assistant", useSearchParams: () => params };
});
vi.mock("@/lib/api", async (actual) => (await import("../testing")).offline(await actual<typeof import("@/lib/api")>()));
vi.mock("@/lib/sales-api", async (actual) => (await import("../testing")).offline(await actual<typeof import("@/lib/sales-api")>()));
vi.mock("@/lib/company-api", async (actual) => (await import("../testing")).offline(await actual<typeof import("@/lib/company-api")>()));
vi.mock("@/lib/support-api", async (actual) => (await import("../testing")).offline(await actual<typeof import("@/lib/support-api")>()));

import * as api from "@/lib/api";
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

it("reads a question by its words, and a client by its name", async () => {
  openPanel(<AssistantScreen />);
  await waitFor(() => expect(answer()).toHaveTextContent("أكاديمية النور • تحصيل 1,000 ج.م"));
  await ask("حصلنا كام الشهر ده؟");
  await waitFor(() => expect(answer()).toHaveTextContent("تحصيل ديسمبر 9,000 ج.م"));
  await ask("اخبار اكاديمية النور ايه");
  expect(answer()).toHaveTextContent("أكاديمية النور: نشط، عليه 1,000 ج.م");
  await userEvent.click(screen.getByTestId("assistant-open"));
  expect(nav.push).toHaveBeenLastCalledWith("/admin/clients/q");
  await ask("الجو عامل ايه");
  expect(answer()).toHaveTextContent(text.unknown);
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

it("tells the questions apart", () => {
  const asked = ["جهّز رسالة تذكير بالمستحقات", "مين متأخر في الدفع", "عايز أشوف الأولويات", "كام تذكرة دعم", "أعلى خدمة في الربح", "إيراد الشهر", "who owes money?", "كلام"];
  expect(asked.map(questionOf)).toEqual(["reminders", "dues", "priorities", "tickets", "best", "month", "dues", null]);
  const clients = [client("a", { name: "أكاديمية النور" }), client("b", { name: "أكاديمية النور الجديدة" })];
  expect(clientOf("ايه أخبار اكاديميه النور الجديده", clients)?.id).toBe("b");
  expect(clientOf("مين متأخر", clients)).toBeNull();
});
