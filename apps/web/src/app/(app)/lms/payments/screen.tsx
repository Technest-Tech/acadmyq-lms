"use client";

import { useAuth } from "@/components/auth-provider";
import { PaymentsManager } from "@/components/courses/payments-manager";
import { isStudioAccount } from "@/components/studio/account";
import { StudioPaymentsScreen } from "@/components/studio/payments/payments-screen";

/**
 * `/lms/payments` has two drawings of the same four receiving accounts: the studio's page for a
 * course platform, and the one a school that also sells courses always had.
 */
export function PaymentsScreen() {
  const { session } = useAuth();

  return isStudioAccount(session) ? (
    <StudioPaymentsScreen />
  ) : (
    <PaymentsManager />
  );
}
