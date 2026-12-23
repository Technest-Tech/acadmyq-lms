import { Suspense } from "react";
import { PlatformOnly } from "@/components/platform/only";
import { PerformanceScreen } from "@/components/platform/performance/performance-screen";

/** Super Admin → أداء الشركة: the month's money by service and by client, how it moves, and what may grow next. */
export default function AdminPerformancePage() {
  return (
    <PlatformOnly permission="academy.read">
      <Suspense fallback={null}>
        <PerformanceScreen />
      </Suspense>
    </PlatformOnly>
  );
}
