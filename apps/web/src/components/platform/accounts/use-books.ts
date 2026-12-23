import { useCallback, useEffect, useRef, useState } from "react";
import { listFinanceClients, listFinanceDeals, type FinanceClientRow, type FinanceDealRow } from "@/lib/api";
import { everyPage, usePlatformData } from "../platform-data";

/** The book itself: every account, and every line anyone agreed to. */
export interface Books {
  accounts: FinanceClientRow[];
  deals: FinanceDealRow[];
}

/** Read with the panel's own round, so the tables and the numbers over them are of the same moment. Null until first read. */
export function useBooks(): { books: Books | null; failed: boolean; reload: () => void } {
  const { now, refresh } = usePlatformData();
  const [books, setBooks] = useState<Books | null>(null);
  const [failed, setFailed] = useState(false);
  const round = useRef(0);

  const read = useCallback(async () => {
    const mine = ++round.current;
    try {
      const [accounts, deals] = await Promise.all([
        everyPage((page) => listFinanceClients({ page, pageSize: 100 })),
        everyPage((page) => listFinanceDeals({ page, pageSize: 100 })),
      ]);
      if (mine !== round.current) return;
      setBooks({ accounts, deals });
      setFailed(false);
    } catch {
      if (mine === round.current) setFailed(true);
    }
  }, []);

  useEffect(() => {
    void read();
  }, [read, now]);

  const reload = useCallback(() => {
    refresh();
    void read();
  }, [refresh, read]);

  return { books, failed, reload };
}
