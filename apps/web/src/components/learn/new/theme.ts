import type { CSSProperties } from "react";
import { brandVars, normalizeColor } from "@/components/learn/theme";

/**
 * The new look's colours, all worked out from the trainer's ONE brand colour.
 *
 * A trainer may pick anything: a pale yellow, a mid orange, black, white. So no text here is ever
 * simply "the brand": each pair below is measured (WCAG 2 contrast) and moved until it reads at
 * 4.5:1 or better. The neutral values (ink, muted, hairlines) do not depend on the brand and live
 * in app/learn-look.css; that file documents what each token is for.
 */

/** Headings and text. Also in learn-look.css as `--ln-ink`; the test holds the two together. */
export const INK = "#10132b";
export const MUTED = "#565c75";
const WHITE = "#ffffff";
/** Near black: with white, one of the two always clears 4.5:1 on any colour. */
const BLACK = "#050507";
/** What a photo looks like at worst under the hero's scrim (a white photo, darkened). */
const SCRIMMED = "#404040";
const READABLE = 4.5;

type Rgb = [number, number, number];

function rgb(hex: string): Rgb {
  return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as Rgb;
}

function hex([r, g, b]: Rgb): string {
  return `#${[r, g, b].map((c) => Math.round(c).toString(16).padStart(2, "0")).join("")}`;
}

/** `amount` (0 to 1) of `b` in `a`. */
export function mix(a: string, b: string, amount: number): string {
  const [x, y] = [rgb(a), rgb(b)];
  return hex(x.map((c, i) => c + ((y[i] ?? c) - c) * amount) as Rgb);
}

function luminance(color: string): number {
  const [r, g, b] = rgb(color).map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as Rgb;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG 2 contrast ratio, 1 to 21. */
export function contrast(a: string, b: string): number {
  const [la, lb] = [luminance(a), luminance(b)];
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** White where it reads, near black where it does not. */
function textOn(color: string): string {
  return contrast(WHITE, color) >= READABLE ? WHITE : BLACK;
}

/** `color`, moved towards `towards` only as far as it takes to read on `ground`. */
function legible(color: string, ground: string, towards: string): string {
  for (let step = 0; step <= 20; step++) {
    const candidate = mix(color, towards, step / 20);
    if (contrast(candidate, ground) >= READABLE) return candidate;
  }
  return towards;
}

/** The colour across the wheel, for the small bright shapes in the drawings. Never carries text. */
function spark(color: string): string {
  const [r, g, b] = rgb(color).map((c) => c / 255) as Rgb;
  const [max, min] = [Math.max(r, g, b), Math.min(r, g, b)];
  const d = max - min;
  if (d < 0.08) return mix(color, WHITE, 0.6); // a grey has no opposite
  const h = max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  const hue = (h * 60 + 150) % 360;
  // hsl(hue 85% 62%) → rgb
  const channel = (n: number) => {
    const k = (n + hue / 30) % 12;
    return 255 * (0.62 - 0.323 * Math.max(-1, Math.min(k - 3, 9 - k, 1)));
  };
  return hex([channel(0), channel(8), channel(4)]);
}

export interface NewLookPalette {
  /** The trainer's colour, as they chose it: button faces and panels. */
  brand: string;
  /** Text on it. */
  onBrand: string;
  /** Its hover. */
  brandStrong: string;
  /** The brand as TEXT, on white, on `tint` and on `tintStrong`. */
  accent: string;
  /** The brand as text over a darkened photo. */
  accentOnPhoto: string;
  /** Edge of a brand-coloured control that would vanish on white; otherwise transparent. */
  brandEdge: string;
  tint: string;
  tintStrong: string;
  /** Drawings only, never text. */
  artDeep: string;
  artSoft: string;
  artSpark: string;
}

export function newLookPalette(color: string | undefined): NewLookPalette {
  const brand = normalizeColor(color);
  const onBrand = textOn(brand);
  const tintStrong = mix(WHITE, brand, 0.18);

  return {
    brand,
    onBrand,
    brandStrong: onBrand === WHITE ? mix(brand, BLACK, 0.16) : mix(brand, WHITE, 0.2),
    accent: legible(brand, tintStrong, INK),
    accentOnPhoto: legible(brand, SCRIMMED, WHITE),
    brandEdge: contrast(brand, WHITE) < 1.6 ? mix(brand, INK, 0.35) : "transparent",
    tint: mix(WHITE, brand, 0.1),
    tintStrong,
    artDeep: luminance(brand) < 0.02 ? mix(brand, WHITE, 0.22) : mix(brand, INK, 0.38),
    artSoft: mix(WHITE, brand, 0.36),
    artSpark: spark(brand),
  };
}

/**
 * The inline variables of the new look's root (SiteTheme, SiteModal). It starts from the classic
 * `brandVars`, so a screen that has not been redrawn yet still finds every name it reads, and points
 * the shared kit's `--primary` at the readable version: those screens use it for text as well as
 * for button faces.
 */
export function newLookVars(color: string | undefined): CSSProperties {
  const p = newLookPalette(color);
  return {
    ...brandVars(color),
    "--ln-brand": p.brand,
    "--ln-on-brand": p.onBrand,
    "--ln-brand-strong": p.brandStrong,
    "--ln-brand-edge": p.brandEdge,
    "--ln-accent": p.accent,
    "--ln-accent-on-photo": p.accentOnPhoto,
    "--ln-tint": p.tint,
    "--ln-tint-strong": p.tintStrong,
    "--ln-art-deep": p.artDeep,
    "--ln-art-soft": p.artSoft,
    "--ln-art-spark": p.artSpark,
    "--primary": p.accent,
    "--primary-foreground": textOn(p.accent),
    "--ring": p.accent,
    "--gold": p.artSoft,
    "--brand-soft": p.tint,
    "--brand-line": p.artSoft,
  } as CSSProperties;
}
