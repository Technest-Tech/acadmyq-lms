import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PaymentsScreen } from "@/app/(app)/lms/payments/screen";
import type { LmsPaymentMethod, PaymentMethodType } from "@/lib/api";
import ar from "../../../../messages/ar.json";
import { renderSchool, renderStudio } from "../courses/testing";

/**
 * `/lms/payments` in the studio, and that a school still gets the page it had. The four slots are one
 * set on the server: whatever is changed here, the others must go back exactly as they came.
 */

vi.mock("@/lib/api", async (importActual) => ({
  ...(await importActual<typeof import("@/lib/api")>()),
  getLmsPaymentMethods: vi.fn(),
  saveLmsPaymentMethods: vi.fn(),
  setLmsCurrency: vi.fn(),
}));

import * as api from "@/lib/api";

const P = ar.courses.payments;
const S = ar.studio.payments;
const TYPES = ar.courses.sales.method;
const named = (text: string, name: string) => text.replace("{name}", name);

const blank = (type: PaymentMethodType, position: number): LmsPaymentMethod => ({
  id: null,
  type,
  label: null,
  account_name: null,
  account_number: null,
  bank_name: null,
  instructions: null,
  is_active: false,
  position,
});

const instapay: LmsPaymentMethod = {
  ...blank("INSTAPAY", 0),
  id: "m1",
  account_name: "منى سمير",
  account_number: "mona@instapay",
  instructions: "اكتب اسمك في الملاحظة",
  is_active: true,
};
const bank: LmsPaymentMethod = {
  ...blank("BANK_TRANSFER", 2),
  id: "m3",
  label: "الحساب الرئيسي",
  account_name: "منى سمير",
  account_number: "EG12 0002",
  bank_name: "بنك مصر",
};
const EMPTY = (["INSTAPAY", "VODAFONE_CASH", "BANK_TRANSFER", "OTHER"] as const).map(blank);
const TWO = [instapay, EMPTY[1]!, bank, EMPTY[3]!];

const answer = (methods: LmsPaymentMethod[], more: object = {}) => ({
  methods,
  currency: "EGP",
  active_count: methods.filter((m) => m.is_active).length,
  ...more,
});

async function open(methods: LmsPaymentMethod[] = TWO, permissions?: string[], more: object = {}) {
  vi.mocked(api.getLmsPaymentMethods).mockResolvedValue(answer(methods, more));
  renderStudio(<PaymentsScreen />, permissions);
  await screen.findByTestId("studio-payments");
}

const row = (type: PaymentMethodType) => screen.getByTestId(`account-${type}`);
const button = (name: string, inside: HTMLElement = document.body) => within(inside).getByRole("button", { name });
const type = (label: string, value: string) =>
  fireEvent.change(within(screen.getByRole("dialog")).getByLabelText(label), {
    target: { value },
  });
const save = () => fireEvent.click(screen.getByTestId("save-method"));
const sent = () => vi.mocked(api.saveLmsPaymentMethods).mock.calls.at(-1)![0];
const sentSlot = (slot: PaymentMethodType) => sent().find((m) => m.type === slot);

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(api.saveLmsPaymentMethods).mockImplementation(async (methods) => answer(methods as LmsPaymentMethod[]));
});

describe("which page opens", () => {
  it("keeps the old page, with its four cards, for a school that also sells courses", async () => {
    vi.mocked(api.getLmsPaymentMethods).mockResolvedValue(answer(TWO));
    renderSchool(<PaymentsScreen />);

    expect(await screen.findByDisplayValue("mona@instapay")).toBeInTheDocument();
    expect(screen.queryByTestId("studio-payments")).not.toBeInTheDocument();
  });
});

describe("the accounts", () => {
  it("lists what is set up, whose it is and whether buyers see it, and copies the number", async () => {
    const user = userEvent.setup();
    await open();

    expect(screen.getAllByRole("listitem")).toHaveLength(2);
    expect(within(row("INSTAPAY")).getByText("mona@instapay")).toBeInTheDocument();
    expect(within(row("INSTAPAY")).getByText("منى سمير")).toBeInTheDocument();
    expect(within(row("INSTAPAY")).getByText(P.active)).toBeInTheDocument();
    expect(within(row("BANK_TRANSFER")).getByText("تحويل بنكي · منى سمير · بنك مصر")).toBeInTheDocument();
    expect(within(row("BANK_TRANSFER")).getByText(S.off)).toBeInTheDocument();

    await user.click(button(named(S.copyNamed, TYPES.INSTAPAY), row("INSTAPAY")));
    expect(await navigator.clipboard.readText()).toBe("mona@instapay");
    expect(screen.getByText(S.learner.sees)).toBeInTheDocument();
    expect(screen.getByText(S.learner.notNeeded)).toBeInTheDocument();
  });

  it("follows the stored order, and moving one stores the new order of all four", async () => {
    await open([{ ...instapay, position: 3 }, EMPTY[1]!, { ...bank, position: 0 }, { ...EMPTY[3]!, position: 2 }]);
    expect(screen.getAllByRole("listitem").map((li) => li.dataset.testid)).toEqual(["account-BANK_TRANSFER", "account-INSTAPAY"]);

    const up = named(ar.studio.courses.content.moveUp.replace("{title}", "{name}"), TYPES.INSTAPAY);
    fireEvent.click(button(up));
    await waitFor(() => expect(api.saveLmsPaymentMethods).toHaveBeenCalled());

    expect(sent().map((m) => [m.type, m.position])).toEqual([
      ["INSTAPAY", 0],
      ["BANK_TRANSFER", 1],
      ["VODAFONE_CASH", 2],
      ["OTHER", 3],
    ]);
    await waitFor(() =>
      expect(screen.getAllByRole("listitem").map((li) => li.dataset.testid)).toEqual(["account-INSTAPAY", "account-BANK_TRANSFER"]),
    );
  });

  it("switches one off and leaves everything else as it was", async () => {
    await open();
    fireEvent.click(within(row("INSTAPAY")).getByRole("switch"));

    expect(await within(row("INSTAPAY")).findByText(S.off)).toBeInTheDocument();
    expect(sentSlot("INSTAPAY")).toEqual({ ...instapay, is_active: false });
    expect(sentSlot("BANK_TRANSFER")).toEqual({ ...bank, position: 1 });
    expect(screen.getByText(P.noneActiveWarning)).toBeInTheDocument();
  });

  it("asks for the number instead of switching on an account that has none", async () => {
    await open([instapay, EMPTY[1]!, { ...bank, account_number: null }, EMPTY[3]!]);
    fireEvent.click(within(row("BANK_TRANSFER")).getByRole("switch"));

    expect(within(screen.getByRole("dialog")).getByText(S.needsNumber)).toBeInTheDocument();
    expect(api.saveLmsPaymentMethods).not.toHaveBeenCalled();

    type(P.number.BANK_TRANSFER, "EG99");
    save();
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(sentSlot("BANK_TRANSFER")).toMatchObject({
      account_number: "EG99",
      is_active: true,
    });
  });

  it("names the published courses nobody can buy", async () => {
    await open(TWO, undefined, {
      off_sale_courses: [{ id: "c1", title: "أساسيات التجويد" }],
    });
    expect(screen.getByText(/أساسيات التجويد/)).toBeInTheDocument();
  });
});

describe("adding and changing one", () => {
  it("starts from an empty page: says what is missing, then keeps the new account live", async () => {
    await open(EMPTY);
    expect(screen.getByText(S.emptyTitle)).toBeInTheDocument();
    expect(screen.queryByText(P.noneActiveWarning)).not.toBeInTheDocument();

    fireEvent.click(button(S.add));
    fireEvent.click(screen.getByRole("radio", { name: TYPES.VODAFONE_CASH }));
    save();
    expect(within(screen.getByRole("dialog")).getByText(S.needsNumber)).toBeInTheDocument();
    expect(api.saveLmsPaymentMethods).not.toHaveBeenCalled();

    type(P.number.VODAFONE_CASH, "01000000000");
    type(P.accountName, "منى سمير");
    save();

    expect(await screen.findByTestId("account-VODAFONE_CASH")).toBeInTheDocument();
    expect(sent()).toHaveLength(4);
    expect(sentSlot("VODAFONE_CASH")).toMatchObject({
      account_number: "01000000000",
      account_name: "منى سمير",
      is_active: true,
    });
    expect(sentSlot("INSTAPAY")).toEqual({ ...EMPTY[0], position: 1 });
  });

  it("offers only the ways not used yet, and does not save a box that is no longer shown", async () => {
    await open();
    fireEvent.click(button(S.add));
    expect(screen.getAllByRole("radio")).toHaveLength(2);

    type(P.number.VODAFONE_CASH, "0100");
    fireEvent.click(screen.getByRole("radio", { name: TYPES.OTHER }));
    save();
    expect(within(screen.getByRole("dialog")).getByText(S.needsInstructions)).toBeInTheDocument();
    type(P.instructions, "ادفع في المقر");
    save();

    await screen.findByTestId("account-OTHER");
    expect(sentSlot("OTHER")).toMatchObject({
      instructions: "ادفع في المقر",
      account_number: null,
    });
    expect(sentSlot("INSTAPAY")).toEqual(instapay);
  });

  it("changes one field and sends every other field of every account untouched", async () => {
    await open();
    fireEvent.click(button(named(S.editNamed, "الحساب الرئيسي")));
    type(P.bankName, "بنك القاهرة");
    save();

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(sentSlot("BANK_TRANSFER")).toEqual({
      ...bank,
      bank_name: "بنك القاهرة",
      position: 1,
    });
    expect(sentSlot("INSTAPAY")).toEqual(instapay);
  });

  it("says a refusal in the dialog and keeps what was typed", async () => {
    vi.mocked(api.saveLmsPaymentMethods).mockRejectedValueOnce(new Error("الرقم غير مقبول"));
    await open();
    fireEvent.click(button(named(S.editNamed, TYPES.INSTAPAY)));
    type(P.number.INSTAPAY, "new@instapay");
    save();

    const dialog = screen.getByRole("dialog");
    expect(await within(dialog).findByText("الرقم غير مقبول")).toBeInTheDocument();
    expect(within(dialog).getByLabelText(P.number.INSTAPAY)).toHaveValue("new@instapay");
    expect(within(row("INSTAPAY")).getByText("mona@instapay")).toBeInTheDocument();
  });

  it("deletes one only after asking, by emptying its slot", async () => {
    await open();
    fireEvent.click(button(named(S.editNamed, TYPES.INSTAPAY)));
    fireEvent.click(button(S.remove));
    expect(api.saveLmsPaymentMethods).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId("confirm-action"));

    await waitFor(() => expect(screen.queryByTestId("account-INSTAPAY")).not.toBeInTheDocument());
    expect(sentSlot("INSTAPAY")).toEqual({ ...blank("INSTAPAY", 1), id: "m1" });
    expect(sentSlot("BANK_TRANSFER")).toEqual({ ...bank, position: 0 });
  });
});

describe("what each login may do", () => {
  const noAccountControls = () => {
    expect(screen.queryByRole("switch")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: S.add })).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", {
        name: named(S.editNamed, TYPES.INSTAPAY),
      }),
    ).not.toBeInTheDocument();
  };

  it("shows a receipt reviewer the accounts and lets them change nothing", async () => {
    await open(TWO, ["course_order.read", "course_order.manage"]);
    expect(screen.getByText("mona@instapay")).toBeInTheDocument();
    noAccountControls();
    expect(screen.getByRole("combobox")).toBeDisabled();
  });

  it("lets the accounts keeper change the accounts, and not the currency", async () => {
    await open(TWO, ["payment_method.manage"]);
    expect(within(row("INSTAPAY")).getByRole("switch")).toBeEnabled();
    expect(button(S.add)).toBeEnabled();
    expect(screen.getByRole("combobox")).toBeDisabled();
  });

  it("lets the currency's own permission change it, and puts it back when it is refused", async () => {
    vi.mocked(api.setLmsCurrency).mockRejectedValueOnce(new Error("لا يمكن"));
    await open(TWO, ["course_order.read", "payment_settings.manage"]);
    noAccountControls();

    await act(async () =>
      fireEvent.change(screen.getByRole("combobox"), {
        target: { value: "SAR" },
      }),
    );
    expect(api.setLmsCurrency).toHaveBeenCalledWith("SAR");
    expect(await screen.findByTestId("payments-alert")).toBeInTheDocument();
    expect(screen.getByRole("combobox")).toHaveValue("EGP");
  });

  it("asks the server nothing for a login with neither permission", () => {
    renderStudio(<PaymentsScreen />, ["course.read"]);
    expect(screen.getByText(ar.courses.noAccess)).toBeInTheDocument();
    expect(api.getLmsPaymentMethods).not.toHaveBeenCalled();
  });
});

describe("when the accounts do not load", () => {
  it("says so instead of showing an empty page, and tries again", async () => {
    vi.mocked(api.getLmsPaymentMethods).mockRejectedValueOnce(new Error("down")).mockResolvedValue(answer(TWO));
    renderStudio(<PaymentsScreen />);

    expect(await screen.findByTestId("payments-failed")).toBeInTheDocument();
    expect(screen.queryByText(S.emptyTitle)).not.toBeInTheDocument();
    fireEvent.click(button(ar.studio.courses.retry));
    expect(await screen.findByText("mona@instapay")).toBeInTheDocument();
  });
});
