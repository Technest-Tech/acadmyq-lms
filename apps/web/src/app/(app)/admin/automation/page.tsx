import { redirect } from "next/navigation";

/** The numbers, their messages and the gateway are the WhatsApp tab of the products page now. */
export default function AdminAutomationPage() {
  redirect("/admin/products?tab=whatsapp");
}
