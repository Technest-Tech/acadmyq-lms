import { Suspense } from "react";
import { ClientsScreen } from "@/components/platform/clients-screen";
import { PlatformOnly } from "@/components/platform/only";

/** Super Admin → العملاء → المحذوفون: the clients that were deleted and can come back. */
export default function DeletedClientsPage() {
  return (
    <PlatformOnly>
      <Suspense fallback={null}>
        <ClientsScreen deleted />
      </Suspense>
    </PlatformOnly>
  );
}
