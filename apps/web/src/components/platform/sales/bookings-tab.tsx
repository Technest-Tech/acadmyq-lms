"use client";

import { Calendar, ExternalLink, MessageCircle } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useMemo, useState } from "react";
import { useAuth } from "@/components/auth-provider";
import { cancelDemoBooking, moveDemoBooking, setDemoBookingLink, type DemoBooking } from "@/lib/api";
import type { SalesLead } from "@/lib/sales-api";
import { momentText } from "../format";
import { PfFormDialog } from "../form-dialog";
import { PfDetail, PfDialog, PfEmpty, PfPanel, PfQuery, PfSelect, PfTag, type Tone } from "../parts";
import { usePlatformData } from "../platform-data";
import { PfTable, type PfColumn } from "../table";
import { Waiting } from "../waiting";
import { bookingIn } from "../work";
import { BookDemoDialog, DEMO_PRODUCTS, NoSlots, useOpenSlots } from "./book-demo";
import { BookingWhatsApp } from "./booking-whatsapp";
import { OpenSlots } from "./open-slots";
import { kindOfProduct, whatsappLink } from "./rules";
import { SiteRequests } from "./site-requests";

type Step = "move" | "link" | "cancel" | null;

/** How the visitor's last WhatsApp message went: what the office may have to say to them itself. */
const messageState = (booking: DemoBooking): { key: string; tone: Tone } | null => {
  if (booking.message_status === null || booking.message_kind === null) return null;
  if (booking.message_status === "SENT") return booking.message_delivered ? { key: "DELIVERED", tone: "green" } : { key: "SENT", tone: "blue" };
  return { key: booking.message_status, tone: { PENDING: "orange", SENDING: "blue", FAILED: "red", EXPIRED: "red" }[booking.message_status] as Tone };
};

/** «حجوزات العروض»: the demos ahead, then where they come from: the site's requests, the open times, our number. */
export function BookingsTab({
  search,
  product,
  open,
  booking: startBooking,
  onBooking,
  set,
  onLead,
}: {
  search: string;
  product: string;
  /** The booking whose drawer is open. */
  open: string;
  /** The page's own «حجز عرض» was pressed. */
  booking: boolean;
  onBooking: (on: boolean) => void;
  set: (patch: { q?: string; product?: string; booking?: string }) => void;
  onLead: (known: Partial<SalesLead>) => void;
}) {
  const t = useTranslations("platform.sales");
  const tProduct = useTranslations("demoRequests.product");
  const locale = useLocale();
  const { can } = useAuth();
  const { sources, known, scope, refresh } = usePlatformData();
  const [rows, setRows] = useState(sources.bookings);
  // A booking takes or frees a time, so the open ones are read again.
  const [slotsRound, setSlotsRound] = useState(0);
  useEffect(() => setRows(sources.bookings), [sources.bookings]);

  const take = (bookings: DemoBooking[]) => {
    setRows(bookings);
    setSlotsRound((n) => n + 1);
    refresh();
  };
  const asked = search.trim().toLowerCase();
  const digits = asked.replace(/[^0-9]/g, "");
  const shown = useMemo(
    () =>
      rows
        .filter(
          (row) =>
            bookingIn(row, scope) &&
            (product === "" || row.product === product) &&
            (asked === "" || row.name.toLowerCase().includes(asked) || (digits.length >= 3 && row.phone.replace(/[^0-9]/g, "").includes(digits))),
        )
        .sort((a, b) => a.at - b.at),
    [rows, scope, product, asked, digits],
  );
  const chosen = rows.find((row) => row.id === open);
  const productName = (row: DemoBooking) => (tProduct.has(row.product) ? tProduct(row.product as "UNDECIDED") : row.product);

  const columns: PfColumn<DemoBooking>[] = [
    {
      key: "name",
      label: t("column.lead"),
      cell: (row) => (
        <>
          {row.name}
          <small>
            <bdi dir="ltr">{row.phone}</bdi>
          </small>
        </>
      ),
    },
    { key: "product", label: t("column.product"), cell: productName },
    { key: "at", label: t("booking.at"), cell: (row) => momentText(row.at, locale) },
    { key: "way", label: t("booking.way"), cell: (row) => t(`book.ways.${row.way}`) },
    { key: "message", label: t("booking.message"), cell: (row) => <MessageTag booking={row} /> },
    {
      key: "link",
      label: t("booking.link"),
      cell: (row) => (row.way === "CALL" ? "—" : row.meeting_url === null ? <PfTag tone="orange">{t("booking.noLink")}</PfTag> : <PfTag tone="green">{t("booking.linked")}</PfTag>),
    },
  ];

  return (
    <>
      <PfPanel data-testid="bookings">
        <div className="pf-tools">
          <PfQuery value={search} onChange={(q) => set({ q })} placeholder={t("search")} data-testid="sales-search" />
          {scope === "all" && (
            <PfSelect aria-label={t("allProducts")} value={product} onChange={(e) => set({ product: e.target.value })} data-testid="bookings-product">
              <option value="">{t("allProducts")}</option>
              {DEMO_PRODUCTS.map((key) => (
                <option key={key} value={key}>
                  {tProduct(key)}
                </option>
              ))}
            </PfSelect>
          )}
          <button type="button" className="pf-btn" onClick={() => onBooking(true)} data-testid="booking-new">
            <Calendar size={17} aria-hidden />
            {t("bookTime")}
          </button>
        </div>
        <PfTable
          columns={columns}
          rows={shown}
          rowKey={(row) => row.id}
          onOpen={(row) => set({ booking: row.id })}
          resetKey={`${scope}|${product}|${search}`}
          empty={
            known.has("bookings") ? <PfEmpty title={t(rows.length === 0 ? "booking.none" : "booking.noMatch")} /> : <Waiting on="bookings" unread={t("booking.unread")} />
          }
          data-testid="bookings-table"
        />
      </PfPanel>

      <SiteRequests onLead={onLead} />
      <OpenSlots key={slotsRound} />
      {can("automation.manage") && <BookingWhatsApp />}

      {open !== "" && known.has("bookings") && (
        <BookingDrawer key={open} booking={chosen} productName={chosen === undefined ? "" : productName(chosen)} onClose={() => set({ booking: "" })} onChanged={take} onLead={onLead} />
      )}
      {startBooking && <BookDemoDialog onClose={() => onBooking(false)} onBooked={take} />}
    </>
  );
}

function MessageTag({ booking }: { booking: DemoBooking }) {
  const t = useTranslations("platform.sales.booking");
  const state = messageState(booking);
  if (state === null) return <>—</>;
  return (
    <>
      <PfTag tone={state.tone}>{t(`state.${state.key}`)}</PfTag>
      <small>{t(`kind.${booking.message_kind!}`)}</small>
    </>
  );
}

function BookingDrawer({
  booking,
  productName,
  onClose,
  onChanged,
  onLead,
}: {
  booking: DemoBooking | undefined;
  productName: string;
  onClose: () => void;
  onChanged: (bookings: DemoBooking[]) => void;
  onLead: (known: Partial<SalesLead>) => void;
}) {
  const t = useTranslations("platform.sales");
  const tPanel = useTranslations("platform");
  const locale = useLocale();
  const [step, setStep] = useState<Step>(null);

  if (booking === undefined) {
    return (
      <PfDialog title={t("booking.title")} drawer onClose={onClose} data-testid="booking-drawer">
        <div className="pf-pad">
          <p className="pf-warn">{t("booking.gone")}</p>
        </div>
      </PfDialog>
    );
  }
  const whatsapp = whatsappLink(booking.phone);
  const when = momentText(booking.at, locale, true);
  const close = () => setStep(null);
  const explain = (tells: string) => (
    <>
      {booking.name} · {when}
      <br />
      {tells}
    </>
  );

  return (
    <>
      <PfDialog title={booking.name} drawer onClose={onClose} data-testid="booking-drawer">
        <div className="pf-pad">
          <PfDetail label={t("booking.at")}>{when}</PfDetail>
          <PfDetail label={t("booking.way")}>{t(`book.ways.${booking.way}`)}</PfDetail>
          <PfDetail label={t("column.product")}>{productName}</PfDetail>
          <PfDetail
            label={t("form.phone")}
            action={
              whatsapp !== null && (
                <a href={whatsapp} target="_blank" rel="noreferrer" className="pf-btn">
                  <MessageCircle size={16} aria-hidden />
                  {t("whatsapp")}
                </a>
              )
            }
          >
            <bdi dir="ltr">{booking.phone}</bdi>
          </PfDetail>
          <PfDetail label={t("booking.message")}>
            <MessageTag booking={booking} />
          </PfDetail>
          {booking.way === "MEETING" && (
            <PfDetail
              label={t("booking.link")}
              action={
                <button type="button" className="pf-btn" onClick={() => setStep("link")} data-testid="booking-link">
                  {t(booking.meeting_url === null ? "booking.addLink" : "booking.editLink")}
                </button>
              }
            >
              {booking.meeting_url === null ? (
                <PfTag tone="orange">{t("booking.noLink")}</PfTag>
              ) : (
                <a href={booking.meeting_url} target="_blank" rel="noreferrer" dir="ltr">
                  {booking.meeting_url} <ExternalLink size={13} aria-hidden />
                </a>
              )}
            </PfDetail>
          )}
          {booking.message !== null && (
            <p className="pf-explain" dir="auto" style={{ whiteSpace: "pre-wrap" }}>
              {booking.message}
            </p>
          )}
          <div className="pf-acts" style={{ marginTop: 10 }}>
            <button
              type="button"
              className="pf-btn"
              onClick={() => onLead({ name: booking.name, phone: booking.phone, kind: kindOfProduct(booking.product), source: "WEBSITE", note: booking.message })}
              data-testid="booking-to-lead"
            >
              {t("booking.toLead")}
            </button>
          </div>
        </div>
        <div className="pf-foot">
          <button type="button" className="pf-btn pf-danger" onClick={() => setStep("cancel")} data-testid="booking-cancel">
            {t("booking.cancel")}
          </button>
          <button type="button" className="pf-btn pf-primary" onClick={() => setStep("move")} data-testid="booking-move">
            {t("booking.move")}
          </button>
        </div>
      </PfDialog>

      {step === "move" && <MoveDialog booking={booking} explain={explain(t("booking.moveTells"))} onClose={close} onChanged={onChanged} />}
      {step === "link" && (
        <PfFormDialog
          title={t("booking.link")}
          explain={explain(t("booking.linkTells"))}
          fields={[{ name: "url", label: t("booking.url"), value: booking.meeting_url ?? "", dir: "ltr", maxLength: 500, optional: booking.meeting_url !== null }]}
          submit={t("save")}
          onClose={close}
          onSubmit={async ({ url = "" }) => {
            if (url !== "" && !/^https:\/\/\S+$/.test(url)) throw new Error(t("booking.wrongUrl"));
            onChanged((await setDemoBookingLink(booking.id, url || null)).bookings);
          }}
          data-testid="booking-link-form"
        />
      )}
      {step === "cancel" && (
        <PfFormDialog
          title={t("booking.cancel")}
          explain={explain(t("booking.cancelTells"))}
          submit={t("booking.cancelDo")}
          back={tPanel("back")}
          danger
          onClose={close}
          onSubmit={async () => {
            onChanged((await cancelDemoBooking(booking.id)).bookings);
            onClose();
          }}
          data-testid="booking-cancel-confirm"
        />
      )}
    </>
  );
}

function MoveDialog({ booking, explain, onClose, onChanged }: { booking: DemoBooking; explain: React.ReactNode; onClose: () => void; onChanged: (bookings: DemoBooking[]) => void }) {
  const t = useTranslations("platform.sales");
  const locale = useLocale();
  const { slots, failed } = useOpenSlots();
  if (slots === null || slots.length === 0) return <NoSlots title={t("booking.move")} failed={failed} slots={slots} onClose={onClose} />;
  return (
    <PfFormDialog
      title={t("booking.move")}
      explain={explain}
      fields={[{ name: "at", label: t("booking.newTime"), type: "select", value: String(slots[0]!.at), options: slots.map((slot) => ({ value: String(slot.at), label: momentText(slot.at, locale, true) })) }]}
      submit={t("save")}
      onClose={onClose}
      onSubmit={async ({ at }) => onChanged((await moveDemoBooking(booking.id, Number(at))).bookings)}
      data-testid="booking-move-form"
    />
  );
}
