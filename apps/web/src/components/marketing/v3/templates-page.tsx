/* eslint-disable @next/next/no-img-element */
import type { ReactNode } from "react";
import type { SiteCopy, TemplateSlug } from "@/content/marketing/v3/types";
import { H2, Ic, im, LN, Pb, Rich, SEC } from "./kit";
import { GO } from "./links";
import { DadPhone, LensPhone, SanadPhone } from "./phones";
import { Frame } from "./sections";
import { C, u } from "./u";

const PX = "clamp(20px, 3vw, 40px)";
const EDGE = "clamp(18px, 5vw, 60px)";

const LOOK: Record<
  TemplateSlug,
  { colours: string[]; ground: string; phone: ReactNode }
> = {
  dad: {
    colours: [C.tom, C.but, C.sky, C.plum],
    ground: C.sky,
    phone: <DadPhone />,
  },
  sanad: {
    colours: [C.gr, C.gr2, C.gold, C.sand],
    ground: C.sand,
    phone: <SanadPhone />,
  },
  adasa: {
    colours: [C.org, C.blk, C.bone],
    ground: "#EDE6DD",
    phone: <LensPhone />,
  },
};

/** `/templates`: the three course-site templates, each with its colours, its picture and a preview. */
export function Templates({ t }: { t: SiteCopy }) {
  const p = t.templates;
  return (
    <div className="dc">
      <Frame>
        <section
          style={u("tc", {
            padding: "clamp(40px, 6vw, 88px) 20px clamp(40px, 5vw, 72px)",
          })}
        >
          <h1
            style={u("m fh fw9", {
              fontSize: "clamp(42px, 6vw, 86px)",
              lineHeight: 1.12,
              textWrap: "balance",
            })}
          >
            <Rich text={p.h1} />
          </h1>
          <p
            style={u("m mt16 c:mut", {
              marginInline: "auto",
              fontSize: "clamp(18px, 1.6vw, 21px)",
              lineHeight: 1.7,
              maxWidth: "52ch",
            })}
          >
            {p.sub}
          </p>
        </section>

        {p.list.map(({ slug, name, forWhom, body, points }) => {
          const { colours, ground, phone } = LOOK[slug];
          return (
            <section
              key={slug}
              id={slug}
              style={{ borderTop: "1px solid " + LN, padding: `${SEC} ${PX}` }}
            >
              <div className="stack" style={u("flex jb ae g32")}>
                <div>
                  <h2 style={H2}>{name}</h2>
                  <p style={u("m fh fw7 fs24 lh1.4")}>{forWhom}</p>
                  <p style={u("m mt8 fs18 lh1.7 c:mut", { maxWidth: "52ch" })}>
                    {body}
                  </p>
                </div>
                <div style={u("col g16 as")}>
                  <div style={u("flex g8")} aria-label={p.colours} role="img">
                    {colours.map((background) => (
                      <span
                        key={background}
                        style={u("pill sq26", {
                          background,
                          border: "1px solid rgba(13,20,36,.18)",
                        })}
                      />
                    ))}
                  </div>
                  <Pb href={GO.template(slug)}>{p.open}</Pb>
                </div>
              </div>
              <div
                style={u("rel mt32 hid", {
                  borderRadius: 28,
                  background: ground,
                  padding: `${EDGE} ${EDGE} 0`,
                })}
              >
                <img
                  src={im(`shot-${slug}.webp`)}
                  alt={p.shot.replace("{name}", name)}
                  style={u("block cover full", {
                    aspectRatio: "16/10",
                    objectPosition: "top",
                    borderRadius: "14px 14px 0 0",
                  })}
                />
                <div
                  className="wide-only"
                  aria-hidden="true"
                  // Left in both languages: the picture behind it reads right to left, and its headline is on the right.
                  style={u("abs", {
                    left: "5%",
                    bottom: -190,
                    zoom: 0.84,
                    filter: "drop-shadow(0 30px 40px rgba(13,20,36,.35))",
                  })}
                >
                  {phone}
                </div>
              </div>
              <ul
                style={u("m mt24 flex wrap fs17", {
                  listStyle: "none",
                  padding: 0,
                  gap: "10px 32px",
                })}
              >
                {points.map((point) => (
                  <li key={point} style={u("flex ac g8")}>
                    <Ic n="ok" s={20} c={C.blue} w={2.4} />
                    {point}
                  </li>
                ))}
              </ul>
            </section>
          );
        })}

        <section
          className="stack"
          style={u("flex jb ac g24", {
            borderTop: "1px solid " + LN,
            padding: `clamp(32px, 4vw, 56px) ${PX}`,
          })}
        >
          <div>
            <h2 style={u("m fh fw9 fs34 lh1.3")}>{p.otherH}</h2>
            <p style={u("m fs18 c:mut")}>{t.home.courses.otherP}</p>
          </div>
          <Pb href={GO.whatsapp} dark={false} external>
            {t.home.courses.write}
          </Pb>
        </section>
      </Frame>
    </div>
  );
}
