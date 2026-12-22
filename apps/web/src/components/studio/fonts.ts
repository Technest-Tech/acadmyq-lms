import localFont from "next/font/local";

/**
 * The studio's two faces, served from files in the repo (`src/fonts`), each beside its licence
 * (SIL Open Font License 1.1). The studio adds nothing a build has to fetch.
 *
 * `preload: false`: only a course-platform account's workspace uses them, so no other page pays.
 * `adjustFontFallback: false`: Next would otherwise put a resized Arial straight after each face,
 * and Arial would win every glyph the file does not carry instead of the next face in our stack.
 */

/** Headings: Alexandria, one variable file, weights 300 to 900. Used through `font-studio`. */
export const studioDisplay = localFont({
  src: "../../fonts/alexandria/Alexandria-Variable.woff2",
  weight: "300 900",
  style: "normal",
  variable: "--font-studio-display",
  display: "swap",
  preload: false,
  adjustFontFallback: false,
});

/**
 * Text: Almarai's ARABIC glyphs only, as in the approved design. Digits and Latin letters come from
 * the system sans that follows it in the stack (studio-look.css), so the range below keeps the
 * browser from fetching the file for a page with no Arabic on it.
 */
export const studioText = localFont({
  src: [
    { path: "../../fonts/almarai/Almarai-Arabic-400.woff2", weight: "400", style: "normal" },
    { path: "../../fonts/almarai/Almarai-Arabic-700.woff2", weight: "700", style: "normal" },
    { path: "../../fonts/almarai/Almarai-Arabic-800.woff2", weight: "800", style: "normal" },
  ],
  variable: "--font-studio-text",
  display: "swap",
  preload: false,
  adjustFontFallback: false,
  declarations: [
    { prop: "unicode-range", value: "U+0600-06FF, U+0750-077F, U+08A0-08FF, U+FB50-FDFF, U+FE70-FEFF" },
  ],
});
