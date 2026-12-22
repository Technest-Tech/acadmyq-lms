import type { Metadata } from "next";
import { NextIntlClientProvider } from "next-intl";
import { getLocale, getMessages } from "next-intl/server";
import { Almarai, Amiri, Great_Vibes, Playfair_Display, Tajawal } from "next/font/google";
import { headers } from "next/headers";
import { studioDisplay, studioText } from "@/components/studio/fonts";
import { THEME_INIT_SCRIPT, ThemeProvider } from "@/components/theme-provider";
import { ToastProvider } from "@/components/ui/toast";
import { Catalog } from "@/i18n/catalog";
import { direction, type Locale } from "@/i18n/config";
import { PATHNAME_HEADER } from "@/lib/request-headers";
import "./globals.css";
import "./centre-look.css";
import "./studio-look.css";
import "./platform-look.css";
import "./learn-look.css";

const tajawal = Tajawal({
  subsets: ["arabic", "latin"],
  weight: ["400", "500", "700"],
  variable: "--font-sans",
  display: "swap",
});

/**
 * A learning centre's workspace face (`centre-look.css`): Almarai, whose extra bold carries the big
 * numbers and titles of that look. Not a variable font, so its four weights are named; 500 and 600
 * in the shared kit land on the nearest of them. `preload: false` because no other page uses it.
 */
const almarai = Almarai({
  subsets: ["arabic", "latin"],
  weight: ["300", "400", "700", "800"],
  variable: "--font-centre",
  display: "swap",
  preload: false,
});

/**
 * The DISPLAY face — a classical naskh, used only where the app speaks ceremonially to a family:
 * the report card's headline and du'a, and anywhere else a line is meant to be read slowly rather
 * than scanned. Tajawal is a fine UI sans, but naskh is what an Arabic reader recognises as
 * beautiful; the difference is the whole point of a card an academy sends home.
 */
const amiri = Amiri({
  subsets: ["arabic", "latin"],
  weight: ["400", "700"],
  variable: "--font-display",
  display: "swap",
});

/**
 * The two CERTIFICATE faces: a high-contrast serif for Latin titles and a formal script for an
 * English recipient's name — the two lines a printed certificate is judged by. Arabic keeps Amiri.
 *
 * `preload: false` because only the certificate designs use them: the browser fetches the files the
 * first time a certificate paints, instead of every page in the app paying for two faces it never
 * shows. The designs await `document.fonts.ready` before capturing, so a download never catches the
 * fallback mid-swap.
 */
const playfair = Playfair_Display({
  subsets: ["latin"],
  weight: ["400", "700"],
  style: ["normal", "italic"],
  variable: "--font-cert-serif",
  display: "swap",
  preload: false,
});

const greatVibes = Great_Vibes({
  subsets: ["latin"],
  weight: "400",
  variable: "--font-cert-script",
  display: "swap",
  preload: false,
});

export const metadata: Metadata = {
  title: "Acadmyq",
  description: "Academy Management Platform",
  // Declared here rather than as `app/favicon.ico` + `app/icon.png` file conventions, which Next
  // emits on EVERY route under app/ — including a client's white-label course site, whose tab then
  // showed the Acadmyq mark next to the client's own name. As metadata they are a normal field, so
  // `learn/[academy]/layout.tsx` replaces them with the tenant's logo (docs/lms/09).
  icons: {
    icon: [
      { url: "/favicon.ico", sizes: "any" },
      { url: "/icon.png", type: "image/png" },
    ],
    apple: "/apple-icon.png",
  },
};

/**
 * The public marketing routes (`app/(marketing)`). They are listed rather than inferred because
 * the decision below has to be exact: an app route mistaken for a marketing one would render with
 * no translations at all.
 */
const MARKETING_PATHS = new Set([
  "/",
  "/course-platform",
  "/academy-management",
  "/contact",
  "/privacy",
  "/terms",
]);

export default async function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  const locale = await getLocale();
  const dir = direction(locale as Locale);

  /*
   * What the browser is handed.
   *
   * The application needs the whole catalogue: hundreds of client components read from every
   * namespace in it. It travels as a static client chunk (`ArCatalog` / `EnCatalog`), cached by the
   * browser and Cloudflare's edge — handed over as a prop it was serialised into every page's HTML
   * and re-downloaded from the origin on every full load (2026-10-25: the "system is slow" report).
   *
   * A MARKETING page reads exactly one namespace — `locale`, for the language switch in the header
   * and footer — and shipping the rest to a landing page is both dead weight on the metric that
   * matters most there and a copy of the app's entire vocabulary embedded in a public sales page.
   *
   * The pathname arrives as a header the middleware sets on every request. When it is absent for
   * any reason the FULL catalogue is used — the fail-safe direction, since a missing message breaks
   * a screen while a surplus one merely costs bytes.
   */
  const pathname = (await headers()).get(PATHNAME_HEADER);
  const marketing = 
    pathname !== null && (MARKETING_PATHS.has(pathname) || pathname.startsWith("/booking/"));
  const all = marketing ? await getMessages() : null;

  return (
    <html
      lang={locale}
      dir={dir}
      className={`${tajawal.variable} ${almarai.variable} ${amiri.variable} ${playfair.variable} ${greatVibes.variable} ${studioDisplay.variable} ${studioText.variable}`}
      suppressHydrationWarning
    >
      <head>
        {/* Resolves the theme before the first paint, so a dark-mode user never sees a white
            flash. It mutates <html>, which is why that element suppresses hydration warnings. */}
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
      </head>
      <body className="antialiased">
        <ThemeProvider>
          {all !== null ? (
            <NextIntlClientProvider locale={locale} messages={{ locale: all.locale }}>
              <ToastProvider>{children}</ToastProvider>
            </NextIntlClientProvider>
          ) : (
            <Catalog locale={locale}>
              <ToastProvider>{children}</ToastProvider>
            </Catalog>
          )}
        </ThemeProvider>
      </body>
    </html>
  );
}
