import { AssistantScreen } from "./screen";

/**
 * المساعد الذكي — ask about the academy's own data in plain words; read-only.
 * Gated client-side by assistant.use and the opt-in `ai.assistant`; every /api/assistant route
 * enforces both and answers only from what the asker's role may read.
 */
export default function AssistantRoute() {
  return <AssistantScreen />;
}
