import { Suspense } from "react";
import { PlatformOnly } from "@/components/platform/only";
import { OperationsScreen } from "@/components/platform/operations/operations-screen";

/** Super Admin → التشغيل والإعدادات: the system's health, the team, every login, the log and the general settings. */
export default function AdminOperationsPage() {
  // Each tab asks for its own permission; the page opens for whoever holds any of them.
  return (
    <PlatformOnly>
      <Suspense fallback={null}>
        <OperationsScreen />
      </Suspense>
    </PlatformOnly>
  );
}
