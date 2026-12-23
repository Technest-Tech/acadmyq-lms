import { Suspense } from "react";
import { PlatformOnly } from "@/components/platform/only";
import { SalesScreen } from "@/components/platform/sales/sales-screen";

/** Super Admin → المبيعات والتسويق: who asked about the system, their demos and trials, and the campaigns. */
export default function AdminSalesPage() {
  return (
    <PlatformOnly permission="platform.manage">
      <Suspense fallback={null}>
        <SalesScreen />
      </Suspense>
    </PlatformOnly>
  );
}
