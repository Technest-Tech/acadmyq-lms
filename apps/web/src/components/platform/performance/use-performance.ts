import { useMemo } from "react";
import { useLedger } from "../accounts/use-ledger";
import { deskToday, usePlatformData } from "../platform-data";
import { isForeign, type Books } from "./performance";
import { useRates } from "./use-rates";

/** What the month's sums are made from, once all of it is read: every payment, the desk's costs, and today's rates. */
export function usePerformance(on = true) {
  const { sources, now } = usePlatformData();
  const { clients, company, dues } = sources;
  const { ledger, failed } = useLedger(on);
  const { fx, ready } = useRates(isForeign(ledger ?? []));
  const books = useMemo<Books | null>(
    () => (ledger === null || company === null || !ready ? null : { payments: ledger, clients, desk: company, fx }),
    [ledger, company, clients, fx, ready],
  );
  const today = company?.today ?? dues?.today ?? deskToday(now);
  return { books, ledger, fx, ready, today, month: today.slice(0, 7), failed: failed && books === null };
}
