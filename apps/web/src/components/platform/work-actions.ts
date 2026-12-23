import { createContext, useContext } from "react";
import type { WorkItem } from "./work";

/** Doing a task and managing it, from the list or from the bell alike: the dialogs belong to the frame. */
export interface WorkActions {
  act: (item: WorkItem) => void;
  manage: (item: WorkItem) => void;
}

export const WorkActionsContext = createContext<WorkActions>({ act: () => {}, manage: () => {} });

export const useWorkActions = () => useContext(WorkActionsContext);
