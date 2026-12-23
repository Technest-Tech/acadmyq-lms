import { redirect } from "next/navigation";

/** The departments are part of the general settings, in the operations section. */
export default function AdminStaffDepartmentsPage() {
  redirect("/admin/operations?tab=settings");
}
