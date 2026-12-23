"use client";

import { useRouter } from "next/navigation";
import { useEffect, type ReactNode } from "react";
import { useAuth } from "@/components/auth-provider";
import { isPlatformAccount } from "../account";
import { operationsHref } from "./rules";

/** `/audit` is an academy's own log. From the platform's panel it leads to the panel's, which covers every academy. */
export function AuditDoor({ children }: { children: ReactNode }) {
  const { session } = useAuth();
  const router = useRouter();
  const away = isPlatformAccount(session);
  useEffect(() => {
    if (away) router.replace(operationsHref("log"));
  }, [away, router]);
  return away ? null : <>{children}</>;
}
