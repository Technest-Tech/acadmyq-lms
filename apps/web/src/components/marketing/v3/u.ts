import type { CSSProperties } from "react";

/**
 * The approved design (acadmyq.com, third version) was written with a short notation for inline
 * styles: `u="flex jb ac g16 py16"`. This is that notation, word for word, so a block can be
 * carried over from the design with its sizes and colours intact instead of being re-drawn by eye.
 *
 * The responsive rules in `v3.css` override these inline values with `!important`, exactly as the
 * design's own stylesheet does.
 */

export const C = {
  ink: "#101218",
  blue: "#1958ED",
  deep: "#1040B5",
  b2: "#9DB8FB",
  b1: "#E4ECFF",
  y: "#FFC83D",
  line: "#E5E6EA",
  plate: "#F5F5F7",
  mut: "#595E6A",
  white: "#fff",
  tom: "#D63519",
  but: "#FFE9AE",
  sky: "#D3E5FF",
  plum: "#1B1524",
  gr: "#0E3B32",
  gr2: "#0A2B25",
  sand: "#F1E9D7",
  gold: "#C9A254",
  gr1: "#DCE9E1",
  org: "#FF6A1A",
  blk: "#130F0C",
  bone: "#F5F1EB",
  ok: "#0B6B4F",
  okb: "#DDF3EA",
  warn: "#8A5200",
  warnb: "#FFF0CC",
  red: "#A6271A",
  redb: "#FDE5E1",
} as const;

/** The heading face. Thmanyah Sans when its files are present, IBM Plex Sans Arabic until then. */
export const FD = "var(--v3-head)";
/** Faces of the three site templates, which are not the site's own. */
export const RUB = "var(--font-rubik), Tahoma, sans-serif";
export const KUFI = "var(--font-amiri), 'Times New Roman', serif";
export const ALEX = "var(--font-alexandria), Tahoma, sans-serif";

/** Grey text on the dark ground. */
export const GR = "#A7ADBB";

const colour = (name: string) => (C as Record<string, string>)[name] ?? name;

const WITH_VALUE: Record<string, (v: string) => CSSProperties> = {
  c: (v) => ({ color: colour(v) }),
  bg: (v) => ({ background: colour(v) }),
  bc: (v) => ({ borderColor: colour(v) }),
  bt: (v) => ({ borderTop: "1px solid " + colour(v) }),
  bb: (v) => ({ borderBottom: "1px solid " + colour(v) }),
  bd: (v) => ({ border: "1px solid " + colour(v) }),
  w: (v) => ({ width: v }),
  h: (v) => ({ height: v }),
  mw: (v) => ({ maxWidth: v }),
  ff: (v) => ({ fontFamily: v }),
  ta: (v) => ({ textAlign: v as CSSProperties["textAlign"] }),
  as: (v) => ({ alignSelf: v }),
};

const WITH_NUMBER: Record<string, (n: string) => CSSProperties> = {
  g: (n) => ({ gap: n + "px" }),
  p: (n) => ({ padding: n + "px" }),
  px: (n) => ({ paddingInline: n + "px" }),
  py: (n) => ({ paddingBlock: n + "px" }),
  pt: (n) => ({ paddingTop: n + "px" }),
  pb: (n) => ({ paddingBottom: n + "px" }),
  mt: (n) => ({ marginTop: n + "px" }),
  mb: (n) => ({ marginBottom: n + "px" }),
  fs: (n) => ({ fontSize: n + "px" }),
  fw: (n) => ({ fontWeight: Number(n) * 100 }),
  lh: (n) => ({ lineHeight: n }),
  r: (n) => ({ borderRadius: n + "px" }),
  w: (n) => ({ width: n + "px" }),
  h: (n) => ({ height: n + "px" }),
  f: (n) => ({ flex: n + " 1 0", minWidth: 0 }),
  mh: (n) => ({ minHeight: n + "px" }),
  sq: (n) => ({ width: n + "px", height: n + "px", flex: "none" }),
  op: (n) => ({ opacity: Number(n) }),
  cols: (n) => ({
    display: "grid",
    gridTemplateColumns: `repeat(${n}, minmax(0, 1fr))`,
  }),
  top: (n) => ({ top: n + "px" }),
  is: (n) => ({ insetInlineStart: n + "px" }),
  ie: (n) => ({ insetInlineEnd: n + "px" }),
  bot: (n) => ({ bottom: n + "px" }),
  z: (n) => ({ zIndex: Number(n) }),
};

const WORD: Record<string, CSSProperties> = {
  flex: { display: "flex" },
  col: { display: "flex", flexDirection: "column" },
  grid: { display: "grid" },
  wrap: { flexWrap: "wrap" },
  ac: { alignItems: "center" },
  as: { alignItems: "flex-start" },
  ae: { alignItems: "flex-end" },
  ab: { alignItems: "baseline" },
  jc: { justifyContent: "center" },
  jb: { justifyContent: "space-between" },
  pc: { placeItems: "center" },
  m: { margin: 0 },
  bb: { boxSizing: "border-box" },
  rel: { position: "relative" },
  abs: { position: "absolute" },
  fill: { position: "absolute", inset: 0 },
  hid: { overflow: "hidden" },
  nw: { whiteSpace: "nowrap" },
  tc: { textAlign: "center" },
  nd: { textDecoration: "none" },
  cover: { objectFit: "cover" },
  full: { width: "100%" },
  hfull: { height: "100%" },
  block: { display: "block" },
  pill: { borderRadius: "999px" },
  num: { fontVariantNumeric: "tabular-nums" },
  fh: { fontFamily: FD },
  none: { flex: "none" },
  iblock: { display: "inline-block" },
  b0: { border: 0 },
  ptr: { cursor: "pointer" },
  bal: { textWrap: "balance" },
};

const cache = new Map<string, CSSProperties>();

function parse(text: string): CSSProperties {
  const out: CSSProperties = {};
  for (const word of text.split(/\s+/)) {
    if (!word) continue;
    const at = word.indexOf(":");
    if (at > 0) {
      const rule = WITH_VALUE[word.slice(0, at)];
      if (!rule) throw new Error(`u(): unknown word "${word}"`);
      Object.assign(out, rule(word.slice(at + 1)));
      continue;
    }
    const numbered = /^([a-z]+)(-?[\d.]+)$/.exec(word);
    if (numbered && word !== "b0") {
      const rule = WITH_NUMBER[numbered[1]!];
      if (!rule) throw new Error(`u(): unknown word "${word}"`);
      Object.assign(out, rule(numbered[2]!));
      continue;
    }
    const plain = WORD[word];
    if (!plain) throw new Error(`u(): unknown word "${word}"`);
    Object.assign(out, plain);
  }
  return out;
}

/** `u("flex jb ac g16")`, with anything the notation cannot say given as a second argument. */
export function u(text: string, extra?: CSSProperties): CSSProperties {
  let base = cache.get(text);
  if (!base) {
    base = parse(text);
    cache.set(text, base);
  }
  return extra ? { ...base, ...extra } : base;
}
