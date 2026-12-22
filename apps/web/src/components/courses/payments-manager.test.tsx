import { render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AuthContext } from "@/components/auth-provider";
import type { LmsPaymentMethod } from "@/lib/api";
import { authValue, makeSession } from "@/test/auth";
import arMessages from "../../../messages/ar.json";
import { PaymentsManager } from "./payments-manager";

/**
 * Who may change where the money lands (docs/lms/10 §2, V1-08).
 *
 * Reviewing receipts (`course_order.manage`), keeping the receiving accounts
 * (`payment_method.manage`) and choosing the selling currency (`payment_settings.manage`) are three
 * separate things. This page must not offer someone a control the API would refuse.
 */

vi.mock("@/lib/api", async (importActual) => ({
  ...(await importActual<typeof import("@/lib/api")>()),
  getLmsPaymentMethods: vi.fn(),
  saveLmsPaymentMethods: vi.fn(),
  setLmsCurrency: vi.fn(),
}));

import * as api from "@/lib/api";

const P = arMessages.courses.payments;

const METHODS: LmsPaymentMethod[] = (
  ["INSTAPAY", "VODAFONE_CASH", "BANK_TRANSFER", "OTHER"] as const
).map((type, position) => ({
  id: type === "INSTAPAY" ? "m1" : null,
  type,
  label: null,
  account_name: type === "INSTAPAY" ? "أكاديمية نور" : null,
  account_number: type === "INSTAPAY" ? "noor@instapay" : null,
  bank_name: null,
  instructions: null,
  is_active: type === "INSTAPAY",
  position,
}));

async function open(permissions: string[]) {
  vi.mocked(api.getLmsPaymentMethods).mockResolvedValue({
    methods: METHODS,
    currency: "EGP",
    active_count: 1,
  });
  render(
    <NextIntlClientProvider locale="ar" messages={arMessages}>
      <AuthContext.Provider value={authValue(makeSession("CR_DESK", { permissions }))}>
        <PaymentsManager />
      </AuthContext.Provider>
    </NextIntlClientProvider>,
  );
  await screen.findByDisplayValue("noor@instapay");
}

/** Every control of the four account cards: text boxes, text areas and on/off switches. */
function accountControls(): HTMLElement[] {
  return [
    ...screen.getAllByRole("textbox"),
    ...screen.queryAllByRole("checkbox"),
    ...screen.queryAllByRole("switch"),
  ];
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("the receiving accounts page, by what the login may do", () => {
  it("shows a receipt reviewer the accounts and lets them change nothing", async () => {
    await open(["course_order.read", "course_order.manage"]);

    expect(screen.queryByRole("button", { name: P.save })).not.toBeInTheDocument();
    for (const control of accountControls()) expect(control).toBeDisabled();
    expect(screen.getByRole("combobox")).toBeDisabled();
  });

  it("lets the accounts keeper edit the accounts, and not the currency", async () => {
    await open(["payment_method.manage"]);

    expect(screen.getByRole("button", { name: P.save })).toBeInTheDocument();
    expect(screen.getByDisplayValue("noor@instapay")).toBeEnabled();
    expect(screen.getByRole("combobox")).toBeDisabled();
  });

  it("lets only the currency's own capability change the currency", async () => {
    await open(["course_order.read", "payment_settings.manage"]);

    expect(screen.getByRole("combobox")).toBeEnabled();
    expect(screen.queryByRole("button", { name: P.save })).not.toBeInTheDocument();
    for (const control of accountControls()) expect(control).toBeDisabled();
  });
});
