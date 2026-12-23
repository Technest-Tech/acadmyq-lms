import { useCallback, useEffect, useRef, useState } from "react";
import { listSalesLeads, type SalesLead } from "@/lib/sales-api";
import { everyPage, usePlatformData } from "../platform-data";

export interface Leads {
  /** Null until first read. */
  leads: SalesLead[] | null;
  failed: boolean;
  read: () => void;
  /** A lead as the server now has it: put in its place, or on top when it is new. */
  keep: (lead: SalesLead) => void;
  drop: (id: string) => void;
}

/** Every lead, read with the panel's own round. The panel itself holds only those owed a message today. */
export function useLeads(): Leads {
  const { now } = usePlatformData();
  const [leads, setLeads] = useState<SalesLead[] | null>(null);
  const [failed, setFailed] = useState(false);
  const round = useRef(0);

  const load = useCallback(async () => {
    const mine = ++round.current;
    try {
      const rows = await everyPage((page) => listSalesLeads({ page, pageSize: 100 }));
      if (mine !== round.current) return;
      setLeads(rows);
      setFailed(false);
    } catch {
      if (mine === round.current) setFailed(true);
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load, now]);

  const read = useCallback(() => void load(), [load]);
  const keep = useCallback((lead: SalesLead) => {
    setLeads((all) => (all === null ? all : all.some((row) => row.id === lead.id) ? all.map((row) => (row.id === lead.id ? lead : row)) : [lead, ...all]));
  }, []);
  const drop = useCallback((id: string) => setLeads((all) => all?.filter((row) => row.id !== id) ?? null), []);

  return { leads, failed: failed && leads === null, read, keep, drop };
}
