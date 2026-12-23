import { redirect } from "next/navigation";
import { marketing } from "@/content/marketing";
import { AcademyPreview } from "@/components/marketing/academy-preview";

export const metadata = { robots: { index: false, follow: false } };
export default async function Explore() {
  if (process.env.NEXT_PUBLIC_SHOWCASE_INSTANCE !== "1")
    redirect("/contact?intent=trial");
  const { locale } = await marketing();
  return (
    <section className="v3-frame v3-form">
      <AcademyPreview ar={locale === "ar"} />
    </section>
  );
}
