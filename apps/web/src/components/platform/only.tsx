"use client";

import { useRouter } from "next/navigation";
import { useEffect, type ReactNode } from "react";
import { useAuth } from "@/components/auth-provider";
import { isPlatformAccount } from "./account";

/** Long enough for "enter the academy" to finish its own move to the academy's home. */
const LEAVE_MS = 1500;

/**
 * A rebuilt page reads the panel's own data, which only the panel's frame provides. Inside an academy that
 * frame is not there, so a Super Admin who opens such an address from inside goes to the academy's home.
 */
export function PlatformOnly({ children }: { children: ReactNode }) {
  const { session } = useAuth();
  const router = useRouter();
  const here = isPlatformAccount(session);
  const away = session !== null && !here;

  useEffect(() => {
    if (!away) return;
    const id = setTimeout(() => router.replace("/dashboard"), LEAVE_MS);
    return () => clearTimeout(id);
  }, [away, router]);

  return here ? <>{children}</> : null;
}
