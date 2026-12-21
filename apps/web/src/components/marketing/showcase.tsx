import "./pricing.css";
import "./home-visual.css";
import { HeroReel } from "./hero-reel";
import { Compass } from "lucide-react";
import { ArrowLeft, ArrowRight, Check, MessageCircle } from "lucide-react";

import type { Locale } from "@/i18n/config";
import { market, money } from "@/content/marketing/market";
import { WHATSAPP, type MarketingContent } from "@/content/marketing";
import { CustomBuild } from "./custom-build";
import { Faq } from "./faq";
import { Icon } from "./ui";
import { FeatureGallery } from "./feature-gallery";
import { AcademyPreview } from "./academy-preview";
import { PriceBook } from "./pricing";
import { selectionFrom, type PriceQuery } from "@/content/marketing/selection";
import { MeetingLink, Film, Gallery } from "./sales-controls";

export function Showcase({
  locale,
  t,
  view,
  query = {},
}: {
  locale: Locale;
  t: MarketingContent;
  query?: PriceQuery;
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
  // The trial form, told which product the visitor came for: the server opens a course platform.
  const startCourses = "/contact?intent=trial&product=courses";
  const Arrow = ar ? ArrowLeft : ArrowRight;
  const display = (n: number) => money(n, locale);
  const heading = courses
    ? page.hero.title
    : home
      ? ar
        ? "أكاديميتك كلها"
        : "Your academy,"
      : ar
        ? "من أول حصة"
        : "From the first lesson";
  const accent = courses
    ? page.hero.titleAccent
    : home
      ? ar
        ? "في مكان واحد"
        : "all in one place"
      : ar
        ? "لحد آخر فاتورة"
        : "to the final invoice";
  const subtitle = courses
    ? page.hero.subtitle
    : home
      ? ar
        ? "من جدول الحصص لحد تحصيل الاشتراكات، تابع يوم أكاديميتك من شاشة واحدة."
        : "From scheduling lessons to collecting fees, see your academy’s day in one place."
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
            ? "أيوه، تقدر تجرّبه مجانًا ٥ أيام باسم أكاديميتك. ولو تحب حد يشرحهولك الأول، كلّمنا."
            : "Yes. You can try it free for five days under your academy’s name, or ask us to walk you through it first.",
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
        {
          q: ar
            ? "ممكن تعملولي موقع أو منصة مخصوصة ليا؟"
            : "Can you build a website or platform just for me?",
          a: ar
            ? "أيوه، حتى لو معندكش أكاديمية. احكيلنا محتاج إيه ونقولك نقدر نعمله إزاي وهيتكلف كام."
            : "Yes, even if you don’t run an academy. Tell us what you need and we’ll tell you how we’d build it and what it would cost.",
        },
      ];
  return (
    <>
      <section className={"aq-hero " + (home ? "aq-home" : "aq-inner")}>
        {home && (
          <div className="aq-tide" aria-hidden="true">
            <svg viewBox="0 0 1440 800" preserveAspectRatio="none">
              <defs>
                <linearGradient id="aq-stream">
                  <stop stopColor="#77faff" />
                  <stop offset=".46" stopColor="#384cfb" />
                  <stop offset="1" stopColor="#95dcff" />
                </linearGradient>
              </defs>
              {Array.from({ length: 47 }, (_, i) => (
                <path
                  key={i}
                  d={`M-35 ${128 + i * 7} C 270 ${495 - i * 2}, 990 ${430 + i * 11},1480 ${80 + i * 7}`}
                  stroke="url(#aq-stream)"
                  opacity={0.64 - i * 0.011}
                  fill="none"
                  strokeWidth={i % 11 === 0 ? 1.6 : 0.75}
                />
              ))}
            </svg>
          </div>
        )}
        <div className="aq-intro aq-width">
          <h1>
            {heading} <span>{accent}</span>
          </h1>
          <p>{subtitle}</p>
          <div className="aq-actions">
            <a
              href={
                courses
                  ? startCourses
                  : home
                    ? "/contact?intent=trial"
                    : demo || "/contact?intent=trial"
              }
              className="aq-btn primary"
            >
              {courses
                ? ar
                  ? "ابدأ منصتك دلوقتي"
                  : "Start your platform"
                : home
                  ? ar
                    ? "جرّب مجانًا ٥ أيام"
                    : "Try free for 5 days"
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
              <a className="aq-btn light" href="#tour">
                {ar ? "استكشف الشاشات" : "View screens"}
              </a>
            ) : home ? (
              <a
                className="aq-btn light"
                href={demo ? "#explore" : "#features"}
              >
                <Compass size={20} />
                {ar
                  ? demo
                    ? "استكشف النظام"
                    : "شاهد المميزات"
                  : demo
                    ? "Explore the system"
                    : "View features"}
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
        {home ? (
          <HeroReel ar={ar} />
        ) : !courses ? (
          localDemo && <AcademyPreview ar={ar} tour={!home} />
        ) : (
          <div className="aq-width" id="tour">
            <Gallery shots={t.coursePlatform.tour.shots} ar={ar} />
          </div>
        )}
      </section>

      {!courses && <FeatureGallery ar={ar} />}
      {home ? (
        <div className="aq-discover">
          {localDemo ? (
            <AcademyPreview ar={ar} />
          ) : demo ? (
            <section className="aq-width" id="explore">
              <h2>{ar ? "استكشف النظام بنفسك" : "Explore the system"}</h2>
              <a href={demo} className="aq-btn primary">
                {ar ? "افتح مساحة الاستكشاف" : "Open the demo"}{" "}
                <Arrow size={18} />
              </a>
            </section>
          ) : null}
          <a href="/academy-management" className="aq-text">
            {ar ? "كل مميزات إدارة الأكاديميات" : "All management features"}{" "}
            <Arrow size={17} />
          </a>
        </div>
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
        <PriceBook
          key={JSON.stringify(selectionFrom(query))}
          ar={ar}
          initial={selectionFrom(query)}
        />
      )}

      {(home || courses) && <CustomBuild ar={ar} />}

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
            ? home
              ? "جاهز تجرّب على أكاديميتك؟"
              : "تحب نشوف معاك طريقة شغلك؟"
            : home
              ? "Ready to try it for your academy?"
              : "Want a walkthrough for your academy?"}
        </h2>
        <p>
          {ar
            ? home
              ? "ابدأ تجربة مجانية باسم أكاديميتك، أو احجز مكالمة أو ميتنج نشرحلك فيه النظام."
              : "اختار ميعاد يناسبك نوريك فيه النظام ونرد على أسئلتك."
            : home
              ? "Start a private trial, or book a call or meeting and we’ll walk you through it."
              : "Choose a convenient time to explore your workflow together."}
        </p>
        {home ? (
          <div className="aq-actions">
            <a className="aq-btn primary" href="/contact?intent=trial">
              {ar ? "جرّب مجانًا ٥ أيام" : "Try free for 5 days"}
              <Arrow size={18} />
            </a>
            <a className="aq-btn light" href="/contact">
              {ar ? "احجز مكالمة أو ميتنج" : "Book a call or meeting"}
            </a>
          </div>
        ) : courses ? (
          <div className="aq-actions">
            <a className="aq-btn primary" href={startCourses}>
              {ar ? "ابدأ منصتك دلوقتي" : "Start your platform"}
              <Arrow size={18} />
            </a>
            <a className="aq-btn light" href="/contact?product=courses">
              {ar ? "احجز مكالمة أو ميتنج" : "Book a call or meeting"}
            </a>
          </div>
        ) : (
          <MeetingLink ar={ar} courses={courses} />
        )}
      </section>
    </>
  );
}
