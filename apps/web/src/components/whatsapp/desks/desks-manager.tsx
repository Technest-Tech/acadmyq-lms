"use client";

import { Loader2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";
import { AlertBanner } from "@/components/ui/alert";
import { getDesks, type DesksHome } from "@/lib/whatsapp-desks-api";
import { DeskCard } from "./desk-card";
import { ManagerEye } from "./manager-eye";
import { DeskNumbersCard } from "./numbers-card";
import { useDeskError } from "./shared";

/**
 * WhatsApp page → "الأقسام والأرقام" (opt-in `whatsapp.desks`, the owner only). The academy's
 * three desks — sales, supervision, payments — each with the number it sends from, the numbers it
 * is read on, and where its reminders go; and above them «عين المدير», what the review of the
 * desks' conversations noted for the owner. Until a desk is given a number of its own, everything
 * it sends leaves from the academy's number, exactly as before.
 *
 * `connectionVersion` bumps when the academy's own number links or drops, so the cards follow.
 */
export function WhatsAppDesksManager({ connectionVersion = 0 }: { connectionVersion?: number }) {
  const t = useTranslations("whatsappDesks");
  const errorText = useDeskError();
  const [home, setHome] = useState<DesksHome | null>(null);
  const [error, setError] = useState("");
  const [version, setVersion] = useState(0);

  const load = useCallback(async () => {
    try {
      setHome(await getDesks());
      setVersion((v) => v + 1);
      setError("");
    } catch (err) {
      setError(errorText(err));
    }
  }, [errorText]);

  useEffect(() => {
    void load();
  }, [load, connectionVersion]);

  if (home === null) {
    return error ? (
      <AlertBanner variant="error" message={error} />
    ) : (
      <div className="flex items-center justify-center py-8" data-testid="desks-loading">
        <Loader2 className="text-primary size-6 animate-spin" aria-hidden />
      </div>
    );
  }

  return (
    <div className="space-y-4" data-testid="whatsapp-desks">
      <p className="text-muted-foreground text-sm">{t("intro")}</p>
      {error && <AlertBanner variant="error" message={error} onDismiss={() => setError("")} />}
      {/* عين المدير: once there is a number to read, or a review somebody switched on. */}
      {(home.numbers.some((n) => n.kind === "READ") || home.desks.some((d) => d.watch.enabled)) && <ManagerEye version={version} />}
      <DeskNumbersCard home={home} onChanged={load} />
      {home.desks.map((desk) => (
        <DeskCard key={desk.desk} desk={desk} home={home} onChanged={load} />
      ))}
    </div>
  );
}
