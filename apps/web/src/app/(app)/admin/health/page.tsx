import { redirect } from "next/navigation";

/** The system's health is the first tab of the operations section. */
export default function AdminHealthPage() {
  redirect("/admin/operations");
}
