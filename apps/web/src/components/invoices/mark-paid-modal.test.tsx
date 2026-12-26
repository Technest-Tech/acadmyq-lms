import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import arMessages from "../../../messages/ar.json";
import { MarkPaidModal } from "@/components/invoices/mark-paid-modal";
import { UndoPaymentModal } from "@/components/invoices/undo-payment-modal";
import type { BillTwin } from "@/lib/api";
import { formatMoney } from "@/lib/money";
import { makeSession, withAuth } from "@/test/auth";

/** Recording a payment by hand (Ahmed 2026-12-26: families pay the whole amount at once). */

const recordBillPayment = vi.fn();
const undoBillPayment = vi.fn();
const listBillTwins = vi.fn();
const linkPackageBill = vi.fn();
vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  recordBillPayment: (...a: unknown[]) => recordBillPayment(...a),
  undoBillPayment: (...a: unknown[]) => undoBillPayment(...a),
  listBillTwins: (...a: unknown[]) => listBillTwins(...a),
  linkPackageBill: (...a: unknown[]) => linkPackageBill(...a),
}));

const t = arMessages.invoices;
/** As the matcher reads it: every space a plain one. */
const egp = (amount: number) => formatMoney({ amount, currency: "EGP" }, "ar").replace(/\s/g, " ");
const onSuccess = vi.fn();

function open(over: { totalMinor?: number; paidMinor?: number } = {}) {
  render(
    withAuth(
      makeSession("ACADEMY_OWNER"),
      <MarkPaidModal open invoiceId="i1" totalMinor={90000} payerName="أم يوسف" currency="EGP" onClose={() => {}} onSuccess={onSuccess} {...over} />,
    ),
  );
}

const twin = (over: Partial<BillTwin> = {}): BillTwin => ({
  invoice_id: "i1",
  asked_on: "PACKAGE",
  package: { id: "p1", no: 2, label: "8 حصص", student_name: "يوسف", invoice_id: "i1", total_minor: 90000, amount_paid_minor: 0 },
  hand_made: { id: "h1", description: "اشتراك", total_minor: 90000, amount_paid_minor: 90000, raised_on: "2026-12-20" },
  currency: "EGP",
  already_paid: true,
  can_link: true,
  ...over,
});

beforeEach(() => {
  vi.clearAllMocks();
  recordBillPayment.mockResolvedValue({ ok: true });
  undoBillPayment.mockResolvedValue({ ok: true });
  linkPackageBill.mockResolvedValue({ ok: true });
  listBillTwins.mockResolvedValue({ twins: [] });
});

describe("MarkPaidModal", () => {
  it("records the whole amount with no amount to type", async () => {
    open();
    expect(screen.getByTestId("mark-paid-amount")).toHaveTextContent(egp(90000));
    expect(screen.queryByLabelText(t.amountReceivedNow)).toBeNull();

    await userEvent.click(screen.getByTestId("mark-paid-confirm"));
    await waitFor(() => expect(onSuccess).toHaveBeenCalled());
    expect(recordBillPayment).toHaveBeenCalledWith("i1", { method: "CASH", reference: "", note: "", proof: null }, { receivedMinor: undefined, seenPaidMinor: 0 });
  });

  it("takes part of it on request, and says what is left", async () => {
    open();
    await userEvent.click(screen.getByTestId("mark-paid-part"));
    expect(screen.getByTestId("mark-paid-confirm")).toBeDisabled();

    await userEvent.type(screen.getByLabelText(t.amountReceivedNow), "500");
    expect(screen.getByTestId("mark-paid-note")).toHaveTextContent(egp(40000));
    await userEvent.click(screen.getByTestId("pay-method-BANK_TRANSFER"));
    await userEvent.click(screen.getByTestId("mark-paid-confirm"));

    await waitFor(() => expect(recordBillPayment).toHaveBeenCalled());
    expect(recordBillPayment.mock.calls[0]?.[1]).toMatchObject({ method: "BANK_TRANSFER" });
    expect(recordBillPayment.mock.calls[0]?.[2]).toEqual({ receivedMinor: 50000, seenPaidMinor: 0 });
  });

  it("asks only for the rest of a part-paid bill, and never for more", async () => {
    open({ paidMinor: 50000 });
    expect(screen.getByTestId("mark-paid-amount")).toHaveTextContent(egp(40000));
    expect(screen.getByTestId("mark-paid-before")).toHaveTextContent(egp(50000));

    await userEvent.click(screen.getByTestId("mark-paid-part"));
    await userEvent.type(screen.getByLabelText(t.amountReceivedNow), "900");
    expect(screen.getByTestId("mark-paid-note")).toHaveTextContent(egp(40000));
    expect(screen.getByLabelText(t.amountReceivedNow)).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByTestId("mark-paid-confirm")).toBeDisabled();
  });

  it("stops on a bill already paid by hand until someone says it is other money", async () => {
    listBillTwins.mockResolvedValue({ twins: [twin()] });
    open();
    expect(await screen.findByTestId("bill-twins")).toHaveTextContent(egp(90000));
    expect(screen.getByTestId("mark-paid-confirm")).toBeDisabled();

    await userEvent.click(screen.getByTestId("bill-twin-different"));
    expect(screen.getByTestId("mark-paid-confirm")).toBeEnabled();
  });

  it("links the hand-made bill instead of recording the money again", async () => {
    listBillTwins.mockResolvedValue({ twins: [twin()] });
    open();
    await userEvent.click(await screen.findByTestId("bill-twin-link"));
    await waitFor(() => expect(onSuccess).toHaveBeenCalled());
    expect(linkPackageBill).toHaveBeenCalledWith("p1", "h1");
    expect(recordBillPayment).not.toHaveBeenCalled();
  });

  it("records as always when the other bills cannot be read", async () => {
    listBillTwins.mockRejectedValue(new Error("down"));
    open();
    await waitFor(() => expect(listBillTwins).toHaveBeenCalled());
    expect(screen.getByTestId("mark-paid-confirm")).toBeEnabled();
  });
});

describe("UndoPaymentModal", () => {
  it("takes the payment back once a reason is given", async () => {
    const onDone = vi.fn();
    render(withAuth(makeSession("ACADEMY_OWNER"), <UndoPaymentModal open invoiceId="i1" payerName="أم يوسف" paidMinor={90000} currency="EGP" onClose={() => {}} onDone={onDone} />));
    expect(screen.getByTestId("undo-payment")).toHaveTextContent(egp(90000));
    expect(screen.getByTestId("undo-payment-confirm")).toBeDisabled();

    await userEvent.type(screen.getByLabelText(t.undo.reason), "طالب آخر");
    await userEvent.click(screen.getByTestId("undo-payment-confirm"));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(undoBillPayment).toHaveBeenCalledWith("i1", "طالب آخر");
  });
});
