import { useEffect, useState } from "react";
import { getCompanyRates } from "@/lib/company-api";
import type { FxTable } from "@/lib/dashboard-money";

/** Today's rates into pounds, asked for once and only when some money needs one. `ready` = asked and answered, or not needed. */
export function useRates(needed: boolean): { fx: FxTable | null; ready: boolean } {
  const [fx, setFx] = useState<FxTable | null>(null);
  const [answered, setAnswered] = useState(false);
  useEffect(() => {
    if (!needed || answered) return;
    let alive = true;
    getCompanyRates()
      .catch(() => null)
      .then((table) => {
        if (!alive) return;
        setFx(table);
        setAnswered(true);
      });
    return () => {
      alive = false;
    };
  }, [needed, answered]);
  return { fx, ready: !needed || answered };
}
