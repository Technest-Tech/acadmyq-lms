/** The questions with a ready answer, worked out here from what the panel already read. In the design's order. */
export const QUESTIONS = ["priorities", "dues", "best", "trials", "tickets", "reminders"] as const;
export type Question = (typeof QUESTIONS)[number];

/** Ways into a talk about the system itself: each is sent to Claude as if it had been typed. */
export const TALKS = ["improve", "errors", "data"] as const;
