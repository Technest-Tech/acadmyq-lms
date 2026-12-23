import { apiBase } from "@/lib/api-base";
import type {
  CertificateCheck,
  LearnBookingForm,
  LearnCourseCard,
  LearnCourseDetail,
  LearnPostDetail,
  LearnPostPage,
  LearnProductDetail,
  LearnSite,
  LearnSiteContent,
} from "@/lib/learn-api";

/**
 * Server-side loader for an academy's public-site content (docs/lms/09). The learner-site layout
 * calls this on every request, which is what lets each client's site have a real `<title>`, meta
 * description and OG image instead of the app's generic one — `generateMetadata` runs on the server,
 * so the content cannot come from the browser-only client in `lib/learn-api.ts`.
 *
 * Cached for a minute per academy: the site is public and read-mostly, and an editor save is not
 * worth paying a database round-trip on every page view of every tenant.
 */



/** Distinguishes "this academy does not exist" (⇒ 404 the page) from "the API blinked". */
export class UnknownAcademyError extends Error {}

export async function fetchLearnSite(academy: string): Promise<LearnSite> {
  let res: Response;
  try {
    res = await fetch(`${apiBase()}/api/learn/site`, {
      headers: { Accept: "application/json", "X-Academy": academy },
      next: { revalidate: 60, tags: [`learn-site:${academy}`] },
    });
  } catch {
    // API unreachable during a build or a transient blip — render the template on its own defaults
    // rather than taking every tenant's site down with it.
    return fallbackSite(academy);
  }

  if (res.status === 404) throw new UnknownAcademyError(academy);
  if (!res.ok) return fallbackSite(academy);

  return (await res.json()) as LearnSite;
}

/**
 * The published catalogue, on the server, for the same reason the site document is fetched there.
 *
 * The home page's hero previews the newest REAL course, and resolving that in the browser meant the
 * preview card painted a stand-in — the template's stock photo, or the client's own hero image —
 * and swapped it for the cover a beat later, on every single refresh. Fetched here, the first frame
 * already carries the right cover, title and lesson count.
 *
 * Cached for a minute per academy, like the site: a published catalogue is public and read-mostly.
 *
 * Returns null rather than throwing when the API is unreachable, because this is an ENHANCEMENT of
 * a page that can still fetch for itself — a blip should cost a slower first frame, not the whole
 * catalogue.
 */
export async function fetchLearnCatalog(
  academy: string,
): Promise<LearnCourseCard[] | null> {
  try {
    const res = await fetch(`${apiBase()}/api/learn/courses`, {
      headers: { Accept: "application/json", "X-Academy": academy },
      next: { revalidate: 60, tags: [`learn-catalog:${academy}`] },
    });
    if (!res.ok) return null;

    const body = (await res.json()) as { courses?: LearnCourseCard[] };
    return body.courses ?? [];
  } catch {
    return null;
  }
}

/**
 * One published course or book, on the server, for the card its link shows in a chat (lib/learn-share).
 * Null for a draft, a missing one, or an API that did not answer: the card is then the site's own, and
 * the page still loads its data in the browser.
 */
async function fetchLearnItem<T>(academy: string, path: string): Promise<T | null> {
  try {
    const res = await fetch(`${apiBase()}/api/learn/${path}`, {
      headers: { Accept: "application/json", "X-Academy": academy },
      next: { revalidate: 60, tags: [`learn-catalog:${academy}`] },
    });
    return res.ok ? ((await res.json()) as T) : null;
  } catch {
    return null;
  }
}

export async function fetchLearnCourse(
  academy: string,
  slug: string,
): Promise<LearnCourseDetail["course"] | null> {
  const path = `courses/${encodeURIComponent(slug)}`;
  return (await fetchLearnItem<LearnCourseDetail>(academy, path))?.course ?? null;
}

export async function fetchLearnProduct(
  academy: string,
  slug: string,
): Promise<LearnProductDetail["product"] | null> {
  const path = `products/${encodeURIComponent(slug)}`;
  return (await fetchLearnItem<LearnProductDetail>(academy, path))?.product ?? null;
}

/** A certificate, for the card its verification link shows. The page itself asks again, in the browser. */
export async function fetchCertificateCheck(academy: string, serial: string): Promise<CertificateCheck | null> {
  return fetchLearnItem<CertificateCheck>(academy, `certificates/${encodeURIComponent(serial)}`);
}

/**
 * One page of the blog (docs/lms/12), on the server — an article list a search engine can read is
 * the whole point of a blog, so it is never left to the browser. Cached for a minute like the site.
 *
 * Null when the API is unreachable, so the page can say "try again" instead of "no articles".
 */
export async function fetchLearnPosts(
  academy: string,
  page = 1,
): Promise<LearnPostPage | null> {
  try {
    const res = await fetch(`${apiBase()}/api/learn/posts?page=${page}`, {
      headers: { Accept: "application/json", "X-Academy": academy },
      next: { revalidate: 60, tags: [`learn-blog:${academy}`] },
    });
    if (!res.ok) return null;

    return (await res.json()) as LearnPostPage;
  } catch {
    return null;
  }
}

/**
 * One article. `null` = it does not exist (or is not published) ⇒ the page 404s; a thrown error =
 * the API blinked, which must not be reported to a search engine as a missing page.
 */
export async function fetchLearnPost(
  academy: string,
  slug: string,
): Promise<LearnPostDetail | null> {
  const res = await fetch(`${apiBase()}/api/learn/posts/${encodeURIComponent(slug)}`, {
    headers: { Accept: "application/json", "X-Academy": academy },
    next: { revalidate: 60, tags: [`learn-blog:${academy}`] },
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Blog post request failed (${res.status})`);

  return (await res.json()) as LearnPostDetail;
}

/**
 * One booking form (docs/lms/13), on the server — so its page has a real title and description when
 * the link is shared on WhatsApp, which is exactly where a "book a consultation" link travels.
 * `null` = no such ACTIVE form ⇒ 404; a thrown error = the API blinked.
 */
export async function fetchLearnBookingForm(
  academy: string,
  slug: string,
): Promise<{ form: LearnBookingForm; courses: { id: string; title: string; slug: string }[] } | null> {
  const res = await fetch(`${apiBase()}/api/learn/bookings/${encodeURIComponent(slug)}`, {
    headers: { Accept: "application/json", "X-Academy": academy },
    next: { revalidate: 30, tags: [`learn-booking:${academy}`] },
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Booking form request failed (${res.status})`);

  return (await res.json()) as {
    form: LearnBookingForm;
    courses: { id: string; title: string; slug: string }[];
  };
}

/**
 * A structurally complete, empty document. Every field the template reads exists; because blank
 * means "use the translated fallback", this still renders a coherent site — just an unbranded one.
 *
 * Note what `fallbackSite` does NOT do with it: it never fills the name with the subdomain handle.
 * An outage should degrade to neutral, translated copy, not publish an internal slug as the
 * academy's brand (see lib/learn-brand.ts).
 */
export function emptySiteContent(name = ""): LearnSiteContent {
  return {
    brand: {
      name,
      tagline: "",
      logo_url: "",
      logo_mark_url: "",
      favicon_url: "",
      color: "#12836a",
      hero_style: "gradient",
    },
    hero: {
      eyebrow: "",
      title: "",
      subtitle: "",
      image_url: "",
      primary_cta: "browse",
      cta_label: "",
      badges: [],
    },
    stats: { show: true, items: [] },
    about: {
      show: true,
      heading: "",
      body: "",
      image_url: "",
      points: [],
      mission: "",
      approach: "",
    },
    features: { show: true, heading: "", subheading: "", items: [] },
    steps: { show: true, heading: "", items: [] },
    instructors: { show: true, heading: "", items: [] },
    testimonials: { show: true, heading: "", items: [] },
    faq: { show: true, heading: "", items: [] },
    cta: { show: true, title: "", subtitle: "", button_label: "", button_href: "" },
    contact: {
      show: true,
      email: "",
      phone: "",
      whatsapp: "",
      address: "",
      hours: "",
      map_url: "",
      socials: {},
    },
    footer: { note: "", links: [] },
    seo: { title: "", description: "", og_image_url: "" },
    pages: { about: true, faq: true, contact: true },
    legal: {
      show: true,
      terms: "",
      refund: "",
      privacy: "",
      business_name: "",
      updated_at: "",
    },
  };
}

function fallbackSite(academy: string): LearnSite {
  return {
    site: emptySiteContent(""),
    stats: { courses: 0, lessons: 0, learners: 0, certificates: 0 },
    // Nothing is switched on: with the API unreachable we cannot know which doors are open, and a
    // Buy button offered on a guess strands the buyer. The template falls back to browsing.
    commerce: { free: false, free_course: null, checkout: false, codes: false, paid: false },
    academy: { name: "", subdomain: academy, url: null },
  };
}
