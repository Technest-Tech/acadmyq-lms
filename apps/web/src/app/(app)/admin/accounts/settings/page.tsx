import { redirect } from "next/navigation";

/** /admin/accounts/settings is a tab of the accounts page now (2026-12-23). The redirect keeps old links working. */
export default function MovedSettingsPage() {
  redirect("/admin/accounts?tab=settings");
}
