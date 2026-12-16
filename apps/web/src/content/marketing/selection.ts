import { money, priceFor } from "./market";

export type PriceQuery = Record<string, string | string[] | undefined>;
export function selectionFrom(q: PriceQuery) {
  if (
    typeof q.students !== "string" ||
    !/^[1-9]\d{0,6}$/.test(q.students) ||
    Number(q.students) > 1000000
  )
    return undefined;
  if ([q.wa, q.annual].some((v) => v !== undefined && v !== "0" && v !== "1"))
    return undefined;
  return {
    students: Number(q.students),
    annual: q.annual === "1",
    wa: q.wa === "1",
  };
}

// URLs carry choices only. Recalculate the quote from the current price book.
export function describeSelection(
  choice: NonNullable<ReturnType<typeof selectionFrom>>,
  locale: "ar" | "en",
) {
  const { students, annual, wa } = choice;
  const quote = priceFor(students, annual, wa);
  const ar = locale === "ar";
  const period = annual
    ? ar
      ? "سنويًا"
      : "per year"
    : ar
      ? "شهريًا"
      : "per month";
  const total = money(quote.total, locale);
  const query = new URLSearchParams({
    students: String(students),
    annual: String(+annual),
    wa: String(+wa),
  }).toString();
  const offer = [
    ar
      ? "باقة حتى " + quote.limit + " طالب"
      : "Up to " + quote.limit + " students",
    students + (ar ? " طالب" : " students"),
    wa
      ? ar
        ? "مع واتساب"
        : "WhatsApp included"
      : ar
        ? "بدون واتساب"
        : "No WhatsApp",
    total + " " + period,
  ].join(" · ");
  return { quote, period, total, query, offer };
}
