"use client";

import { useAuth } from "@/components/auth-provider";
import { SalesManager } from "@/components/courses/sales-manager";
import { isStudioAccount } from "@/components/studio/account";
import { StudioOrdersScreen } from "@/components/studio/orders/orders-screen";

/** The studio's orders for a course platform; the sales desk a school that also sells already has. */
export function LmsSalesScreen() {
  const { session } = useAuth();

  return isStudioAccount(session) ? <StudioOrdersScreen /> : <SalesManager />;
}
