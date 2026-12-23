import type { ClientDirectoryEntry } from "../types";

/** What the assistant can answer. The first six are offered on the page, in the design's order. */
export const QUESTIONS = ["priorities", "dues", "best", "trials", "tickets", "reminders", "month"] as const;
export type Question = (typeof QUESTIONS)[number];
export const OFFERED = QUESTIONS.slice(0, 6);

/** Letters people write either way are read as one: «أولويات» and «اولويات», «متأخرة» and «متاخره». */
const plain = (text: string) =>
  text
    .toLowerCase()
    .replace(/[\u064B-\u0652\u0640]/g, "")
    .replace(/[أإآ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه");

/** Words that give a question away, asked in this order: «رسالة تذكير بالمستحقات» is about messages first. */
const WORDS: readonly [Question, RegExp][] = [
  ["reminders", /رسائ|رساله|تذكير|مسود|remind|message|draft/],
  ["best", /ربح|عائد|عايد|اكتر خدم|افضل خدم|best|profit|margin/],
  ["trials", /تجرب|تجارب|trial/],
  ["tickets", /دعم|تذاكر|تذكره|طلبات|شكاو|ticket|support/],
  ["dues", /مستحق|متاخر|مديون|عليه|علينا|لينا|فلوس|owe|due|late/],
  ["month", /تحصيل|حصلنا|دخل|ايراد|كسب|دفع|مصروف|مصاريف|فائض|رواتب|collect|income|revenue|earn|paid|cost|expense|surplus/],
  ["priorities", /مهام|اليوم|النهارده|اولو|شغل|عاجل|task|today|priorit|urgent/],
];

export function questionOf(text: string): Question | null {
  const asked = plain(text);
  return WORDS.find(([, words]) => words.test(asked))?.[0] ?? null;
}

/** A client named in the question, the longest name first: «أكاديمية النور الجديدة» is not «أكاديمية النور». */
export function clientOf(text: string, clients: readonly ClientDirectoryEntry[]): ClientDirectoryEntry | null {
  const asked = plain(text);
  return (
    [...clients]
      .sort((a, b) => b.name.length - a.name.length)
      .find((client) => {
        const name = plain(client.name).trim();
        return name.length >= 3 && asked.includes(name);
      }) ?? null
  );
}
