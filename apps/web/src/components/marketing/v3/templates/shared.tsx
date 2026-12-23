/* eslint-disable @next/next/no-img-element */
import Link from "next/link";
import type { ReactNode } from "react";
import type { SiteCopy, TemplateSlug } from "@/content/marketing/v3/types";
import { LOGO } from "../kit";
import { GO } from "../links";
import { u } from "../u";

export function Egp({ n }: { n: number }) {
  return (
    <>
      <span style={u("num nw")}>{n.toLocaleString("en-US")}</span>{" "}
      <span style={{ fontSize: ".62em", fontWeight: 600, opacity: 0.75 }}>
        ج.م
      </span>
    </>
  );
}

/**
 * A template shown as a client's site would look, with the notice that says it is a sample. The
 * sites are Arabic whatever the visitor's language; the notice speaks the visitor's.
 */
export function Preview({
  slug,
  t,
  ar,
  color,
  background,
  children,
}: {
  slug: TemplateSlug;
  t: SiteCopy;
  ar: boolean;
  color: string;
  background?: string;
  children: ReactNode;
}) {
  const copy = t.templates;
  const name = copy.list.find((item) => item.slug === slug)!.name;
  return (
    <div className="dc tpl" style={{ color, background }}>
      <div dir="rtl" lang="ar">
        {children}
      </div>
      <div
        dir={ar ? "rtl" : "ltr"}
        style={u("bg:ink c:white z9", { position: "sticky", bottom: 0 })}
      >
        <div
          style={u("flex wrap jb ac g12 py12", {
            maxWidth: 1360,
            margin: "0 auto",
            paddingInline: 24,
          })}
        >
          <span style={u("flex ac g10 fs14")}>
            <Link
              href={GO.templates}
              aria-label={copy.back}
              title={copy.back}
              style={u("none lh1")}
            >
              <img
                src={LOGO}
                alt=""
                style={{ width: 28, height: 22, objectFit: "contain" }}
              />
            </Link>
            {copy.demo.replace("{name}", name)}
          </span>
          <Link
            href={GO.trialCourses}
            style={u("pill bg:y c:ink px18 py8 fw7 fs14 nd")}
          >
            {copy.use}
          </Link>
        </div>
      </div>
    </div>
  );
}
