import type { Metadata } from "next";
import { BookingManage } from "@/components/marketing/booking-manage";
import { marketing } from "@/content/marketing";

/** A visitor's own booking, opened from the private link in their WhatsApp message. */
export async function generateMetadata(): Promise<Metadata> {
  const { locale } = await marketing();

  return {
    title: locale === "ar" ? "ميعادك مع Acadmyq" : "Your booking with Acadmyq",
    // The address is the credential: out of search, and not handed to the next site visited.
    robots: { index: false, follow: false },
    referrer: "no-referrer",
  };
}

export default async function BookingPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { locale } = await marketing();

  return (
    <section className="v3-frame v3-form">
      <div className="mx-auto max-w-xl">
        <BookingManage token={(await params).token} ar={locale === "ar"} />
      </div>
    </section>
  );
}
