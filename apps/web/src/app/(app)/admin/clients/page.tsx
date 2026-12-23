import { Suspense } from "react";
import { ClientsScreen } from "@/components/platform/clients-screen";
import { PlatformOnly } from "@/components/platform/only";

/** Super Admin → العملاء. The list keeps its filters in the address, which needs a Suspense boundary above it. */
export default function ClientsPage() {
  return (
    <PlatformOnly>
      <Suspense fallback={null}>
        <ClientsScreen />
      </Suspense>
    </PlatformOnly>
  );
}
