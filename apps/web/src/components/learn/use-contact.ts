"use client";

import { Clock, Mail, MapPin, Phone, type LucideIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useState, type ComponentType } from "react";
import { useLearn } from "@/components/learn/context";
import { whatsappHref } from "@/components/learn/site-chrome";
import { WhatsappIcon } from "@/components/learn/social-icons";
import { learnCatalog, type LearnCourseCard } from "@/lib/learn-api";

/** How to reach the academy (docs/lms/09 §7), for both looks. */

/** Every way in that the client filled in, and only those. */
export function useContactChannels() {
  const t = useTranslations("learn");
  const { site, siteName } = useLearn();
  const { contact } = site;
  return [
    contact.whatsapp && {
      Icon: WhatsappIcon,
      label: t("contact.whatsapp"),
      value: contact.whatsapp,
      href: whatsappHref(contact.whatsapp, t("whatsapp.prefill", { name: siteName })),
    },
    contact.phone && {
      Icon: Phone,
      label: t("contact.phone"),
      value: contact.phone,
      href: `tel:${contact.phone.replace(/[^\d+]/g, "")}`,
    },
    contact.email && {
      Icon: Mail,
      label: t("contact.email"),
      value: contact.email,
      href: `mailto:${contact.email}`,
    },
    contact.address && {
      Icon: MapPin,
      label: t("contact.address"),
      value: contact.address,
      href: null,
    },
    contact.hours && {
      Icon: Clock,
      label: t("contact.hours"),
      value: contact.hours,
      href: null,
    },
  ].filter(Boolean) as {
    Icon: ComponentType<{ className?: string }> | LucideIcon;
    label: string;
    value: string;
    href: string | null;
  }[];
}

/**
 * The course a visitor is asking about, and the message that names it for them. `null` when the
 * site has no course to choose between: the channels already say everything.
 */
export function useAskAboutCourse() {
  const t = useTranslations("learn");
  const { academy, site, siteName } = useLearn();
  const [courses, setCourses] = useState<LearnCourseCard[] | null>(null);
  const [slug, setSlug] = useState("");

  useEffect(() => {
    learnCatalog(academy)
      .then((r) => setCourses(r.courses))
      .catch(() => setCourses([]));
  }, [academy]);

  const chosen = (courses ?? []).find((c) => c.slug === slug) ?? null;
  const message = chosen
    ? t("whatsapp.aboutCourse", { name: siteName, course: chosen.title })
    : t("whatsapp.prefill", { name: siteName });

  if (courses !== null && courses.length === 0) return null;
  const { whatsapp, email } = site.contact;
  return {
    courses,
    slug,
    setSlug,
    whatsappHref: whatsapp ? whatsappHref(whatsapp, message) : null,
    mailHref: email
      ? `mailto:${email}?subject=${encodeURIComponent(
          chosen ? chosen.title : siteName,
        )}&body=${encodeURIComponent(message)}`
      : null,
  };
}
