import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { AuthFrame, doorBrand } from "@/components/auth/auth-frame";
import { marketing, siteOrigin } from "@/content/marketing";
import { pageMetadata } from "../(marketing)/page-meta";
import { LoginScreen } from "./login-screen";

/**
 * The sign-in route — the platform's own door at `app.<root>/login`, and every management client's
 * door at their `<handle>.<root>` (docs/lms/02).
 *
 * A SERVER component so the client's identity is resolved before the first frame: the middleware
 * forwards the handle as `x-academy`, and the brand is fetched here rather than in the browser, so
 * a client's people never see the platform's login flash past on the way to their own. The frame
 * around the card (navy ground, header or language switch, help line) is `AuthFrame`, shared with
 * the password pages.
 */

export async function generateMetadata(): Promise<Metadata> {
  const client = await doorBrand();
  const t = await getTranslations();

  // What a chat shows when someone sends this link: the platform's card, or the client's own name
  // and logo on the client's door — never ours there.
  if (client === null) {
    const { locale, t: copy } = await marketing();
    const card = pageMetadata({
      meta: copy.meta.home,
      path: "/login",
      ogImage: "/marketing/og-home-v2.png",
      locale,
    });

    return {
      ...card,
      metadataBase: new URL(siteOrigin()),
      title: `${t("auth.signIn")} — ${t("app.name")}`,
    };
  }

  return {
    title: `${t("auth.signIn")} — ${client.name}`,
    description: t("auth.signIn"),
    icons: client.logoUrl ? { icon: client.logoUrl } : undefined,
    openGraph: {
      type: "website",
      siteName: client.name,
      title: client.name,
      description: t("auth.signIn"),
      images: client.logoUrl ? [{ url: client.logoUrl, alt: client.name }] : undefined,
    },
  };
}

export default async function LoginPage() {
  const client = await doorBrand();

  return (
    <AuthFrame brand={client}>
      <LoginScreen brand={client} />
    </AuthFrame>
  );
}
