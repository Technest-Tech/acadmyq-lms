import { Suspense } from "react";
import { WhatsAppEntry } from "@/components/whatsapp/whatsapp-entry";

/**
 * The academy's WhatsApp page: link the number, choose and launch lesson reminders; for an academy
 * with the desks, the page built around them. API enforced.
 */
export default function WhatsAppRoute() {
  return (
    <Suspense fallback={null}>
      <WhatsAppEntry />
    </Suspense>
  );
}
