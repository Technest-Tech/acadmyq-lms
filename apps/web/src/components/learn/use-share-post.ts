"use client";

import { useState, type ComponentType } from "react";
import { FacebookIcon, LinkedinIcon, WhatsappIcon, XIcon } from "@/components/learn/social-icons";

export type ShareTarget = "whatsapp" | "facebook" | "x" | "linkedin";

/**
 * Share this article. WhatsApp first, because it is how a link travels for this audience, then the
 * usual three, then copy. Plain share addresses, no SDKs: nothing third-party loads until a press.
 */
export function useSharePost(title: string) {
  const [copied, setCopied] = useState(false);

  // Read when pressed: the page's own address, whichever host served it (subdomain, own domain).
  const here = () => (typeof window === "undefined" ? "" : window.location.href);
  const open = (url: string) => window.open(url, "_blank", "noopener,noreferrer");

  const targets: {
    key: ShareTarget;
    Icon: ComponentType<{ className?: string }>;
    share: () => void;
  }[] = [
    {
      key: "whatsapp",
      Icon: WhatsappIcon,
      share: () => open(`https://wa.me/?text=${encodeURIComponent(`${title} ${here()}`)}`),
    },
    {
      key: "facebook",
      Icon: FacebookIcon,
      share: () =>
        open(`https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(here())}`),
    },
    {
      key: "x",
      Icon: XIcon,
      share: () =>
        open(
          `https://twitter.com/intent/tweet?text=${encodeURIComponent(title)}&url=${encodeURIComponent(here())}`,
        ),
    },
    {
      key: "linkedin",
      Icon: LinkedinIcon,
      share: () =>
        open(`https://www.linkedin.com/sharing/share-offsite/?url=${encodeURIComponent(here())}`),
    },
  ];

  const copy = () => {
    void navigator.clipboard
      ?.writeText(here())
      .then(() => {
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
      })
      .catch(() => undefined); // Clipboard blocked: the address bar still works.
  };

  return { targets, copied, copy };
}
