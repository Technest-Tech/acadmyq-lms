/**
 * The two tones of a headline. A trainer types one line; the design sets it in two colours, the
 * first part in ink and the rest in their brand colour. Nothing is added or dropped: the two parts
 * put back together are the words they typed.
 *
 * Where it breaks, in order:
 *  - at their own punctuation, when it falls near the middle ("Learn to shoot, then to edit");
 *  - otherwise half way through the words, the first part taking the odd one, so a name or an
 *    object is what lands in colour ("Learn with / Ahmed Hassan").
 *
 * One word stays whole, in ink.
 */
export function splitHeadline(title: string): { lead: string; accent: string } {
  const words = title.trim().split(/\s+/).filter(Boolean);
  if (words.length < 2) return { lead: words.join(""), accent: "" };

  const middle = Math.ceil(words.length / 2);
  let cut = middle;
  let best = Infinity;
  for (let i = 1; i < words.length; i++) {
    const distance = Math.abs(i - words.length / 2);
    if (/[،,؛;:.!؟?|—–-]$/.test(words[i - 1]!) && distance <= words.length / 4 && distance < best) {
      best = distance;
      cut = i;
    }
  }
  return { lead: words.slice(0, cut).join(" "), accent: words.slice(cut).join(" ") };
}

/** The headline's size step: a long title gets smaller type rather than half a screen of it. */
export function headlineSize(title: string): "short" | "medium" | "long" {
  const length = title.trim().length;
  return length <= 32 ? "short" : length <= 64 ? "medium" : "long";
}
