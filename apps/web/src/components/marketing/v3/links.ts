import { WHATSAPP } from "@/content/marketing/site";
import type { TemplateSlug } from "@/content/marketing/v3/types";

/**
 * Where the new site's buttons go. One place, so a button that promises a trial or a call cannot
 * point somewhere different from the next one that promises the same thing.
 *
 * The trial and the booking are the existing flows on `/contact` (demo-form.tsx): nothing about
 * them changed with the new look.
 */
export const GO = {
  home: "/",
  academy: "/#academy",
  courses: "/#courses",
  money: "/#money",
  parent: "/#parent",
  pricing: "/#pricing",
  faq: "/#faq",
  /** The closing block of the home page, where the visitor picks which product to try. */
  start: "/#start",
  templates: "/templates",
  template: (slug: TemplateSlug) => "/templates/" + slug,
  academyPage: "/academy-management",
  coursesPage: "/course-platform",
  /** The 5-day trial of the academy system. */
  trialAcademy: "/contact?intent=trial",
  /** The 7-day trial of the course platform. */
  trialCourses: "/contact?intent=trial&product=courses",
  /** Book a call or a meeting. */
  book: "/contact",
  login: "/login",
  privacy: "/privacy",
  terms: "/terms",
  whatsapp: WHATSAPP.url,
} as const;
