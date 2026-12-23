import { useMemo } from "react";
import { useAuth } from "@/components/auth-provider";
import { usePlatformData } from "./platform-data";
import type { CompanyMember } from "./types";

export interface Team {
  /** Off = the owner works alone: nothing is handed over and nobody is named beside a task. */
  on: boolean;
  crew: CompanyMember[];
  /** Whose something is, by what is stored: nobody named, or somebody who left, is the owner's. */
  nameOf: (memberId: string | null) => string;
  /** The people a thing can be given to, the owner first, for a select. */
  options: { value: string; label: string }[];
}

/** Who works here, for giving out tasks, tickets and leads. The owner is whoever is signed in. */
export function useTeam(): Team {
  const { session } = useAuth();
  const { sources } = usePlatformData();
  const owner = session?.user.fullName ?? "";
  const company = sources.company;

  return useMemo(() => {
    const crew = (company?.members ?? []).filter((member) => member.active);
    const on = company?.team_mode === true;
    return {
      on,
      crew,
      nameOf: (id) => (on ? (crew.find((member) => member.id === id)?.name ?? owner) : owner),
      options: [{ value: "", label: owner }, ...crew.map((member) => ({ value: member.id, label: member.name }))],
    };
  }, [company, owner]);
}
