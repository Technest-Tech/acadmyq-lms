import { useCallback, useEffect, useRef, useState } from "react";
import { listFinancePayments } from "@/lib/api";
import { everyPage, usePlatformData } from "../platform-data";
import type { FinanceLedgerRow } from "../types";

/** The whole ledger, however long: a sum is of everything the filters keep, not of a page. */
const LEDGER_PAGES = 200;

/** Every payment ever received, read with the panel's own round. Null until first read. */
export function useLedger(on = true): { ledger: FinanceLedgerRow[] | null; failed: boolean; read: () => void } {
  const { now } = usePlatformData();
  const [ledger, setLedger] = useState<FinanceLedgerRow[] | null>(null);
  const [failed, setFailed] = useState(false);
  const round = useRef(0);

  const load = useCallback(async () => {
    const mine = ++round.current;
    try {
      const rows = await everyPage((page) => listFinancePayments({ page, pageSize: 100 }), LEDGER_PAGES);
      if (mine !== round.current) return;
      setLedger(rows);
      setFailed(false);
    } catch {
      if (mine === round.current) setFailed(true);
    }
  }, []);
  useEffect(() => {
    if (on) void load();
  }, [load, now, on]);

  return { ledger, failed, read: useCallback(() => void load(), [load]) };
}
