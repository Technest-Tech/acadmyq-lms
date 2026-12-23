import { Suspense } from "react";
import { PlatformOnly } from "@/components/platform/only";
import { SubscriptionsScreen } from "@/components/platform/subscriptions-screen";

/** Super Admin → الاشتراكات: when each client's trial or paid period ends, and what it is waiting for. */
export default function SubscriptionsPage() {
  return (
    <PlatformOnly permission="platform.manage">
      <Suspense fallback={null}>
        <SubscriptionsScreen />
      </Suspense>
    </PlatformOnly>
  );
}
