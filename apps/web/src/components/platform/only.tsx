"use client";

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, type ReactNode } from "react";
import { useAuth } from "@/components/auth-provider";
import { isPlatformAccount } from "./account";
import { PfEmpty, PfPanel } from "./parts";

/** Long enough for "enter the academy" to finish its own move to the academy's home. */
const LEAVE_MS = 1500;

/**
 * A rebuilt page reads the panel's own data, which only the panel's frame provides. Inside an academy that
 * frame is not there, so a Super Admin who opens such an address from inside goes to the academy's home.
 * `permission` is what the page needs from a platform account; the server refuses the same person on its own.
 */
export function PlatformOnly({ permission, children }: { permission?: string; children: ReactNode }) {
  const { session, can } = useAuth();
  const router = useRouter();
  const here = isPlatformAccount(session);
  const away = session !== null && !here;

  useEffect(() => {
    if (!away) return;
    const id = setTimeout(() => router.replace("/dashboard"), LEAVE_MS);
    return () => clearTimeout(id);
  }, [away, router]);

  if (!here) return null;
  return permission === undefined || can(permission) ? <>{children}</> : <NoAccess />;
}

function NoAccess() {
  const t = useTranslations("platform");
  return (
    <div className="pf-ui pf-pile">
      <PfPanel>
        <PfEmpty title={t("noAccess")} />
      </PfPanel>
    </div>
  );
}
