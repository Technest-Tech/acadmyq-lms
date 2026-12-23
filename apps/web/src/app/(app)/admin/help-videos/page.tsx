import { redirect } from "next/navigation";

/** The recordings behind the clients' help are part of the help centre now. */
export default function AdminHelpVideosPage() {
  redirect("/admin/support?tab=help");
}
