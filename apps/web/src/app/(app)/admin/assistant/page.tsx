import { Suspense } from "react";
import { PlatformOnly } from "@/components/platform/only";
import { AssistantScreen } from "@/components/platform/assistant/assistant-screen";

/** Super Admin → المساعد: a few questions answered from the panel's own data. */
export default function AdminAssistantPage() {
  return (
    <PlatformOnly permission="platform.manage">
      <Suspense fallback={null}>
        <AssistantScreen />
      </Suspense>
    </PlatformOnly>
  );
}
