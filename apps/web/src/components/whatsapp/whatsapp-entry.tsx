"use client";

import { useSearchParams } from "next/navigation";
import { useAuth } from "@/components/auth-provider";
import { WhatsAppHub } from "@/components/whatsapp/hub/whatsapp-hub";
import { WhatsAppPage } from "@/components/whatsapp/whatsapp-page";
import { useCapability } from "@/lib/capabilities";
import { DESKS_CAPABILITY } from "@/lib/whatsapp-desks-api";

/**
 * Which WhatsApp page this person gets. The owner of an academy with the desks (`whatsapp.desks`,
 * opt-in) gets the new page built around them; everybody else, in every other academy, gets the
 * page they always had, untouched. `/whatsapp?old=1` opens the old page for the owner too, for the
 * few things only it holds (the older assistant group).
 */
export function WhatsAppEntry() {
  const { can, session } = useAuth();
  const old = useSearchParams().get("old") === "1";
  const hasWhatsApp = useCapability("whatsapp.automation");
  const hasDesks =
    (session?.capabilities?.includes(DESKS_CAPABILITY) ?? false) && (session?.role === "ACADEMY_OWNER" || session?.role === "SUPER_ADMIN");

  return hasWhatsApp && hasDesks && can("settings.manage") && !old ? <WhatsAppHub /> : <WhatsAppPage />;
}
