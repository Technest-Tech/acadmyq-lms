import { redirect } from "next/navigation";

/** The site's requests, the booked demos and our own number are a tab of the sales section now. */
export default function AdminDemoRequestsPage() {
  redirect("/admin/sales?tab=bookings");
}
