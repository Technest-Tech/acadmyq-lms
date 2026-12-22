import type { LmsSiteProfile } from "@/lib/api";
import type { LearnSiteContent } from "@/lib/learn-api";

/** Fixtures for the site screen's own tests. Test-only; nothing in the app imports this. */

export function blankContent(name = "Noor", color = "#12836a"): LearnSiteContent {
  return {
    brand: { name, tagline: "", logo_url: "", logo_mark_url: "", favicon_url: "", color, hero_style: "gradient" },
    hero: { eyebrow: "", title: "", subtitle: "", image_url: "", primary_cta: "browse", cta_label: "", badges: [] },
    stats: { show: true, items: [] },
    about: { show: true, heading: "", body: "", image_url: "", points: [], mission: "", approach: "" },
    features: { show: true, heading: "", subheading: "", items: [] },
    steps: { show: true, heading: "", items: [] },
    instructors: { show: true, heading: "", items: [] },
    testimonials: { show: true, heading: "", items: [] },
    faq: { show: true, heading: "", items: [] },
    cta: { show: true, title: "", subtitle: "", button_label: "", button_href: "" },
    contact: { show: true, email: "", phone: "", whatsapp: "", address: "", hours: "", map_url: "", socials: {} },
    footer: { note: "", links: [] },
    seo: { title: "", description: "", og_image_url: "" },
    pages: { about: true, faq: true, contact: true },
    legal: { show: true, terms: "", refund: "", privacy: "", business_name: "", updated_at: "" },
  };
}

/** A site with something of its own in every field, each value different from every other. */
export function fullContent(): LearnSiteContent {
  const url = (name: string) => `https://cdn.example/${name}.png`;
  return {
    brand: { name: "Bright Studio", tagline: "Learn by doing", logo_url: url("logo"), logo_mark_url: url("mark"), favicon_url: url("favicon"), color: "#4f46e5", hero_style: "image" },
    hero: { eyebrow: "New season", title: "Shoot better photos", subtitle: "Short lessons", image_url: url("hero"), primary_cta: "contact", cta_label: "Talk to me", badges: ["Badge one", "Badge two"] },
    stats: { show: false, items: [{ value: "15", label: "Years teaching" }] },
    about: { show: true, heading: "Who I am", body: "I teach photography", image_url: url("about"), points: ["Point one"], mission: "My mission", approach: "My approach" },
    features: { show: true, heading: "Why me", subheading: "Three reasons", items: [{ icon: "clock", title: "Your pace", body: "Any time" }] },
    steps: { show: false, heading: "Start here", items: [{ title: "Pick", body: "Choose a course" }, { title: "Pay", body: "Send the money" }] },
    instructors: { show: true, heading: "The team", items: [{ name: "Omar", role: "Trainer", bio: "Ten years", photo_url: url("omar"), expertise: "Light, lenses", link_url: "https://omar.example" }] },
    testimonials: { show: true, heading: "They said", items: [{ name: "Layla", role: "Learner", quote: "It worked", photo_url: url("layla"), rating: 4 }] },
    faq: { show: true, heading: "Asked often", items: [{ q: "How long?", a: "A month" }] },
    cta: { show: true, title: "Begin", subtitle: "Today", button_label: "Go", button_href: "https://go.example" },
    contact: {
      show: true,
      email: "me@bright.example",
      phone: "+20 100",
      whatsapp: "201001112222",
      address: "Cairo",
      hours: "Mornings",
      map_url: "https://maps.example/embed",
      socials: Object.fromEntries(
        ["facebook", "instagram", "youtube", "tiktok", "telegram", "x", "linkedin", "website"].map((n) => [n, `https://${n}.example/me`]),
      ),
    },
    footer: { note: "See you", links: [{ label: "Partner", href: "https://partner.example" }] },
    seo: { title: "Bright on Google", description: "Found by search", og_image_url: url("share") },
    pages: { about: true, faq: false, contact: true },
    legal: { show: false, terms: "My terms", refund: "My refunds", privacy: "My privacy", business_name: "Bright LLC", updated_at: "January 2026" },
  };
}

export function profileFixture(content = blankContent(), overrides: Partial<LmsSiteProfile> = {}): LmsSiteProfile {
  return {
    content,
    defaults: blankContent("Academy name"),
    configured: true,
    site: { subdomain: "bright", url: "https://bright.acadmyq.com", root_domain: "acadmyq.com", configured: true },
    ...overrides,
  };
}
