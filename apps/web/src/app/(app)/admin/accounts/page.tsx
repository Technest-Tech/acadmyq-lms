import { Suspense } from "react";
import { AccountsScreen } from "@/components/platform/accounts/accounts-screen";
import { PlatformOnly } from "@/components/platform/only";

/** Super Admin → الحسابات: what clients owe and paid, their agreements, and how they pay. */
export default function AdminAccountsPage() {
  return (
    <PlatformOnly permission="platform.manage">
      <Suspense fallback={null}>
        <AccountsScreen />
      </Suspense>
    </PlatformOnly>
  );
}
