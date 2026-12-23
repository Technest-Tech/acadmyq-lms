import { useLocale, useTranslations } from "next-intl";
import { moneyText } from "../format";
import type { Worth } from "./books";

/** "1,499 ج.م", and where there is more than one thing to pay, each with how often: "24,000 ج.م + 3,000 ج.م / سنة". */
export function useWorthText() {
  const tShort = useTranslations("finance.intervalShort");
  const locale = useLocale();
  return ({ once, cycles }: Worth): string => {
    const alone = once.length === 0 && cycles.length === 1;
    return (
      [
        ...(once.length > 0 ? [moneyText(once, locale)] : []),
        ...cycles.map((cycle) => `${moneyText(cycle.money, locale)}${alone ? "" : ` / ${tShort(cycle.interval)}`}`),
      ].join(" + ") || "—"
    );
  };
}
