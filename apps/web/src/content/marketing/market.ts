/** Market is independent of interface language. Keep a complete price book per
 * launch country, in integer minor units. No exchange-rate conversions. */
export type Market = {
  country: string;
  currency: string;
  scale: number;
  zone: string;
  dial: string;
  label: Record<"ar" | "en", string>;
  plans: readonly { limit: number; monthly: number; whatsapp: number }[];
  extra: { students: number; price: number };
  annualMonths: number;
  courses: { firstYearMinor: number; renewalMinor: number };
  whatsappNumber: string;
  whatsappDisplay: string;
};
export const markets = {
  EG: {
    country: "EG",
    currency: "EGP",
    scale: 100,
    zone: "Africa/Cairo",
    dial: "+20",
    label: { ar: "مصر", en: "Egypt" },
    plans: [
      { limit: 50, monthly: 69900, whatsapp: 30000 },
      { limit: 100, monthly: 99900, whatsapp: 30000 },
      { limit: 200, monthly: 149900, whatsapp: 50000 },
      { limit: 400, monthly: 229900, whatsapp: 75000 },
    ],
    extra: { students: 100, price: 30000 },
    annualMonths: 10,
    courses: { firstYearMinor: 499900, renewalMinor: 199900 },
    whatsappNumber: "+201038578207",
    whatsappDisplay: "+20 10 3857 8207",
  },
} satisfies Record<string, Market>;
export const market: Market = markets.EG;
export function priceFor(
  students: number,
  yearly = false,
  withWhatsApp = false,
  m = market,
) {
  if (!Number.isSafeInteger(students) || students < 1)
    throw new RangeError("Invalid student count");
  const plan =
    m.plans.find((p) => p.limit >= students) ?? m.plans[m.plans.length - 1]!;
  const blocks = Math.max(
    0,
    Math.ceil((students - plan.limit) / m.extra.students),
  );
  const monthly = plan.monthly + blocks * m.extra.price;
  const addon = withWhatsApp ? plan.whatsapp : 0;
  const months = yearly ? m.annualMonths : 1;
  return {
    limit: plan.limit + blocks * m.extra.students,
    base: monthly * months,
    addon: addon * months,
    total: (monthly + addon) * months,
  };
}
export function money(minor: number, locale: string, m = market) {
  return new Intl.NumberFormat(locale + "-" + m.country, {
    style: "currency",
    currency: m.currency,
    numberingSystem: "latn",
    minimumFractionDigits: 0,
    maximumFractionDigits: Math.log10(m.scale),
  }).format(minor / m.scale);
}
/** An amount and its currency mark apart, for a page that sets the number large and the mark
 * small beside it. The mark is the locale's own ("ج.م" / "EGP"), never typed into a page. */
export function moneyParts(minor: number, locale: string, m = market) {
  const parts = new Intl.NumberFormat(locale + "-" + m.country, {
    style: "currency",
    currency: m.currency,
    numberingSystem: "latn",
    minimumFractionDigits: 0,
    maximumFractionDigits: Math.log10(m.scale),
  }).formatToParts(minor / m.scale);
  return {
    amount: parts
      .filter((p) => !["currency", "literal"].includes(p.type))
      .map((p) => p.value)
      .join(""),
    currency: (
      parts.find((p) => p.type === "currency")?.value ?? m.currency
    ).replace(/\.$/, ""),
  };
}
