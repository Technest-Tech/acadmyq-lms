import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AuthContext } from "@/components/auth-provider";
import { ToastProvider } from "@/components/ui/toast";
import { authValue, makeSession } from "@/test/auth";
import enMessages from "../../../messages/en.json";
import { AgreementFormModal } from "./agreement-form-modal";

// The one agreement form turns "monthly / every 6 months / yearly at 15% off / one payment + yearly support /
// outright" into the payments the book will expect.

vi.mock("@/lib/api", async (importActual) => ({
  ...(await importActual<typeof import("@/lib/api")>()),
  setClientAgreement: vi.fn(),
  createAccount: vi.fn(),
}));

import * as api from "@/lib/api";

const wrap = (node: React.ReactNode) => (
  <NextIntlClientProvider locale="en" messages={enMessages}>
    <AuthContext.Provider value={authValue(makeSession("SUPER_ADMIN", { permissions: ["platform.manage"] }))}>
      <ToastProvider>{node}</ToastProvider>
    </AuthContext.Provider>
  </NextIntlClientProvider>
);

describe("AgreementFormModal", () => {
  beforeEach(() => vi.clearAllMocks());

  it("prices a yearly agreement from the monthly price and a discount, and keeps the saving on record", async () => {
    const user = userEvent.setup();
    vi.mocked(api.setClientAgreement).mockResolvedValue({} as never);
    const onSaved = vi.fn();
    render(
      wrap(
        <AgreementFormModal
          open
          target={{ kind: "academy", academyId: "a1", name: "Noor Academy" }}
          onClose={vi.fn()}
          onSaved={onSaved}
        />,
      ),
    );

    await user.click(screen.getByTestId("plan-YEARLY"));
    await user.type(screen.getByTestId("agr-monthly"), "1000");
    await user.type(screen.getByTestId("agr-discount"), "15");
    // 12 × 1,000 at 15% off.
    expect(screen.getByTestId("agr-cycle")).toHaveTextContent("10,200");
    expect(screen.getByTestId("agr-cycle")).toHaveTextContent("12,000");

    await user.click(screen.getByTestId("agreement-save"));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(vi.mocked(api.setClientAgreement).mock.calls[0]![1]).toMatchObject({
      plan: "YEARLY",
      recurring: { amount_minor: 1_020_000, list_amount_minor: 1_200_000 },
    });
  });

  it("sells the system once with yearly support and server for a new client off our servers", async () => {
    const user = userEvent.setup();
    vi.mocked(api.createAccount).mockResolvedValue({} as never);
    render(wrap(<AgreementFormModal open target={{ kind: "new" }} onClose={vi.fn()} onSaved={vi.fn()} />));

    await user.type(screen.getByLabelText(enMessages.accounts.agreement.clientName), "Al-Huda");
    await user.click(screen.getByTestId("plan-ONE_TIME_SUPPORT"));
    await user.type(screen.getByTestId("agr-onetime"), "30000");
    await user.type(screen.getByTestId("agr-support"), "5000");
    // The preview shows the purchase and the yearly renewals.
    expect(screen.getByTestId("agr-preview")).toHaveTextContent("System purchase");
    expect(screen.getByTestId("agr-preview")).toHaveTextContent("Yearly support & server");

    await user.click(screen.getByTestId("agreement-save"));
    await waitFor(() => expect(api.createAccount).toHaveBeenCalled());
    const input = vi.mocked(api.createAccount).mock.calls[0]![0];
    expect(input.name).toBe("Al-Huda");
    expect(input.agreement).toMatchObject({
      plan: "ONE_TIME_SUPPORT",
      one_time: { installments: [expect.objectContaining({ amount_minor: 3_000_000 })] },
      recurring: { amount_minor: 500_000 },
    });
  });

  it("refuses to save a monthly agreement with no price", async () => {
    const user = userEvent.setup();
    render(
      wrap(<AgreementFormModal open target={{ kind: "academy", academyId: "a1", name: "Noor" }} onClose={vi.fn()} onSaved={vi.fn()} />),
    );
    await user.click(screen.getByTestId("agreement-save"));
    expect(await screen.findByRole("alert")).toHaveTextContent(enMessages.accounts.agreement.errors.price);
    expect(api.setClientAgreement).not.toHaveBeenCalled();
  });
});
