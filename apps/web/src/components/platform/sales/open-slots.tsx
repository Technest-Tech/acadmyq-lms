"use client";

import { Plus } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useMemo, useState } from "react";
import { errorMessage } from "@/components/finance/finance-format";
import { useToast } from "@/components/ui/toast";
import { changeDemoSlot, listDemoSlots, type DemoSlot } from "@/lib/api";
import { formatNumber } from "@/lib/money";
import { dayText, longDay, momentText } from "../format";
import { PfFormDialog } from "../form-dialog";
import { PfEmpty, PfPanel, PfTag } from "../parts";
import { deskToday, usePlatformData } from "../platform-data";
import { PfTable, type PfColumn } from "../table";
import { cairoMoment, HALF_HOURS } from "./rules";

/** The half hours a visitor of the site can book, on Cairo's clock. */
export function OpenSlots() {
  const t = useTranslations("platform.sales.slots");
  const tPanel = useTranslations("platform");
  const locale = useLocale();
  const toast = useToast();
  const { now } = usePlatformData();
  const [slots, setSlots] = useState<DemoSlot[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState<number | null>(null);
  const today = deskToday(now);

  useEffect(() => {
    listDemoSlots()
      .then((answer) => setSlots(answer.slots))
      .catch(() => setFailed(true));
  }, []);

  const withdraw = async (at: number) => {
    setBusy(at);
    try {
      setSlots((await changeDemoSlot(at, true)).slots);
    } catch (e) {
      toast.error(errorMessage(e, tPanel("form.failed")));
    } finally {
      setBusy(null);
    }
  };
  /** «2:30 م», of a time that is not on any day yet. */
  const times = useMemo(
    () => HALF_HOURS.map((value) => ({ value, label: new Intl.DateTimeFormat(locale === "ar" ? "ar-EG-u-nu-latn" : "en-GB", { timeZone: "UTC", hour: "numeric", minute: "2-digit", hour12: true }).format(new Date(`2026-01-01T${value}:00Z`)) })),
    [locale],
  );
  const free = slots?.filter((slot) => !slot.booked).length ?? 0;

  const columns: PfColumn<DemoSlot>[] = [
    { key: "at", label: t("time"), cell: (slot) => momentText(slot.at, locale, true) },
    { key: "state", label: t("state"), cell: (slot) => <PfTag tone={slot.booked ? "blue" : "green"}>{t(slot.booked ? "booked" : "free")}</PfTag> },
    {
      key: "act",
      label: t("action"),
      cell: (slot) =>
        slot.booked ? (
          "—"
        ) : (
          <button type="button" className="pf-btn" disabled={busy !== null} onClick={() => void withdraw(slot.at)} data-testid="slot-withdraw">
            {t("withdraw")}
          </button>
        ),
    },
  ];

  return (
    <PfPanel
      title={slots === null ? t("title") : t("titleCount", { n: formatNumber(free, locale) })}
      action={
        <button type="button" className="pf-btn" onClick={() => setAdding(true)} data-testid="slot-add">
          <Plus size={17} aria-hidden />
          {t("add")}
        </button>
      }
      data-testid="open-slots"
    >
      <PfTable
        columns={columns}
        rows={slots ?? []}
        rowKey={(slot) => String(slot.at)}
        limit={5}
        empty={<PfEmpty title={failed ? t("failed") : slots === null ? tPanel("loading") : t("none")} />}
      />
      {adding && (
        <PfFormDialog
          title={t("add")}
          explain={t("explain")}
          fields={[
            { name: "day", label: t("day"), type: "date", value: today },
            { name: "time", label: t("hour"), type: "select", value: "12:00", options: times },
          ]}
          submit={t("do")}
          onClose={() => setAdding(false)}
          onSubmit={async ({ day = "", time = "" }) => {
            const at = cairoMoment(day, time);
            if (!(at * 1000 > Date.now())) throw new Error(t("past"));
            if (slots?.some((slot) => slot.at === at)) throw new Error(t("there"));
            setSlots((await changeDemoSlot(at, false)).slots);
            toast.success(t("added", { day: longDay(day, locale), weekday: dayText(day, locale, { weekday: "long" }) }));
          }}
          data-testid="slot-form"
        />
      )}
    </PfPanel>
  );
}
