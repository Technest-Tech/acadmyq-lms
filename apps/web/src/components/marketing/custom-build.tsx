import { Globe, Lightbulb, MessageCircle, MonitorPlay } from "lucide-react";
import Link from "next/link";
import { customWhatsapp } from "@/content/marketing/site";

/**
 * The site sells two ready systems. This is the door for everyone else: whoever wants a website or
 * a platform made for them, academy or not. It promises a conversation and nothing it can't show:
 * no price, no delivery time and no list of past work.
 */
export function CustomBuild({ ar }: { ar: boolean }) {
  const examples = [
    {
      icon: Globe,
      title: ar ? "موقع ليك أو لشغلك" : "A website for you or your business",
      body: ar
        ? "الناس تعرف منه بتقدّم إيه وتوصلّك بسهولة."
        : "People see what you offer and can reach you easily.",
    },
    {
      icon: MonitorPlay,
      title: ar ? "منصة باسمك" : "A platform under your own name",
      body: ar
        ? "كورسات أو حجوزات أو اشتراكات، بالطريقة اللي تناسب شغلك."
        : "Courses, bookings or subscriptions, set up around how you work.",
    },
    {
      icon: Lightbulb,
      title: ar ? "فكرة لسه في دماغك" : "An idea you haven’t settled yet",
      body: ar
        ? "احكيهالنا زي ما هي، ونرتّبها معاك."
        : "Tell us as it is and we’ll work it out with you.",
    },
  ];

  return (
    <section className="aq-width aq-custom" id="custom">
      <div>
        <h2>
          {ar
            ? "عايز حد يعملك موقع أو منصة؟"
            : "Need someone to build your website or platform?"}
        </h2>
        <p>
          {ar
            ? "مش شرط يكون عندك أكاديمية. احكيلنا محتاج إيه، ونقولك نقدر نعمله إزاي وهيتكلف كام."
            : "You don’t need to run an academy. Tell us what you need, and we’ll tell you how we’d build it and what it would cost."}
        </p>
        <div className="aq-actions">
          <Link className="aq-btn primary" href="/contact?product=custom">
            {ar ? "احجز مكالمة أو ميتنج" : "Book a call or meeting"}
          </Link>
          <a
            className="aq-btn light"
            href={customWhatsapp(ar)}
            target="_blank"
            rel="noopener noreferrer"
          >
            <MessageCircle size={19} />
            {ar ? "كلّمنا على واتساب" : "Message us on WhatsApp"}
          </a>
        </div>
      </div>
      <ul>
        {examples.map(({ icon: Icon, title, body }) => (
          <li key={title}>
            <Icon aria-hidden size={24} />
            <div>
              <h3>{title}</h3>
              <p>{body}</p>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
