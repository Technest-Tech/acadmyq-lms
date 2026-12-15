import type { Metadata } from "next";
import { DemoForm } from "@/components/marketing/demo-form";
import { WHATSAPP } from "@/content/marketing/site";
import Link from "next/link";
import { market, money, priceFor } from "@/content/marketing/market";
import { CONTACT, marketing, ROUTES } from "@/content/marketing";
import { pageMetadata } from "../page-meta";

/**
 * The contact page: the demo-request form, and an honest account of what happens after you send it.
 *
 * The email and phone block appears only when the deployment configured one
 * (`NEXT_PUBLIC_CONTACT_EMAIL` / `NEXT_PUBLIC_CONTACT_PHONE`). Unset, the page says the form is the
 * route to us — which is true — rather than printing an address nobody reads.
 */

export async function generateMetadata(): Promise<Metadata> {
  const { locale, t } = await marketing();

  return pageMetadata({
    meta: t.meta.contact,
    path: ROUTES.contact,
    ogImage: "/marketing/og-home.png",
    locale,
  });
}

export default async function ContactPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { locale, t } = await marketing();
  const ar = locale === "ar";
  const q = await searchParams;
  const courses = q.product === "courses";
  const trial = !courses && q.intent === "trial";
  const n = Number(q.students);
  const annual = q.annual === "1",
    wa = q.wa === "1";
  const offer =
    trial && Number.isInteger(n) && n > 0 && n <= 1000000
      ? money(priceFor(n, annual, wa).total, locale) +
        " · " +
        n +
        (ar ? " طالب" : " students") +
        (annual
          ? ar
            ? " · سنوي"
            : " · Annual"
          : ar
            ? " · شهري"
            : " · Monthly") +
        (wa ? (ar ? " · مع واتساب" : " · WhatsApp") : "")
      : "";
  return (
    <section className="aq-contact">
      <div className="aq-width aq-pair">
        <div>
          <h1>
            {trial
              ? ar
                ? "جرّب النظام باسم أكاديميتك"
                : "Request your own academy trial"
              : ar
                ? "احجز شرحًا يناسب أكاديميتك"
                : "Book your walkthrough"}
          </h1>
          <p>
            {trial
              ? ar
                ? "اكتب اسم الأكاديمية وبيانات التواصل عشان نجهّز لك التجربة. مش محتاج تبعت لوجو."
                : "Share your academy and contact details to get started. No logo required."
              : ar
                ? "اختار وقت يناسبك أو سيب لنا رقمك عشان نرتب معاك موعد."
                : "Choose a time or leave your number to arrange a call."}
          </p>
          {offer && (
            <p>
              <b>{offer}</b>
            </p>
          )}
          <Link
            href={trial ? "/contact" : "/contact?intent=trial"}
            className="aq-text"
          >
            {trial
              ? ar
                ? "أفضل شرحًا شخصيًا"
                : "Book a demo instead"
              : ar
                ? "اطلب تجربة نظام الإدارة"
                : "Request a management trial"}
          </Link>
          <a
            href={WHATSAPP.url}
            className="aq-text"
            target="_blank"
            rel="noopener noreferrer"
          >
            {ar ? "تواصل معنا على واتساب" : "Chat on WhatsApp"}
          </a>
          {CONTACT.email && (
            <a className="aq-text" href={"mailto:" + CONTACT.email}>
              {CONTACT.email}
            </a>
          )}
          {CONTACT.phone && (
            <a className="aq-text" href={"tel:" + CONTACT.phone}>
              {CONTACT.phone}
            </a>
          )}
          <p>
            {market.label[locale]} · {market.currency}
          </p>
        </div>
        <DemoForm
          key={String(trial) + offer + String(courses)}
          t={t}
          locale={locale}
          trial={trial}
          offer={offer}
          defaultProduct={courses ? "COURSE_PLATFORM" : "ACADEMY_MANAGEMENT"}
        />
      </div>
    </section>
  );
}
