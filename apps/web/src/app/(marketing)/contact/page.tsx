import type { Metadata } from "next";
import { DemoForm } from "@/components/marketing/demo-form";
import { customWhatsapp, WHATSAPP } from "@/content/marketing/site";
import Link from "next/link";
import { market, money } from "@/content/marketing/market";
import {
  selectionFrom,
  describeSelection,
} from "@/content/marketing/selection";
import { redirect } from "next/navigation";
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
    ogImage: "/marketing/og-home-v2.png",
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
  const custom = q.product === "custom";
  const ready = !courses && !custom;
  const trial = ready && q.intent === "trial";
  // The course platform's own start: the trial form, asking the server for that product by name.
  const start = courses && q.intent === "trial";
  const subscribe = ready && q.intent === "subscribe";
  const choice = trial || subscribe ? selectionFrom(q) : undefined;
  if (subscribe && !choice) redirect("/#pricing");
  const plan = choice ? describeSelection(choice, locale) : undefined;
  const offer = plan?.offer ?? "";
  return (
    <section className="aq-contact">
      <div className="aq-width aq-pair">
        <div>
          <h1>
            {subscribe
              ? ar
                ? "راجع طلب اشتراكك"
                : "Review your subscription request"
              : trial
                ? ar
                  ? "جرّب النظام باسم أكاديميتك لمدة ٥ أيام"
                  : "Try your own academy for 5 days"
                : start
                  ? ar
                    ? "افتح منصة كورساتك"
                    : "Open your course platform"
                  : custom
                    ? ar
                      ? "احجز مكالمة أو ميتنج واحكيلنا فكرتك"
                      : "Book a call or meeting and tell us your idea"
                    : ar
                      ? "احجز مكالمة أو ميتنج"
                      : "Book a call or meeting"}
          </h1>
          <p>
            {subscribe
              ? ar
                ? "بعد إرسال الطلب هنتواصل معاك لتأكيد الباقة وترتيب الدفع والتفعيل. مش هيتخصم منك أي مبلغ هنا."
                : "We’ll contact you to confirm the plan and arrange payment and activation. No payment is taken here."
              : trial
                ? ar
                  ? "الخمسة أيام بيبدأوا من وقت ما حسابك يجهز. التجربة مجانية ومش محتاج بطاقة دفع."
                  : "Your five free days start when your account is ready. No card required."
                : start
                  ? ar
                    ? "حساب باسمك تبدأ عليه كورساتك، من غير بيانات تجريبية ومن غير بطاقة دفع."
                    : "An account of your own to start your courses on, with no sample data and no card."
                  : custom
                    ? ar
                      ? "مش لازم تكون مرتّب كل حاجة. اكتب اللي في بالك وسيب رقمك، وهنكلمك نفهم منك ونقولك نقدر نعمله إزاي وهيتكلف كام."
                      : "You don’t need it all figured out. Write what you have in mind and leave your number. We’ll call to understand it, then tell you how we’d build it and what it would cost."
                    : ar
                      ? "نظام لأكاديميتك، منصة لكورساتك، أو موقع معمول ليك مخصوص. سيب رقمك وهنكلمك نفهم منك ونوريك اللي يناسبك."
                      : "A system for your academy, a platform for your courses, or a website made just for you. Leave your number and we’ll call to understand what you need and show you what fits."}
          </p>
          {plan && choice && (
            <div className="my-5 rounded-2xl border border-blue-100 bg-white p-5">
              <div className="flex flex-wrap justify-between gap-2 font-bold">
                <h2>
                  {ar
                    ? "باقة حتى " + plan.quote.limit + " طالب"
                    : "Up to " + plan.quote.limit + " students"}
                </h2>
                <Link
                  className="text-primary underline underline-offset-4"
                  href={"/?" + plan.query + "#pricing"}
                >
                  {ar ? "عدّل الباقة" : "Edit plan"}
                </Link>
              </div>
              <dl className="mt-4 space-y-3 text-sm">
                <div className="flex justify-between gap-2">
                  <dt>{ar ? "عدد طلابك" : "Your students"}</dt>
                  <dd>{choice.students}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt>{ar ? "اشتراك الإدارة" : "Management plan"}</dt>
                  <dd>{money(plan.quote.base, locale)}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt>{ar ? "تذكيرات واتساب" : "WhatsApp reminders"}</dt>
                  <dd>
                    {choice.wa
                      ? money(plan.quote.addon, locale)
                      : ar
                        ? "غير مضافة"
                        : "Not selected"}
                  </dd>
                </div>
                <div className="flex flex-wrap justify-between gap-2 border-t pt-3 text-lg font-bold">
                  <dt>
                    {trial
                      ? ar
                        ? "السعر بعد التجربة"
                        : "Price after trial"
                      : ar
                        ? "الإجمالي"
                        : "Total"}
                  </dt>
                  <dd className="text-primary">
                    {plan.total} {plan.period}
                  </dd>
                </div>
              </dl>
            </div>
          )}
          <div className="mt-5 flex flex-wrap gap-x-5 gap-y-3 text-sm">
            <Link
              href={
                plan
                  ? "/contact?intent=" +
                    (subscribe ? "trial" : "subscribe") +
                    "&" +
                    plan.query
                  : trial
                    ? "/contact?product=management"
                    : start
                      ? "/contact?product=courses"
                      : courses
                        ? "/contact?intent=trial&product=courses"
                        : "/contact?intent=trial"
              }
              className="aq-text"
            >
              {plan
                ? subscribe
                  ? ar
                    ? "جرّب الباقة مجانًا"
                    : "Try this plan free"
                  : ar
                    ? "اطلب الاشتراك"
                    : "Request subscription"
                : trial || start
                  ? ar
                    ? "عايز حد يشرحلي الأول"
                    : "Show me how it works first"
                  : courses
                    ? ar
                      ? "جاهز تبدأ؟ افتح منصتك دلوقتي"
                      : "Ready to start? Open your platform now"
                    : ar
                      ? "عندك أكاديمية؟ جرّب النظام مجانًا"
                      : "Run an academy? Try it free"}
            </Link>
            {plan && (
              <Link href="/contact?product=management" className="aq-text">
                {ar ? "عايز حد يشرحلي الأول" : "Show me how it works first"}
              </Link>
            )}
            <a
              href={
                plan
                  ? WHATSAPP.url +
                    "?text=" +
                    encodeURIComponent(
                      (ar ? "عندي سؤال عن " : "I have a question about ") +
                        offer,
                    )
                  : custom
                    ? customWhatsapp(ar)
                    : WHATSAPP.url
              }
              className="aq-text"
              target="_blank"
              rel="noopener noreferrer"
            >
              {ar ? "كلّمنا على واتساب" : "Chat on WhatsApp"}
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
          </div>
          {plan && (
            <p>
              {market.label[locale]} · {market.currency}
            </p>
          )}
        </div>
        <DemoForm
          key={String(trial) + String(start) + offer + String(q.product)}
          t={t}
          locale={locale}
          subscribe={subscribe}
          trial={trial || start}
          courses={start}
          offer={offer}
          defaultProduct={
            custom
              ? "CUSTOM_BUILD"
              : courses
                ? "COURSE_PLATFORM"
                : trial || subscribe || q.product === "management"
                  ? "ACADEMY_MANAGEMENT"
                  : undefined
          }
        />
      </div>
    </section>
  );
}
