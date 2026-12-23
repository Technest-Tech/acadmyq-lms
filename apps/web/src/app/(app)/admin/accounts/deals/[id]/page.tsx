import { LinePage } from "@/components/platform/accounts/line-page";
import { PlatformOnly } from "@/components/platform/only";

/** Super Admin → الحسابات → one line of an agreement: its instalments and the payments against it. */
export default async function AdminAccountsDealPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  return (
    <PlatformOnly permission="platform.manage">
      <LinePage key={id} dealId={id} />
    </PlatformOnly>
  );
}
