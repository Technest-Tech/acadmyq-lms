import { Suspense } from "react";
import { PlatformOnly } from "@/components/platform/only";
import { TeamScreen } from "@/components/platform/team/team-screen";

/** Super Admin → الفريق والرواتب: who works here, alone or as a team, and what each is paid. */
export default function AdminTeamPage() {
  return (
    <PlatformOnly permission="platform.manage">
      <Suspense fallback={null}>
        <TeamScreen />
      </Suspense>
    </PlatformOnly>
  );
}
