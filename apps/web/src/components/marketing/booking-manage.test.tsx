import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { BookingManage } from "./booking-manage";

const AT = 1_800_000_000;
const NEXT = AT + 86_400;
const booking = { status: "BOOKED", at: AT, way: "MEETING", meeting_url: null };

afterEach(() => vi.unstubAllGlobals());

/** `answers` are given, in order, to the changes the visitor makes. */
function open(first: () => Response, answers: Response[] = []) {
  const mock = vi.fn(async (url: string, init?: RequestInit) => {
    if (url.endsWith("/demo-slots"))
      return Response.json({ slots: [{ at: NEXT, booked: false }] });
    return init?.method === "POST" ? answers.shift()! : first();
  });
  vi.stubGlobal("fetch", mock);
  render(<BookingManage token="abc" ar />);
  return () => mock.mock.calls.filter(([, init]) => init?.method === "POST");
}

it("moves the booking, and asks again when the new time was taken meanwhile", async () => {
  const sent = open(
    () => Response.json(booking),
    [
      Response.json({ errors: { slot: ["x"] } }, { status: 422 }),
      Response.json({ ...booking, at: NEXT }),
    ],
  );
  expect(await screen.findByText("ميعادك مع Acadmyq")).toBeInTheDocument();
  expect(screen.getByText(/هنبعتلك لينك الميتنج/)).toBeInTheDocument();
  fireEvent.click(screen.getByText("غيّر الميعاد"));

  for (const [i, outcome] of ["الميعاد ده اتحجز", "ميعادك اتغيّر"].entries()) {
    fireEvent.change(await screen.findByRole("combobox"), {
      target: { value: String(NEXT) },
    });
    fireEvent.click(screen.getByText("أكّد الميعاد الجديد"));
    expect(await screen.findByText(new RegExp(outcome))).toBeInTheDocument();
    expect(sent()).toHaveLength(i + 1);
  }
  expect(sent()[1]![0]).toMatch(/\/demo-bookings\/abc\/move$/);
  expect(JSON.parse(String(sent()[1]![1]?.body))).toEqual({ at: NEXT });
});

it("cancels only after a second press", async () => {
  const sent = open(
    () => Response.json(booking),
    [Response.json({ ...booking, status: "CANCELLED" })],
  );
  fireEvent.click(await screen.findByText("إلغاء الميعاد"));
  expect(sent()).toHaveLength(0);
  fireEvent.click(screen.getByText("لا، خليه"));
  fireEvent.click(screen.getByText("إلغاء الميعاد"));
  fireEvent.click(screen.getByText("أيوه، ألغيه"));
  expect(await screen.findByText("الميعاد اتلغى")).toBeInTheDocument();
  expect(screen.getByText("احجز ميعاد تاني")).toHaveAttribute(
    "href",
    "/contact",
  );
  expect(sent()).toHaveLength(1);
});

it("tells a wrong link from a server that did not answer", async () => {
  open(() => Response.json({}, { status: 404 }));
  expect(await screen.findByText("اللينك ده مش شغال")).toBeInTheDocument();
});

it("lets the visitor retry when the server did not answer", async () => {
  let up = false;
  open(() => (up ? Response.json(booking) : new Response("", { status: 500 })));
  up = false;
  const retry = await screen.findByText("جرّب تاني");
  up = true;
  fireEvent.click(retry);
  await waitFor(() =>
    expect(screen.getByText("ميعادك مع Acadmyq")).toBeInTheDocument(),
  );
});

it("keeps the link during the meeting without offering changes", async () => {
  open(() =>
    Response.json({
      ...booking,
      status: "IN_PROGRESS",
      meeting_url: "https://meet.test/room",
      refresh_after: 1700,
    }),
  );
  expect(await screen.findByText("ادخل الميتنج")).toHaveAttribute(
    "href",
    "https://meet.test/room",
  );
  expect(screen.queryByText("غيّر الميعاد")).not.toBeInTheDocument();
  expect(screen.queryByText("إلغاء الميعاد")).not.toBeInTheDocument();
  expect(screen.queryByText("احجز ميعاد تاني")).not.toBeInTheDocument();
});
it("retires the join link on an already open page when the slot ends", async () => {
  let count = 0;
  open(() =>
    Response.json({
      ...booking,
      status: count++ === 0 ? "IN_PROGRESS" : "PAST",
      meeting_url: "https://meet.test/room",
      refresh_after: 1,
    }),
  );
  expect(await screen.findByText("ادخل الميتنج")).toBeInTheDocument();
  expect(
    await screen.findByText("الميعاد ده فات", {}, { timeout: 3000 }),
  ).toBeInTheDocument();
  expect(screen.queryByText("ادخل الميتنج")).not.toBeInTheDocument();
});
