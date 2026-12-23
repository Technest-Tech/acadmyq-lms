import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { fetchCertificateCheck } from "@/lib/learn-server";
import { itemMetadata } from "@/lib/learn-share";
import { VerifyScreen } from "./verify-screen";

/**
 * The page a certificate's QR code opens (docs/lms/v1 V1-11, step 8). Public, and never in a search
 * engine: a learner's name is on it. The server half is the card the link shows in a chat or on
 * LinkedIn; a number that is revoked or was never issued gets the site's own card, which claims nothing.
 */

type Props = { params: Promise<{ academy: string; serial: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { academy, serial } = await params;
  const [check, t] = await Promise.all([fetchCertificateCheck(academy, serial), getTranslations("learn.verify")]);
  const card = await itemMetadata(
    academy,
    `/verify/${serial}`,
    check?.status === "VALID"
      ? {
          title: t("cardTitle", { name: check.learner_name, course: check.course_title }),
          description: t("cardHint"),
        }
      : null,
  );

  return { ...card, robots: { index: false, follow: false } };
}

export default function VerifyPage() {
  return <VerifyScreen />;
}
