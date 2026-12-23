import { redirect } from "next/navigation";

/** What each role may do sits beside the team, in the operations section. */
export default function AdminRolesPage() {
  redirect("/admin/operations?tab=team");
}
