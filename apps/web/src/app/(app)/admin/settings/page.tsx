import { redirect } from "next/navigation";

/** The platform's settings are a tab of the operations section. */
export default function PlatformSettingsPage() {
  redirect("/admin/operations?tab=settings");
}
