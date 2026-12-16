"use client";
import Link from "next/link";
import { useId, useState, type ReactNode } from "react";
import { ArrowLeft, ArrowRight, Check, MessageCircle } from "lucide-react";
import { market, money, priceFor } from "@/content/marketing/market";
import { WHATSAPP } from "@/content/marketing/site";

const MAX = 1_000_000;
const tiers = [...market.plans].sort((a, b) => a.monthly - b.monthly);
const last = market.plans.at(-1)!;
const free = 12 - market.annualMonths;
const isCount = (n: number) => Number.isSafeInteger(n) && n >= 1 && n <= MAX;
const toLatin = (s: string) =>
  s
    .replace(/[٠-٩]/g, (c) => String(c.charCodeAt(0) - 0x660))
    .replace(/[۰-۹]/g, (c) => String(c.charCodeAt(0) - 0x6f0))
    .trim();

function Action(p: {
  href: string | null;
  cls: string;
  ext?: boolean;
  children: ReactNode;
}) {
  if (p.href === null)
    return (
      <span className={p.cls} role="link" aria-disabled="true">
        {p.children}
      </span>
    );
  return p.ext ? (
    <a
      className={p.cls}
      href={p.href}
      target="_blank"
      rel="noopener noreferrer"
    >
      {p.children}
    </a>
  ) : (
    <Link className={p.cls} href={p.href}>
      {p.children}
    </Link>
  );
}

export function PriceBook({
  ar,
  initial,
}: {
  ar: boolean;
  initial?: { students: number; annual: boolean; wa: boolean };
}) {
  const id = useId();
  const [raw, setRaw] = useState(() =>
    String(
      initial && isCount(initial.students)
        ? initial.students
        : (tiers[0]?.limit ?? 50),
    ),
  );
  const [annual, setAnnual] = useState(initial?.annual ?? false);
  const [wa, setWa] = useState(initial?.wa ?? false);

  const t = (a: string, e: string) => (ar ? a : e);
  const cur = (x: number) => money(x, ar ? "ar" : "en");
  const num = (x: number) =>
    new Intl.NumberFormat(ar ? "ar-EG-u-nu-latn" : "en-US").format(x);
  const per = annual ? t("في السنة", "/ year") : t("في الشهر", "/ month");
  const months = annual ? market.annualMonths : 1;
  const freeLabel = ar
    ? free === 1
      ? "شهر ببلاش"
      : free === 2
        ? "وفّر شهرين"
        : free + " شهور ببلاش"
    : free + (free === 1 ? " month free" : " months free");

  const n = Number(raw);
  const ok = /^\d{1,7}$/.test(raw) && isCount(n);
  const quote = ok ? priceFor(n, annual, wa) : null;
  const plan = ok ? (market.plans.find((p) => p.limit >= n) ?? last) : null;
  const blocks =
    quote && plan ? (quote.limit - plan.limit) / market.extra.students : 0;
  const save = ok
    ? priceFor(n, false, wa).total * 12 - priceFor(n, true, wa).total
    : 0;
  const query = ok
    ? `students=${n}&annual=${Number(annual)}&wa=${Number(wa)}`
    : null;
  const message = quote
    ? ar
      ? `أهلًا، عايز أعرف تفاصيل الاشتراك في نظام إدارة الأكاديمية لـ ${num(n)} طالب (باقة لحد ${num(quote.limit)} طالب)، اشتراك ${annual ? "سنوي" : "شهري"} ${wa ? "مع" : "من غير"} تذكيرات واتساب. الإجمالي حسب الحاسبة ${cur(quote.total)} ${per}.`
      : `Hi, I'd like details on the academy management subscription for ${num(n)} students (plan up to ${num(quote.limit)}), billed ${annual ? "annually" : "monthly"}, ${wa ? "with" : "without"} WhatsApp reminders. Calculator total: ${cur(quote.total)} ${per}.`
    : "";

  const rows: [string, string][] =
    quote && plan
      ? [
          [
            t(
              `باقة لحد ${num(plan.limit)} طالب`,
              `Plan up to ${num(plan.limit)} students`,
            ),
            cur(plan.monthly * months),
          ],
          ...(blocks > 0
            ? [
                [
                  t(
                    `${num(blocks)} × ${num(market.extra.students)} طالب إضافي`,
                    `${num(blocks)} × ${num(market.extra.students)} extra students`,
                  ),
                  cur(blocks * market.extra.price * months),
                ] as [string, string],
              ]
            : []),
          ...(wa
            ? [
                [
                  t("تذكيرات واتساب", "WhatsApp reminders"),
                  cur(quote.addon),
                ] as [string, string],
              ]
            : []),
        ]
      : [];

  const benefits = ar
    ? [
        "عدد مفتوح من المدرسين",
        "الجداول",
        "الحضور والغياب",
        "الفواتير",
        "المرتبات",
        "بوابة ولي الأمر",
        "دعم فني",
      ]
    : [
        "Unlimited teachers",
        "Scheduling",
        "Attendance",
        "Invoices",
        "Payroll",
        "Family portal",
        "Support",
      ];
  const Arrow = ar ? ArrowLeft : ArrowRight;

  return (
    <section id="pricing" className="pb">
      <div className="aq-width pb-wrap">
        <header className="pb-head">
          <h2>
            {t(
              "اختار باقتك حسب عدد الطلاب",
              "Pricing that follows your student count",
            )}
          </h2>
          <p className="pb-lead">
            {t(
              "كل الباقات تشمل عدد مفتوح من المعلّمين. اختار باقة أو اكتب عدد طلابك عشان نحسب التكلفة.",
              "All plans include unlimited teachers. Choose a plan or enter your student count to calculate the price.",
            )}
          </p>
        </header>

        <fieldset className="pb-bill">
          <legend className="pb-sr">
            {t("مدة الاشتراك", "Billing period")}
          </legend>
          {[false, true].map((y) => (
            <label key={String(y)}>
              <input
                className="pb-sr"
                type="radio"
                name={id + "bill"}
                checked={annual === y}
                onChange={() => setAnnual(y)}
              />
              {y ? t("سنوي", "Annual") : t("شهري", "Monthly")}
              {y && free > 0 && <em>{freeLabel}</em>}
            </label>
          ))}
        </fieldset>

        <fieldset className="pb-tiers">
          <legend className="pb-sr">{t("الباقة", "Plan")}</legend>
          {tiers.map((p) => (
            <label className="pb-tier" key={p.limit}>
              <input
                className="pb-sr"
                type="radio"
                name={id + "tier"}
                checked={plan?.limit === p.limit}
                onChange={() => setRaw(String(p.limit))}
              />
              <span className="pb-tier-name">
                <span className="pb-tick" aria-hidden="true">
                  <Check size={14} strokeWidth={3} />
                </span>
                {t(
                  `لحد ${num(p.limit)} طالب`,
                  `Up to ${num(p.limit)} students`,
                )}
              </span>
              <span className="pb-price">
                <b>{cur(p.monthly * months)}</b>
                <small>{per}</small>
              </span>
              <span className="pb-meta">
                {annual && free > 0 && (
                  <span className="pb-save">
                    {t("بتوفّر ", "Save ")}
                    {cur(p.monthly * free)} ·{" "}
                  </span>
                )}
                {t(
                  `واتساب اختياري +${cur(p.whatsapp * months)}`,
                  `Optional WhatsApp +${cur(p.whatsapp * months)}`,
                )}
              </span>
            </label>
          ))}
        </fieldset>

        <div className="pb-calc">
          <div className="pb-inputs">
            <h3>{t("احسب اشتراكك", "Calculate your subscription")}</h3>
            <label className="pb-field">
              {t("عدد الطلاب", "Number of students")}
              <input
                type="text"
                inputMode="numeric"
                autoComplete="off"
                value={raw}
                aria-invalid={!ok}
                aria-describedby={id + "hint"}
                onChange={(e) => setRaw(toLatin(e.target.value))}
              />
              <span id={id + "hint"} className={ok ? "pb-hint" : "pb-err"}>
                {ok
                  ? t(
                      "هنختار تلقائيًا أقل باقة تناسب عدد طلابك.",
                      "We’ll select the lowest tier that fits your students.",
                    )
                  : t(
                      "اكتب عدد طلاب من 1 لـ 1,000,000.",
                      "Enter 1 to 1,000,000 students.",
                    )}
              </span>
            </label>
            <label className="pb-switch">
              <input
                className="pb-sr"
                type="checkbox"
                role="switch"
                checked={wa}
                onChange={(e) => setWa(e.target.checked)}
              />
              <span className="pb-track" aria-hidden="true" />
              {t(
                "ضيف تذكيرات واتساب (اختياري)",
                "Add WhatsApp reminders (optional)",
              )}
              {ok && (
                <small>
                  +{cur(priceFor(n, annual, true).addon)} {per}
                </small>
              )}
            </label>
            {rows.length > 0 && (
              <dl className="pb-rows">
                {rows.map(([k, v]) => (
                  <div key={k}>
                    <dt>{k}</dt>
                    <dd>{v}</dd>
                  </div>
                ))}
              </dl>
            )}
          </div>

          <div className="pb-sum">
            <div className="pb-total" aria-live="polite">
              {quote ? (
                <>
                  <small>
                    {t(
                      `الإجمالي لحد ${num(quote.limit)} طالب`,
                      `Total for up to ${num(quote.limit)} students`,
                    )}
                  </small>
                  <strong>{cur(quote.total)}</strong>
                  <span>{per}</span>
                  {annual && save > 0 && (
                    <p className="pb-chip">
                      <Check size={14} strokeWidth={3} aria-hidden="true" />
                      {t(
                        `بتوفّر ${cur(save)} عن الدفع الشهري`,
                        `You save ${cur(save)} vs monthly`,
                      )}
                    </p>
                  )}
                  {!annual && save > 0 && (
                    <p className="pb-note">
                      {t(
                        `في الاشتراك السنوي بتوفّر ${cur(save)}.`,
                        `Annual billing saves ${cur(save)}.`,
                      )}
                    </p>
                  )}
                </>
              ) : (
                <p className="pb-note">
                  {t(
                    "صحّح عدد الطلاب عشان يظهر السعر.",
                    "Fix the student count to see the price.",
                  )}
                </p>
              )}
            </div>
            <Action
              cls="pb-btn pb-primary"
              href={query && "/contact?intent=subscribe&" + query}
            >
              {t("اطلب الاشتراك", "Request subscription")}
              <Arrow size={18} aria-hidden="true" />
            </Action>
            <Action
              cls="pb-btn pb-secondary"
              href={query && "/contact?intent=trial&" + query}
            >
              {t("جرّب مجانًا لمدة ٥ أيام", "Try free for 5 days")}
            </Action>
            <Action
              cls="pb-wa"
              ext
              href={
                quote
                  ? WHATSAPP.url + "?text=" + encodeURIComponent(message)
                  : null
              }
            >
              <MessageCircle size={18} aria-hidden="true" />
              {t(
                "اسأل عن الباقة على واتساب",
                "Ask about this quote on WhatsApp",
              )}
            </Action>
          </div>
        </div>

        <div className="pb-foot">
          <div>
            <h3>{t("كل الباقات فيها", "Every plan includes")}</h3>
            <ul className="pb-list pb-benefits">
              {benefits.map((b) => (
                <li key={b}>
                  <Check size={16} strokeWidth={2.5} aria-hidden="true" />
                  {b}
                </li>
              ))}
            </ul>
          </div>
          <div>
            <h3>{t("تفاصيل التسعير", "Pricing details")}</h3>
            <ul className="pb-list pb-fees">
              <li>
                {t(
                  `بعد ${num(last.limit)} طالب بيتضاف ${cur(market.extra.price)} في الشهر لكل ${num(market.extra.students)} طالب أو جزء منهم.`,
                  `Above ${num(last.limit)} students, add ${cur(market.extra.price)} a month per started block of ${num(market.extra.students)}.`,
                )}
              </li>
              <li>
                {t(
                  "تذكيرات واتساب اختيارية وسعرها حسب الباقة، والأسعار الأساسية من غيرها.",
                  "WhatsApp reminders are optional and priced per plan; base rates exclude them.",
                )}
              </li>
              <li>
                {t(
                  `الاشتراك السنوي بسعر ${num(market.annualMonths)} شهور بدل 12.`,
                  `Annual billing costs ${num(market.annualMonths)} months instead of 12.`,
                )}
              </li>
            </ul>
          </div>
        </div>
      </div>
    </section>
  );
}
