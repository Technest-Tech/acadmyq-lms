import type { ReactNode } from "react";

/** One line of a list, or a run of lines, as the assistant wrote them. */
type Block = { kind: "text"; lines: string[] } | { kind: "list"; ordered: boolean; items: string[] };

const BULLET = /^\s*[-•–]\s+(.*)$/;
const NUMBER = /^\s*[\d٠-٩]{1,2}[.)-]\s+(.*)$/;

/** Split a plain-text answer into paragraphs and lists. A blank line ends whichever is open. */
export function blocksOf(text: string): Block[] {
  const blocks: Block[] = [];
  let open: Block | null = null;
  for (const line of text.split("\n")) {
    if (line.trim() === "") {
      open = null;
      continue;
    }
    const bullet = BULLET.exec(line);
    const item = bullet ?? NUMBER.exec(line);
    if (item !== null) {
      const ordered = bullet === null;
      if (open?.kind !== "list" || open.ordered !== ordered) {
        open = { kind: "list", ordered, items: [] };
        blocks.push(open);
      }
      open.items.push(item[1] ?? "");
    } else {
      if (open?.kind !== "text") {
        open = { kind: "text", lines: [] };
        blocks.push(open);
      }
      open.lines.push(line.trim());
    }
  }
  return blocks;
}

/**
 * Which way the whole text reads. `dir="auto"` asks the first letter only, so one row of an Arabic list
 * that opens on "Al-Furqan Academy" would jump to the other side of the page.
 */
export function directionOf(text: string): "rtl" | "ltr" {
  const arabic = text.match(/[\u0621-\u064A]/g)?.length ?? 0;
  const latin = text.match(/[A-Za-z]/g)?.length ?? 0;
  return arabic > 0 && arabic * 2 >= latin ? "rtl" : "ltr";
}

/** «أحمد علي: عليه 300 جنيه» — the name a row is about stands out, so a list can be scanned by it. */
function withLead(line: string): ReactNode {
  const lead = /^([^:：]{2,48})[:：]\s+(\S.*)$/.exec(line);
  if (lead === null) return line;
  return (
    <>
      <bdi className="font-semibold">{lead[1]}</bdi>: {lead[2]}
    </>
  );
}

/** «4:00 م» stays on one line. */
const whole = (text: string) => text.replace(/(\d{1,2}:\d{2}) (?=(?:[صم](?![\u0621-\u064A])|[AaPp][Mm]\b))/g, "$1\u00A0");

/** The assistant's answer: plain text on the wire, paragraphs and lists on the page. */
export function Answer({ text }: { text: string }) {
  return (
    <div dir={directionOf(text)} className="space-y-3 break-words text-[0.9375rem] leading-[1.85] tabular-nums" data-testid="assistant-answer">
      {blocksOf(whole(text)).map((block, i) =>
        block.kind === "text" ? (
          <p key={i}>
            {block.lines.map((line, j) => (
              <span key={j} className={/^[^:：]{2,40}[:：]$/.test(line) ? "block font-bold" : "block"}>
                {line}
              </span>
            ))}
          </p>
        ) : block.ordered ? (
          <ol key={i} className="marker:text-muted-foreground list-decimal space-y-1.5 ps-6">
            {block.items.map((item, j) => (
              <li key={j}>{withLead(item)}</li>
            ))}
          </ol>
        ) : (
          <ul key={i} className="marker:text-primary/60 list-disc space-y-1.5 ps-5">
            {block.items.map((item, j) => (
              <li key={j}>{withLead(item)}</li>
            ))}
          </ul>
        ),
      )}
    </div>
  );
}
