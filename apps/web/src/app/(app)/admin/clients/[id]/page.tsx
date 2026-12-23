import { Suspense } from "react";
import { ClientFileScreen } from "@/components/platform/client-file/screen";
import { PlatformOnly } from "@/components/platform/only";

/** Super Admin → one client's file. The open tab is read from the address, which needs a Suspense boundary. */
export default async function ClientPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  return (
    <PlatformOnly>
      <Suspense fallback={null}>
        <ClientFileScreen key={id} clientId={id} />
      </Suspense>
    </PlatformOnly>
  );
}
