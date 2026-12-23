import fs from "node:fs";
import path from "node:path";
import {
  Alexandria,
  Amiri,
  IBM_Plex_Sans_Arabic,
  Rubik,
} from "next/font/google";

/**
 * Faces of the public site.
 *
 * The design's heading face is Thmanyah Sans. Its licence forbids passing the files on and this
 * repository is public, so the files are NEVER committed: they are read from
 * `public/fonts/thmanyah/` (ignored by git) when someone has put them there, and the headings fall
 * back to IBM Plex Sans Arabic, the body face, when nobody has. See `thmanyahFaces` below.
 */
export const plex = IBM_Plex_Sans_Arabic({
  subsets: ["arabic", "latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-v3",
  display: "swap",
});

/** The three site templates wear their own faces, as a client's site would. */
export const rubik = Rubik({
  subsets: ["arabic", "latin"],
  weight: ["400", "500", "700", "900"],
  variable: "--font-rubik",
  display: "swap",
  preload: false,
});
export const amiri = Amiri({
  subsets: ["arabic", "latin"],
  weight: ["400", "700"],
  variable: "--font-amiri",
  display: "swap",
  preload: false,
});
export const alexandria = Alexandria({
  subsets: ["arabic", "latin"],
  weight: ["400", "600", "800"],
  variable: "--font-alexandria",
  display: "swap",
  preload: false,
});

export const templateFaces = `${rubik.variable} ${amiri.variable} ${alexandria.variable}`;

const WEIGHTS: [RegExp, number][] = [
  [/thin/i, 100],
  [/extra\s*-?light|ultra\s*-?light/i, 200],
  [/light/i, 300],
  [/medium/i, 500],
  [/semi\s*-?bold|demi/i, 600],
  [/extra\s*-?bold|ultra\s*-?bold/i, 800],
  [/black|heavy/i, 900],
  [/bold/i, 700],
  [/regular|book|normal/i, 400],
];
const FORMATS: Record<string, string> = {
  ".woff2": "woff2",
  ".woff": "woff",
  ".otf": "opentype",
  ".ttf": "truetype",
};

let faces: string | undefined;

/**
 * `@font-face` rules for whatever Thmanyah Sans files are in `public/fonts/thmanyah/`, or an empty
 * string when the folder is missing. The weight is read from the file name (`...-Bold.otf`).
 * Read once per server process: adding the files needs a restart, like any other static asset.
 */
export function thmanyahFaces(): string {
  if (faces !== undefined) return faces;
  const dir = path.join(process.cwd(), "public", "fonts", "thmanyah");
  let files: string[] = [];
  try {
    files = fs.readdirSync(dir);
  } catch {
    // No folder: the fallback face is used.
  }
  faces = files
    .filter((file) => path.extname(file).toLowerCase() in FORMATS)
    .sort()
    .map((file) => {
      const weight = WEIGHTS.find(([re]) => re.test(file))?.[1] ?? 400;
      const format = FORMATS[path.extname(file).toLowerCase()];
      return `@font-face{font-family:"Thmanyah Sans";src:url("/fonts/thmanyah/${encodeURIComponent(file)}") format("${format}");font-weight:${weight};font-style:normal;font-display:swap}`;
    })
    .join("");
  return faces;
}
