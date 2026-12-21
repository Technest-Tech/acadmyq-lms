import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ar } from "@/content/marketing/ar";
import { DemoForm } from "./demo-form";
import { Showcase } from "./showcase";
import { TrialAccess } from "./trial-access";
import { trialPost } from "./trial-post";
import { readTrial, saveTrial } from "./trial-saved";

vi.mock("next/navigation", () => ({ usePathname: () => "/contact" }));
vi.mock("./trial-post", () => ({ trialPost: vi.fn() }));

/**
 * A trainer opens their own course platform from the marketing site: the trial form, asked for the
 * courses product by name. The academy trial on the same form sends none of it.
 */
let enabled = true;
const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
  void init;
  return url.includes("/self-trial")
    ? Response.json({ enabled })
    : Response.json({ ok: true }, { status: 201 });
});

beforeEach(() => {
  enabled = true;
  localStorage.clear();
  window.history.replaceState(
    null,
    "",
    "/contact?intent=trial&product=courses",
  );
  vi.mocked(trialPost).mockReset();
  fetchMock.mockClear();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

const type = (label: RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });

async function fill(courses: boolean) {
  render(
    <DemoForm
      t={ar}
      locale="ar"
      trial
      courses={courses}
      defaultProduct={courses ? "COURSE_PLATFORM" : "ACADEMY_MANAGEMENT"}
    />,
  );
  await screen.findByText(
    enabled ? "أرسل رمز التحقق" : "إرسال طلب التجربة",
  );
  type(/الاسم بالكامل/, "سارة أحمد");
  type(/رقم الهاتف/, "01000000000");
  type(/البريد الإلكتروني/, "sara@example.test");
  type(courses ? /اسم منصتك/ : /اسم الأكاديمية/, "كورسات سارة");
  fireEvent.click(screen.getByRole("checkbox"));
}

const send = () =>
  fireEvent.click(
    screen.getByText(enabled ? "أرسل رمز التحقق" : "إرسال طلب التجربة"),
  );

it("asks the server for the courses product, with the address and password the trainer chose", async () => {
  vi.mocked(trialPost)
    .mockResolvedValueOnce(Response.json({ nonce: "nonce" }))
    .mockResolvedValueOnce(Response.json({ ticket: "ticket" }))
    .mockResolvedValue(
      Response.json({
        status: "READY",
        url: "https://sara-courses.example.test/login",
        user: "sara@example.test",
        password: null,
        expires: "2026-12-30T10:00:00Z",
      }),
    );
  await fill(true);
  expect(fetchMock.mock.calls[0]![0]).toMatch(/\/self-trial\?intent=courses$/);
  expect(screen.queryByText("نوع الأكاديمية")).toBeNull();
  expect(screen.queryByLabelText(/عدد الطلاب/)).toBeNull();

  // Nothing leaves until the address and the password would be accepted.
  send();
  expect(screen.getByText(/اكتب عنوان من ٣ حروف على الأقل/)).toBeInTheDocument();
  expect(screen.getByText("كلمة المرور ٨ حروف على الأقل.")).toBeInTheDocument();
  expect(trialPost).not.toHaveBeenCalled();

  type(/عنوان موقعك/, "Sara Courses!");
  expect(screen.getByLabelText(/عنوان موقعك/)).toHaveValue("saracourses");
  type(/عنوان موقعك/, "sara-courses");
  type(/كلمة المرور/, " her own password ");
  send();

  await screen.findByLabelText("كود التأكيد");
  expect(trialPost).toHaveBeenCalledWith(
    "start",
    expect.objectContaining({
      intent: "courses",
      subdomain: "sara-courses",
      password: " her own password ",
      email: "sara@example.test",
      academy: "كورسات سارة",
      product: "COURSE_PLATFORM",
    }),
  );
  expect(readTrial()).toMatchObject({ nonce: "nonce", product: "courses" });

  type(/كود التأكيد/, "123456");
  fireEvent.click(screen.getByText("أكّد الكود"));
  expect(await screen.findByText("منصة كورساتك جاهزة")).toBeInTheDocument();
  expect(screen.getByText("ادخل على منصتك")).toHaveAttribute(
    "href",
    "https://sara-courses.example.test/login",
  );
  expect(screen.queryByLabelText("كلمة المرور")).toBeNull();
  expect(readTrial()).toMatchObject({ ticket: "ticket", product: "courses" });
  expect(localStorage.getItem("aq-trial")).not.toContain("her own password");
});

it("says which field the server refused, and sends nothing twice", async () => {
  vi.mocked(trialPost).mockResolvedValueOnce(
    Response.json({ errors: { subdomain: ["taken"] } }, { status: 422 }),
  );
  await fill(true);
  type(/عنوان موقعك/, "sara-courses");
  type(/كلمة المرور/, "her-own-password");
  send();
  expect(
    await screen.findByText("العنوان ده محجوز. اختار عنوان تاني."),
  ).toBeInTheDocument();
  expect(screen.queryByLabelText("كود التأكيد")).toBeNull();
  expect(trialPost).toHaveBeenCalledTimes(1);
});

it("keeps the academy trial as it was: no product named, no address, no password", async () => {
  vi.mocked(trialPost).mockResolvedValueOnce(Response.json({ nonce: "n" }));
  await fill(false);
  expect(fetchMock.mock.calls[0]![0]).toMatch(/\/self-trial$/);
  expect(screen.getByText("نوع الأكاديمية")).toBeInTheDocument();
  expect(screen.queryByLabelText(/عنوان موقعك/)).toBeNull();
  expect(screen.queryByLabelText(/كلمة المرور/)).toBeNull();
  send();
  await screen.findByLabelText("كود التأكيد");
  const sent = vi.mocked(trialPost).mock.calls[0]![1] as Record<string, unknown>;
  expect(sent).toMatchObject({ kind: "quran", academy: "كورسات سارة" });
  expect(sent).not.toHaveProperty("intent");
  expect(sent).not.toHaveProperty("subdomain");
  expect(sent).not.toHaveProperty("password");
  expect(readTrial()).not.toHaveProperty("product");
});

it("falls back to a request for the office while sign-up is closed, and sends no password with it", async () => {
  enabled = false;
  await fill(true);
  expect(screen.queryByLabelText(/عنوان موقعك/)).toBeNull();
  expect(screen.queryByLabelText(/كلمة المرور/)).toBeNull();
  send();
  await waitFor(() =>
    expect(
      fetchMock.mock.calls.filter(([url]) => url.endsWith("/demo-requests")),
    ).toHaveLength(1),
  );
  const [, init] = fetchMock.mock.calls.find(([url]) =>
    url.endsWith("/demo-requests"),
  )!;
  const sent = JSON.parse(String(init?.body)) as Record<string, unknown>;
  expect(sent).toMatchObject({ product: "COURSE_PLATFORM" });
  expect(sent).not.toHaveProperty("intent");
  expect(sent).not.toHaveProperty("password");
  expect(trialPost).not.toHaveBeenCalled();
});

it("does not pick up the other product’s half-finished sign-up", async () => {
  saveTrial({
    email: "v@example.test",
    ticket: "academy-ticket",
    until: Date.now() + 60_000,
  });
  await fill(true);
  expect(trialPost).not.toHaveBeenCalled();
  expect(screen.getByLabelText(/عنوان موقعك/)).toBeInTheDocument();
});

it("goes back to a course platform by naming the product with the email", async () => {
  vi.mocked(trialPost)
    .mockResolvedValueOnce(Response.json({ nonce: "nonce" }))
    .mockResolvedValueOnce(Response.json({ status: "NONE" }));
  await fill(true);
  fireEvent.click(screen.getByText("عندك حساب؟ ارجع لمنصتك"));
  fireEvent.change(
    await screen.findByLabelText("البريد الإلكتروني", {
      selector: "#trial-back-email",
    }),
    { target: { value: "sara@example.test" } },
  );
  fireEvent.click(screen.getByText("ابعت الكود"));
  await screen.findByLabelText("كود التأكيد");
  expect(trialPost).toHaveBeenCalledWith("back", {
    email: "sara@example.test",
    intent: "courses",
  });
  type(/كود التأكيد/, "123456");
  fireEvent.click(screen.getByText("أكّد الكود"));
  expect(
    await screen.findByText(/مفيش منصة كورسات مفتوحة بالبريد ده/),
  ).toBeInTheDocument();
});

it.each([
  ["ACCOUNT_EXISTS", /البريد ده عليه حساب في Acadmyq بالفعل/],
  ["ADDRESS_TAKEN", /العنوان اللي اخترته اتحجز من شوية/],
])("ends the code when the server answers %s", async (status, message) => {
  vi.mocked(trialPost).mockResolvedValueOnce(Response.json({ status }));
  render(
    <TrialAccess
      ar
      courses
      nonce="nonce"
      email="sara@example.test"
      restart={vi.fn()}
      back={vi.fn()}
    />,
  );
  type(/كود التأكيد/, "123456");
  fireEvent.click(screen.getByText("أكّد الكود"));
  expect(await screen.findByText(message)).toBeInTheDocument();
  expect(screen.getByLabelText("كود التأكيد")).toBeDisabled();
  expect(screen.queryByRole("timer")).toBeNull();
  if (status === "ACCOUNT_EXISTS")
    expect(screen.getByText("صفحة الدخول")).toHaveAttribute("href", "/login");
  expect(readTrial()).toBeNull();
});

it("puts a start button on the course-platform page that carries the product to the trial form", () => {
  render(<Showcase t={ar} locale="ar" view="courses" />);
  const starts = screen.getAllByText("ابدأ منصتك دلوقتي");
  expect(starts).toHaveLength(2);
  for (const link of starts)
    expect(link.closest("a")).toHaveAttribute(
      "href",
      "/contact?intent=trial&product=courses",
    );
});
