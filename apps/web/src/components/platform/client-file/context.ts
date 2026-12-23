import { createContext, useContext } from "react";
import type { AccountPayload, ClientDetail, LmsAcademyDetail } from "@/lib/api";
import type { ClientStatus, HealthKey } from "../clients";
import type { Subscriber } from "../subscription-actions";
import type { ServiceScope } from "../scope";
import type { SupportRequestRow } from "../types";
import type { MoneyLine } from "../work";

/**
 * One client's file, read once for all its tabs. `undefined` on a part is "it could not be read", which is
 * never shown as "there is none": a client with no agreement and a client whose account failed to load are
 * two different things to act on.
 */
export interface ClientFile {
  id: string;
  data: ClientDetail;
  /** Null = no agreement yet. */
  account: AccountPayload | null | undefined;
  tickets: readonly SupportRequestRow[] | undefined;
  /** Null = the client does not hold the course platform. */
  courses: LmsAcademyDetail | null | undefined;

  home: ServiceScope | null;
  status: ClientStatus;
  trouble: HealthKey | null;
  /** The end of the trial or of the paid period, as the lists date it. */
  end: string | null;
  /** What is past its date. */
  owed: MoneyLine[];
  subscriber: Subscriber;

  /** Reads the file again, and the panel's lists with it. */
  reload: () => void;
}

export const ClientFileContext = createContext<ClientFile | null>(null);

export function useClientFile(): ClientFile {
  const file = useContext(ClientFileContext);
  if (file === null) throw new Error("useClientFile must be used within a client's file");
  return file;
}
