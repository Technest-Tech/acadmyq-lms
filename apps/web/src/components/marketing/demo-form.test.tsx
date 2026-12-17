import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ar } from "@/content/marketing/ar";
import { DemoForm } from "./demo-form";

vi.mock("next/navigation", () => ({ usePathname: () => "/contact" }));
afterEach(() => vi.unstubAllGlobals());

function open(
  props = {},
  slots: object[] = [],
  answer: () => Response = () => Response.json({ ok: true }, { status: 201 }),
) {
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    void init;
    return url.endsWith("/demo-slots") ? Response.json({ slots }) : answer();
  });
  vi.stubGlobal("fetch", fetchMock);
  render(<DemoForm t={ar} locale="ar" {...props} />);
  fireEvent.change(screen.getByLabelText(/الاسم بالكامل/), {
    target: { value: "زائر تجريبي" },
  });
  fireEvent.change(screen.getByLabelText(/رقم الهاتف/), {
    target: { value: "01000000000" },
  });
  fireEvent.click(screen.getByRole("checkbox"));
  return () =>
    fetchMock.mock.calls.filter(([url]) => url.endsWith("/demo-requests"));
}

it("asks what the visitor needs before sending, then takes a custom website request", async () => {
  const sent = open();
  fireEvent.click(screen.getByText("ابعت الطلب"));
  expect(screen.getByText("اختار محتاج إيه.")).toBeInTheDocument();
  expect(sent()).toHaveLength(0);

  fireEvent.click(screen.getByLabelText("موقع أو منصة مخصوصة ليا"));
  expect(screen.queryByText("اختار محتاج إيه.")).toBeNull();
  expect(screen.queryByLabelText(/عدد الطلاب/)).toBeNull();
  expect(screen.queryByLabelText(/اسم الأكاديمية/)).toBeNull();
  fireEvent.click(screen.getByLabelText("ميتنج أونلاين"));
  fireEvent.change(screen.getByLabelText(/إيه اللي في بالك/), {
    target: { value: "موقع لعيادة" },
  });
  fireEvent.click(screen.getByText("ابعت الطلب"));

  await waitFor(() => expect(sent()).toHaveLength(1));
  expect(JSON.parse(String(sent()[0]![1]?.body))).toMatchObject({
    product: "CUSTOM_BUILD",
    way: "MEETING",
    message: "[Custom] · ميتنج أونلاين · موقع لعيادة",
  });
  expect(await screen.findByText("وصلنا طلبك")).toBeInTheDocument();
});

it("keeps the academy questions for someone who came for the academy system", () => {
  open({ defaultProduct: "ACADEMY_MANAGEMENT" });
  expect(screen.getByLabelText("نظام يدير أكاديميتي")).toBeChecked();
  expect(screen.getByLabelText(/اسم الأكاديمية/)).toBeInTheDocument();
  expect(screen.getByLabelText(/عدد الطلاب/)).toBeInTheDocument();
});

const SLOT = 1_800_000_000;

it("confirms a booked time with a link to change it, and promises WhatsApp only when it works", async () => {
  const booking = { token: "abc", whatsapp: true };
  const sent = open(
    { defaultProduct: "CUSTOM_BUILD" },
    [{ at: SLOT, booked: false }],
    () => Response.json({ ok: true, booking }, { status: 201 }),
  );
  fireEvent.change(await screen.findByLabelText(/الميعاد اللي يناسبك/), {
    target: { value: String(SLOT) },
  });
  fireEvent.click(screen.getByText("ابعت الطلب"));

  expect(await screen.findByText("ميعادك اتحجز")).toBeInTheDocument();
  expect(screen.getByText(/هنبعتلك التأكيد على واتساب/)).toBeInTheDocument();
  expect(screen.getByText("غيّر الميعاد أو ألغيه")).toHaveAttribute(
    "href",
    "/booking/abc",
  );
  expect(JSON.parse(String(sent()[0]![1]?.body))).toMatchObject({
    slot: SLOT,
    way: "CALL",
  });
});

it("asks for the country code when the booked number cannot be reached, and says when a number is already booked", async () => {
  let errors: object = { phone: ["x"] };
  open({ defaultProduct: "CUSTOM_BUILD" }, [{ at: SLOT, booked: false }], () =>
    Response.json({ errors }, { status: 422 }),
  );
  fireEvent.change(await screen.findByLabelText(/الميعاد اللي يناسبك/), {
    target: { value: String(SLOT) },
  });
  fireEvent.click(screen.getByText("ابعت الطلب"));
  expect(await screen.findByText(/اكتب الرقم بكود الدولة/)).toBeInTheDocument();

  errors = { booked: ["x"] };
  fireEvent.click(screen.getByText("ابعت الطلب"));
  expect(
    await screen.findByText(/الرقم ده محجوزله ميعاد بالفعل/),
  ).toBeInTheDocument();
});

it("does not let a visitor miss the time: they pick one, or say none suits", async () => {
  const sent = open({ defaultProduct: "CUSTOM_BUILD" }, [
    { at: SLOT, booked: false },
  ]);
  const times = await screen.findByLabelText(/الميعاد اللي يناسبك/);
  fireEvent.click(screen.getByText("ابعت الطلب"));
  expect(
    await screen.findByText("اختار الميعاد اللي يناسبك."),
  ).toBeInTheDocument();
  expect(sent()).toHaveLength(0);

  fireEvent.change(times, { target: { value: "none" } });
  expect(screen.queryByText("اختار الميعاد اللي يناسبك.")).toBeNull();
  fireEvent.click(screen.getByText("ابعت الطلب"));
  await waitFor(() => expect(sent()).toHaveLength(1));
  expect(JSON.parse(String(sent()[0]![1]?.body))).toMatchObject({ slot: null });
  expect(await screen.findByText("وصلنا طلبك")).toBeInTheDocument();
});
