/* eslint-disable @next/next/no-img-element */
import Link from "next/link";
import type { ReactNode } from "react";
import type { SiteCopy } from "@/content/marketing/v3/types";
import { Ic, LOGO, PX, WR } from "./kit";
import { GO } from "./links";
import { LangLink, NavLinks, PhoneMenu } from "./nav-menu";
import { GR, u } from "./u";

/** A link that may be a place on the home page: those are plain anchors, so the browser scrolls. */
function Go({
  href,
  children,
  ...rest
}: {
  href: string;
  children: ReactNode;
  className?: string;
  style?: React.CSSProperties;
}) {
  return href.includes("#") ? (
    <a href={href} {...rest}>
      {children}
    </a>
  ) : (
    <Link href={href} {...rest}>
      {children}
    </Link>
  );
}

/** The site header, as the design draws it: the mark, five links, sign in, and one dark button. */
export function SiteNav({ t, ar }: { t: SiteCopy; ar: boolean }) {
  const links: [string, string][] = [
    [t.nav.academy, GO.academy],
    [t.nav.courses, GO.courses],
    [t.nav.templates, GO.templates],
    [t.nav.pricing, GO.pricing],
    [t.nav.faq, GO.faq],
  ];
  const other = ar ? "en" : "ar";

  return (
    <header
      className="dc"
      style={u("flex jb ac g16 py16", {
        ...WR,
        paddingInline: PX,
        width: "100%",
        overflow: "visible",
      })}
    >
      <Link href={GO.home} style={u("flex ac g10 nd")}>
        <img
          src={LOGO}
          alt=""
          style={{ width: 44, height: 33, objectFit: "contain" }}
        />
        <span dir="ltr" style={u("fw7 fs22", { letterSpacing: "-.4px" })}>
          Acadmyq
        </span>
      </Link>

      <nav
        className="wide-only nav"
        aria-label={t.nav.pages}
        style={u("flex g32 fs16 fw5")}
      >
        <NavLinks links={links} />
      </nav>

      <div style={u("flex ac g18")}>
        <LangLink
          to={other}
          className="wide-only lnk"
          style={u("b0 ptr fs16 fw5", {
            background: "none",
            padding: 0,
            color: "inherit",
          })}
        >
          {t.nav.other}
        </LangLink>
        <a href={GO.login} className="wide-only lnk" style={u("nd fs16 fw5")}>
          {t.nav.login}
        </a>
        <Go
          href={GO.start}
          className="pd"
          style={u("pill bg:ink c:white nd fw5 fs16 px22 py10 nw")}
        >
          {t.nav.start}
        </Go>
        <PhoneMenu
          label={t.nav.menu}
          style={u("rel")}
          summaryStyle={u("grid pc sq44 pill bd:line")}
          panelStyle={u(
            "abs z5 bg:white r18 bd:line bb w220 px18 py8 col fs18 fw6",
            {
              insetInlineEnd: 0,
              top: 52,
              boxShadow: "0 24px 48px -24px rgba(16,18,24,.5)",
            },
          )}
          icon={<Ic n="menu" s={22} />}
        >
          {links.map(([label, href]) => (
            <Go key={href} href={href} style={u("nd py11")}>
              {label}
            </Go>
          ))}
          <Link href={GO.book} style={u("nd py11")}>
            {t.nav.book}
          </Link>
          <a href={GO.login} style={u("nd py11")}>
            {t.nav.login}
          </a>
          <LangLink
            to={other}
            style={u("b0 ptr py11 fs18 fw6", {
              background: "none",
              paddingInline: 0,
              textAlign: "start",
              color: "inherit",
            })}
          >
            {t.nav.other}
          </LangLink>
        </PhoneMenu>
      </div>
    </header>
  );
}

/** The dark footer. */
export function SiteFoot({ t }: { t: SiteCopy; ar: boolean }) {
  const year = new Date().getFullYear();
  const f = t.footer;
  const columns: [string, [string, string][]][] = [
    [
      f.academy.title,
      [
        [f.academy.links[0], GO.academy],
        [f.academy.links[1], GO.money],
        [f.academy.links[2], GO.parent],
      ],
    ],
    [
      f.courses.title,
      [
        [f.courses.links[0], GO.courses],
        [f.courses.links[1], GO.courses],
        [f.courses.links[2], GO.templates],
      ],
    ],
    [
      f.company.title,
      [
        [f.company.links[0], GO.pricing],
        [f.company.links[1], GO.faq],
        [f.company.links[2], GO.book],
      ],
    ],
  ];

  return (
    <footer className="dc" style={u("bg:ink c:white")}>
      <div style={{ ...WR, padding: `72px ${PX} 32px` }}>
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))",
            gap: "36px 24px",
          }}
        >
          <div>
            <div style={u("flex ac g10")}>
              <span
                style={u("bg:white r10 grid pc", { width: 50, height: 42 })}
              >
                <img
                  src={LOGO}
                  alt=""
                  style={{ width: 38, height: 29, objectFit: "contain" }}
                />
              </span>
              <span dir="ltr" style={u("fw7 fs22")}>
                Acadmyq
              </span>
            </div>
            <p style={u("m mt14 fs16 lh1.8", { color: GR, maxWidth: "30ch" })}>
              {t.brandLine}
            </p>
          </div>
          {columns.map(([title, links]) => (
            <div key={title}>
              <div style={u("fw6 fs16 mb10")}>{title}</div>
              {links.map(([label, href]) => (
                <Go
                  key={label}
                  href={href}
                  className="lnk-d"
                  style={u("block nd fs16 py5", { color: GR })}
                >
                  {label}
                </Go>
              ))}
            </div>
          ))}
        </div>
        <div
          style={u("mt56 pt24 fs15 flex wrap jb g16", {
            borderTop: "1px solid #2B2F3A",
            color: GR,
          })}
        >
          <span>
            © <span dir="ltr">{year} Acadmyq</span>
          </span>
          <span style={u("flex wrap g24")}>
            <Link href={GO.privacy} className="lnk-d" style={u("nd")}>
              {f.privacy}
            </Link>
            <Link href={GO.terms} className="lnk-d" style={u("nd")}>
              {f.terms}
            </Link>
            <a
              href={GO.whatsapp}
              target="_blank"
              rel="noopener noreferrer"
              className="lnk-d"
              style={u("nd")}
            >
              {f.whatsapp}
            </a>
          </span>
        </div>
      </div>
    </footer>
  );
}
