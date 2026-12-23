import { redirect } from "next/navigation";

/** Every login is a tab of the operations section. */
export default function PlatformUsersPage() {
  redirect("/admin/operations?tab=users");
}
