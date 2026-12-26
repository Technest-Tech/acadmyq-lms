import { TasksScreen } from "./screen";

/**
 * متابعة المهام — the office's shared list of what it has to come back to.
 * Gated client-side by task.manage; every /api/tasks route enforces it and names the academy.
 */
export default function TasksRoute() {
  return <TasksScreen />;
}
