"use client";

import { notFound } from "next/navigation";
import { useAuth } from "@/components/auth-provider";
import { isStudioAccount } from "@/components/studio/account";
import { StudioCouponsScreen } from "@/components/studio/coupons/coupons-screen";

/** Coupons belong to the course platforms: a school that also sells courses has no such page. */
export function LmsCouponsScreen() {
  const { session } = useAuth();

  if (session !== null && !isStudioAccount(session)) notFound();
  return <StudioCouponsScreen />;
}
