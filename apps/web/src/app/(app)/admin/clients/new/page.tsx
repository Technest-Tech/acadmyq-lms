import { Suspense } from "react";
import { ClientsScreen } from "@/components/platform/clients-screen";
import { NewClientDialog } from "@/components/platform/new-client";
import { PlatformOnly } from "@/components/platform/only";

/** Super Admin → العملاء → إضافة عميل: the form is a dialog over the list, with an address of its own. */
export default function NewClientPage() {
  return (
    <PlatformOnly>
      <Suspense fallback={null}>
        <ClientsScreen />
        <NewClientDialog />
      </Suspense>
    </PlatformOnly>
  );
}
