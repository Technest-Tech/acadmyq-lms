import { Suspense } from "react";
import { PlatformOnly } from "@/components/platform/only";
import { SupportScreen } from "@/components/platform/support/support-screen";

/** Super Admin → الدعم الفني: what clients ask for (`?r=<id>` opens one), the office's guides and the help videos. */
export default function AdminSupportPage() {
  return (
    <PlatformOnly permission="platform.manage">
      <Suspense fallback={null}>
        <SupportScreen />
      </Suspense>
    </PlatformOnly>
  );
}
