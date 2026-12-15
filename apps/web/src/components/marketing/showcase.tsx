import { ArrowLeft, ArrowRight, Check, MessageCircle } from "lucide-react";
import Link from "next/link";
import type { Locale } from "@/i18n/config";
import { market, money } from "@/content/marketing/market";
import { WHATSAPP, type MarketingContent } from "@/content/marketing";
import { Faq } from "./faq";
import { Icon } from "./ui";
import { FeatureGallery } from "./feature-gallery";
import { AcademyPreview } from "./academy-preview";
import { PriceBook, MeetingLink, Film, Gallery } from "./sales-controls";

export function Showcase({
  locale,
  t,
  view,
}: {
  locale: Locale;
  t: MarketingContent;
  view: "home" | "management" | "courses";
}) {
  const ar = locale === "ar",
    courses = view === "courses",
    home = view === "home";
  const localDemo = process.env.NEXT_PUBLIC_SHOWCASE_INSTANCE === "1";
  const demo = localDemo
    ? home
      ? "#explore"
      : "#tour"
    : process.env.NEXT_PUBLIC_SHOWCASE_URL;
  const page = courses ? t.coursePlatform : t.academyManagement;
  const Arrow = ar ? ArrowLeft : ArrowRight;
  const display = (n: number) => money(n, locale);
  const heading = courses
    ? page.hero.title
    : home
      ? ar
        ? "أكاديميتك كلها"
        : "Your entire academy"
      : ar
        ? "من أول حصة"
        : "From the first lesson";
  const accent = courses
    ? page.hero.titleAccent
    : home
      ? ar
        ? "في مكان واحد"
        : "in one place"
      : ar
        ? "لحد آخر فاتورة"
        : "to the final invoice";
  const subtitle = courses
    ? page.hero.subtitle
    : home
      ? ar
        ? "نظّم جداول الحصص، وتابع حضور الطلاب واشتراكاتهم، واحسب رواتب المعلمين تلقائيًا من نفس الشاشة."
        : "Schedule lessons, track attendance and subscriptions, and calculate teacher pay from one dashboard."
      : ar
        ? "سجّل حضور الطالب مرة واحدة، وتابع أثر الحصة على رصيد باقته ومستحقات المعلّم."
        : "Mark attendance once and see how each lesson changes a student’s balance and a teacher’s pay.";
  const faq = courses
    ? page.faq.items
    : [
        {
          q: ar
            ? "هل أقدر أجرّب النظام قبل الاشتراك؟"
            : "Can I try it before subscribing?",
          a: ar
            ? "تقدر تطلب حساب تجريبي باسم أكاديميتك من صفحة التواصل أو تحجز شرح معانا."
            : "Request a private academy trial on our contact page or book a walkthrough.",
        },
        {
          q: ar
            ? "هل تذكيرات واتساب مشمولة في الاشتراك؟"
            : "Are WhatsApp reminders included?",
          a: ar
            ? "واتساب إضافة اختيارية. فعّلها في حاسبة السعر لمعرفة الإجمالي حسب عدد طلابك."
            : "WhatsApp is optional. Select it in the calculator to see the cost for your student count.",
        },
        ...page.faq.items,
      ];
  return (
    <>
      <section className={"aq-hero " + (home ? "" : "aq-inner")}>
        <div className="aq-intro aq-width">
          <h1>
            {heading} <span>{accent}</span>
          </h1>
          <p>{subtitle}</p>
          <div className="aq-actions">
            <a
              href={courses ? "#tour" : demo || "/contact?intent=trial"}
              className="aq-btn primary"
            >
              {courses
                ? ar
                  ? "استكشف الشاشات"
                  : "View screens"
                : demo
                  ? ar
                    ? "جرّب النظام بنفسك"
                    : "Explore the workspace"
                  : ar
                    ? "اطلب حساب تجريبي"
                    : "Request a trial"}
              <Arrow size={20} />
            </a>
            {courses ? (
              <a className="aq-btn light" href="#pricing">
                {t.nav.pricing}
              </a>
            ) : (
              <Film ar={ar} />
            )}
          </div>
          <a className="aq-from" href="#pricing">
            {courses ? (
              <>
                {display(market.courses.firstYearMinor)}{" "}
                {ar ? "للسنة الأولى" : "for year one"}
              </>
            ) : (
              <>
                {ar ? "الاشتراكات من " : "Plans from "}
                <b>{display(market.plans[0]!.monthly)}</b>
                {ar ? " شهريًا" : " per month"}
              </>
            )}
          </a>
        </div>
        {!courses ? (
          localDemo && <AcademyPreview ar={ar} tour={!home} />
        ) : (
          <div className="aq-width" id="tour">
            <Gallery shots={t.coursePlatform.tour.shots} ar={ar} />
          </div>
        )}
      </section>

      {!courses && <FeatureGallery ar={ar} />}
      {home ? (
        <section className="aq-width aq-pair aq-block">
          <div>
            <h2>{ar ? "كل حصة لها حساب" : "Every lesson adds up"}</h2>
            <p>
              {ar
                ? "لو بتدير أكاديمية قرآن أو لغات أو دروس أونلاين، تابع يومك من جدول واحد واعرف مين حضر، ومين عليه دفعة، وكل معلّم له كام."
                : "Follow your Quran, language or tutoring academy from one timetable. See who attended, who owes a payment and what each teacher earned."}
            </p>
            <Link href="/academy-management" className="aq-text">
              {ar ? "كل مميزات إدارة الأكاديميات" : "All management features"}{" "}
              <Arrow size={18} />
            </Link>
          </div>
          <div className="aq-flow">
            {(ar
              ? [
                  [
                    "قبل الحصة",
                    "جدول متكرر بتوقيت كل طالب، مع إمكانية إضافة تذكيرات واتساب.",
                  ],
                  [
                    "بعد الحصة",
                    "المعلّم يسجّل الحضور، ووليّ الأمر يتابع التقرير من رابط الأسرة.",
                  ],
                  [
                    "وقت الحساب",
                    "تظهر الحصص في الفواتير أو تُخصم من الباقة، ويتحدّث كشف المعلّم.",
                  ],
                ]
              : [
                  [
                    "Before class",
                    "Recurring lessons in the student’s time zone with optional WhatsApp reminders.",
                  ],
                  [
                    "After class",
                    "Teacher marks attendance and parents view the report on their family link.",
                  ],
                  [
                    "At payday",
                    "Lessons feed invoices or package balances and update teacher earnings.",
                  ],
                ]
            ).map(([title, body]) => (
              <div key={title}>
                <h3>{title}</h3>
                <p>{body}</p>
              </div>
            ))}
          </div>
        </section>
      ) : (
        <section
          id={courses ? "features" : "capabilities"}
          className="aq-width aq-block"
        >
          <h2>{page.capabilities.head.title}</h2>
          <div className="aq-modules">
            {page.capabilities.items.map((f) => (
              <div key={f.title}>
                <Icon name={f.icon} className="size-6" />
                <div>
                  <h3>{f.title}</h3>
                  <p>{f.body}</p>
                </div>
              </div>
            ))}
          </div>
          <details className="aq-workflow">
            <summary>{page.workflow.head.title}</summary>
            {page.workflow.steps.map((s) => (
              <p key={s.title}>
                <b>{s.title}</b> · {s.body}
              </p>
            ))}
          </details>
        </section>
      )}

      {courses && page.pricing.kind === "published" ? (
        <section className="aq-pricing" id="pricing">
          <div className="aq-width aq-pair">
            <div>
              <h2>{page.pricing.title}</h2>
              <p>{page.pricing.body}</p>
              <div className="aq-rates">
                <div>
                  {page.pricing.firstYearLabel}
                  <b>{display(market.courses.firstYearMinor)}</b>
                </div>
                <div>
                  {page.pricing.renewalLabel}
                  <b>{display(market.courses.renewalMinor)}</b>
                </div>
              </div>
              <p className="aq-fine">{page.pricing.ownership}</p>
              <MeetingLink ar={ar} courses />
            </div>
            <ul>
              {page.pricing.includes.map((row) => (
                <li key={row}>
                  <Check size={20} />
                  {row}
                </li>
              ))}
            </ul>
          </div>
        </section>
      ) : (
        <PriceBook ar={ar} />
      )}

      <section
        className="aq-width aq-pair aq-block aq-questions"
        id="questions"
      >
        <div>
          <h2>{ar ? "أسئلة شائعة" : "Common questions"}</h2>
          <a
            className="aq-text"
            href={WHATSAPP.url}
            rel="noopener noreferrer"
            target="_blank"
          >
            <MessageCircle size={20} />
            {ar ? "اسألنا على واتساب" : "Ask us on WhatsApp"}
          </a>
        </div>
        <Faq items={faq} />
      </section>
      <section className="aq-end">
        <h2>
          {ar
            ? "تحب نشوف معاك طريقة شغلك؟"
            : "Want a walkthrough for your academy?"}
        </h2>
        <p>
          {ar
            ? "اختر وقتًا يناسبك لشرح النظام والرد على أسئلتك."
            : "Choose a convenient time to explore your workflow together."}
        </p>
        <MeetingLink ar={ar} courses={courses} />
      </section>
    </>
  );
}
