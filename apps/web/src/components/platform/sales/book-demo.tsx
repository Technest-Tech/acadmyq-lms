"use client";

import { useLocale, useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { createDemoBooking, listDemoSlots, type DemoBooking, type DemoRequestProduct, type DemoSlot } from "@/lib/api";
import type { SalesLead } from "@/lib/sales-api";
import { momentText } from "../format";
import { PfFormDialog, type PfField } from "../form-dialog";
import { PfDialog } from "../parts";
import { usePlatformData } from "../platform-data";
import { PRODUCT_OF_KIND } from "./rules";

export const DEMO_PRODUCTS = ["ACADEMY_MANAGEMENT", "COURSE_PLATFORM", "CUSTOM_BUILD", "UNDECIDED"] as const satisfies readonly DemoRequestProduct[];

/** The half hours open for a demo. Null until read; `failed` when they could not be. */
export function useOpenSlots(): { slots: DemoSlot[] | null; failed: boolean } {
  const [slots, setSlots] = useState<DemoSlot[] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    listDemoSlots()
      .then((answer) => setSlots(answer.slots.filter((slot) => !slot.booked)))
      .catch(() => setFailed(true));
  }, []);
  return { slots, failed };
}

/** What a form with a list of open times says while there is none to pick: reading, not read, or nothing open. */
export function NoSlots({ title, failed, slots, onClose }: { title: string; failed: boolean; slots: DemoSlot[] | null; onClose: () => void }) {
  const t = useTranslations("platform.sales.book");
  const tPanel = useTranslations("platform");
  return (
    <PfDialog title={title} onClose={onClose} data-testid="no-slots">
      <div className="pf-fields">
        {failed ? <p className="pf-warn">{t("slotsFailed")}</p> : slots === null ? tPanel("loading") : <p className="pf-explain">{t("noSlots")}</p>}
      </div>
    </PfDialog>
  );
}

/**
 * «حجز عرض», for someone the office spoke to. Booking sends them a WhatsApp confirmation, so whoever books says
 * outright that they agreed to it: the box starts empty.
 */
export function BookDemoDialog({ lead, onClose, onBooked }: { lead?: SalesLead; onClose: () => void; onBooked?: (bookings: DemoBooking[]) => void }) {
  const t = useTranslations("platform.sales.book");
  const tProduct = useTranslations("demoRequests.product");
  const locale = useLocale();
  const { scope, refresh } = usePlatformData();
  const { slots, failed } = useOpenSlots();
  const [agreed, setAgreed] = useState(false);

  if (slots === null || slots.length === 0) return <NoSlots title={t("title")} failed={failed} slots={slots} onClose={onClose} />;

  const product = lead ? PRODUCT_OF_KIND[lead.kind] : scope === "courses" ? "COURSE_PLATFORM" : "ACADEMY_MANAGEMENT";
  const fields: PfField[] = [
    { name: "name", label: t("name"), value: lead ? (lead.academy_name ?? lead.name) : "", maxLength: 120 },
    { name: "phone", label: t("phone"), type: "tel", value: lead?.phone ?? "", maxLength: 32 },
    { name: "product", label: t("product"), type: "select", value: product, options: DEMO_PRODUCTS.map((value) => ({ value, label: tProduct(value) })) },
    { name: "way", label: t("way"), type: "select", value: "MEETING", options: (["MEETING", "CALL"] as const).map((value) => ({ value, label: t(`ways.${value}`) })) },
    { name: "at", label: t("at"), type: "select", value: String(slots[0]!.at), options: slots.map((slot) => ({ value: String(slot.at), label: momentText(slot.at, locale, true) })) },
    { name: "note", label: t("note"), type: "area", maxLength: 2000, optional: true },
  ];

  return (
    <PfFormDialog
      title={t("title")}
      explain={t("tells")}
      fields={fields}
      submit={t("do")}
      onClose={onClose}
      onSubmit={async ({ name = "", phone = "", product: about, way, at, note }) => {
        if (!agreed) throw new Error(t("consentNeeded"));
        const { bookings } = await createDemoBooking({
          name,
          phone,
          product: about as DemoRequestProduct,
          way: way === "CALL" ? "CALL" : "MEETING",
          at: Number(at),
          note: note || null,
          consent: true,
        });
        onBooked?.(bookings);
        refresh();
      }}
      data-testid="book-demo"
    >
      <label className="pf-tick">
        <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} data-testid="book-consent" />
        {t("consent")}
      </label>
    </PfFormDialog>
  );
}
