import { AccountPage } from "@/components/platform/accounts/account-page";
import { PlatformOnly } from "@/components/platform/only";

/** Super Admin → الحسابات → one client who is not on the platform. A platform client's account is a tab of its file. */
export default async function AdminAccountPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  return (
    <PlatformOnly permission="platform.manage">
      <AccountPage key={id} clientId={id} />
    </PlatformOnly>
  );
}
