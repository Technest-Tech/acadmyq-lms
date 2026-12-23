/* eslint-disable @next/next/no-img-element */
import Link from "next/link";
import type { CSSProperties, ReactNode } from "react";
import type { Cell, SiteCopy } from "@/content/marketing/v3/types";
import { Alive } from "./alive";
import {
  Buttons,
  Face,
  Faq,
  H2,
  Head,
  Ic,
  IList,
  im,
  Lg,
  LN,
  LOGO,
  Pb,
  PX,
  Rich,
  SEC,
  Split,
  SplitHead,
  SUB,
  Up,
  Win,
  WR,
} from "./kit";
import { FanWheel } from "./fan-wheel";
import { LessonDemo } from "./lesson-demo";
import { GO } from "./links";
import {
  DadPhone,
  LensPhone,
  ParentPhone,
  SanadPhone,
  TeacherPhone,
} from "./phones";
import { PriceSlider } from "./price-slider";
import { C, GR, u } from "./u";

/**
 * The sections of the public site, each one a block of the approved design carried over as drawn
 * (sizes and colours from the design's own markup, see u.ts). The home page is all of them in
 * order; the two product pages take the ones that belong to their product.
 */

type P = { t: SiteCopy; ar: boolean };
const K = C.ink;
const TOP: CSSProperties = { borderTop: "1px solid " + LN };

/** The bordered column the page's light sections sit in. */
export function Frame({ children }: { children: ReactNode }) {
  return (
    <div className="frame" style={{ ...WR, borderInline: "1px solid " + LN }}>
      {children}
    </div>
  );
}

export function Hero({
  h1,
  sub,
  note,
  children,
}: {
  h1: string;
  sub: string;
  note: string;
  /** The two buttons. */
  children: ReactNode;
}) {
  return (
    <section
      style={u("tc", {
        padding: "clamp(36px, 4.4vw, 62px) 20px clamp(20px, 2.6vw, 38px)",
      })}
    >
      <h1
        style={u("m fh fw7", {
          fontSize: "clamp(39px, 5.6vw, 80px)",
          lineHeight: 1.2,
          letterSpacing: "-.015em",
        })}
      >
        <Rich text={h1} />
      </h1>
      <p
        style={u("mt14 mb0 c:mut", {
          marginInline: "auto",
          ...SUB,
          maxWidth: "62ch",
          textWrap: "balance",
        })}
      >
        {sub}
      </p>
      <div style={u("flex wrap jc g12 mt28")}>{children}</div>
      <p style={u("m mt16 fs15 c:mut")}>{note}</p>
    </section>
  );
}

/**
 * The phones on the wheel under the hero: the parent page in the middle, a teacher's day, three sites.
 * On the course platform's page, the three sites alone.
 */
export function Fan({ t, only }: P & { only?: "courses" }) {
  const three = [
    <LensPhone key="l" />,
    <DadPhone key="d" />,
    <SanadPhone key="s" />,
  ];
  const five = [
    <ParentPhone key="p" t={t} />,
    <TeacherPhone key="t" t={t} />,
    <LensPhone key="l" />,
    <SanadPhone key="s" />,
    <DadPhone key="d" />,
  ];
  return (
    <>
      <FanWheel
        phones={only ? three : five}
        label={only ? t.coursesPage.fan : t.home.hero.fan}
      />
      <div
        style={{
          borderTop: "1px solid " + LN,
          position: "relative",
          zIndex: 4,
          background: "#fff",
        }}
      />
    </>
  );
}

export function PayStrip({ t, top = false }: P & { top?: boolean }) {
  const marks = ["visa", "mc", "vodafone", "orange", "insta", "bank"] as const;
  return (
    <section
      aria-label={t.home.pay.label}
      style={u("flex wrap", {
        borderTop: top ? "1px solid " + LN : undefined,
        borderBottom: "1px solid " + LN,
      })}
    >
      <p
        style={u("m fs16 c:mut lh1.7 bb flex ac", {
          flex: "1.7 1 210px",
          padding: `18px ${PX}`,
        })}
      >
        <span>
          <Rich text={t.home.pay.text} />
        </span>
      </p>
      {marks.map((mark) => (
        <span
          key={mark}
          style={u("grid pc", {
            flex: "1 1 104px",
            minHeight: 92,
            borderInlineStart: "1px solid " + LN,
          })}
        >
          <Lg n={mark} s={30} label={t.marks[mark]} />
        </span>
      ))}
    </section>
  );
}

export function Dashboard({ t }: P) {
  const d = t.home.dash;
  return (
    <section id="academy">
      <Head h={d.h} p={d.p} />
      <Win
        title={d.window}
        img="shot-dash.webp"
        alt={d.alt}
        pos="dash"
        ratio="16/9.2"
      />
    </section>
  );
}

function Tile({ i, cell }: { i: number; cell: Cell }) {
  const [title, body, image] = cell;
  return (
    <div
      style={u("col", {
        padding: `${PX} ${PX} 20px`,
        borderTop: "1px solid " + LN,
        borderInlineStart: i % 2 ? "1px solid " + LN : undefined,
      })}
    >
      <h3 style={u("m fh fw7 fs25 lh1.4")}>{title}</h3>
      <p style={u("m mt4 fs17 lh1.8 c:mut", { maxWidth: "48ch" })}>{body}</p>
      <Alive
        name={image}
        style={u("full", {
          maxWidth: 510,
          margin: "18px auto 0",
          aspectRatio: "1.42",
        })}
      />
    </div>
  );
}

function Tiles({ cells }: { cells: readonly Cell[] }) {
  return (
    <div
      className="two"
      style={{ display: "grid", gridTemplateColumns: "1fr 1fr" }}
    >
      {cells.map((cell, i) => (
        <Tile key={cell[0]} i={i} cell={cell} />
      ))}
    </div>
  );
}

export function FourThings({
  t,
  prices = GO.pricing,
}: P & { prices?: string }) {
  const f = t.home.four;
  return (
    <section style={TOP}>
      <Head h={f.h} p={f.p} />
      <Tiles cells={f.cells} />
      <Buttons>
        <Pb href={GO.trialAcademy}>{f.trial}</Pb>
        <Pb href={prices} dark={false}>
          {f.prices}
        </Pb>
      </Buttons>
    </section>
  );
}

/** The dark block: one lesson, and everything that follows from marking it. */
export function Lesson({ t, ar }: P) {
  const l = t.home.lesson;
  return (
    <section style={u("bg:ink c:white")}>
      <div style={{ ...WR, padding: `${SEC} ${PX}` }}>
        <div className="stack" style={u("flex jb ae g32")}>
          <h2 style={H2}>
            <Rich text={l.h} />
          </h2>
          <p style={u("m", { ...SUB, color: GR, maxWidth: "46ch" })}>{l.p}</p>
        </div>
        <LessonDemo t={l} ar={ar} />
        <div
          className="half"
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(5, 1fr)",
            gap: "36px 24px",
            marginTop: "clamp(40px, 4.6vw, 66px)",
          }}
        >
          {l.more.map(([icon, title, body]) => (
            <div
              key={title}
              style={u("pt20", { borderTop: "1px solid #2B2F3A" })}
            >
              <span style={u("block", { height: 28 })}>
                <Ic n={icon} s={26} c="#8FAEFF" w={1.7} />
              </span>
              <div style={u("fw6 fs18 mt12 lh1.5")}>{title}</div>
              <p style={u("m fs16 lh1.7", { color: GR })}>{body}</p>
            </div>
          ))}
        </div>
        <div style={u("tc", { marginTop: "clamp(36px, 4vw, 56px)" })}>
          <Pb
            href={GO.trialAcademy}
            dark={false}
            style={{ borderColor: "#fff" }}
          >
            {l.trial}
          </Pb>
        </div>
      </div>
    </section>
  );
}

export function Parent({ t }: P) {
  const p = t.home.parent;
  const fade =
    "linear-gradient(180deg, transparent, #000 16%, #000 62%, transparent 94%)";
  return (
    <Split
      id="parent"
      flip
      text={
        <>
          <SplitHead h={p.h} p={p.p} />
          <IList items={p.points} />
        </>
      }
      visual={
        <div style={u("flex g14", { height: "clamp(500px, 42vw, 560px)" })}>
          <div style={u("rel hid r28", { flex: "1.5 1 0", minWidth: 0 })}>
            <img
              src={im("boy.webp")}
              alt={p.photo}
              loading="lazy"
              style={u("abs cover full hfull", {
                inset: 0,
                objectPosition: "34% 50%",
              })}
            />
          </div>
          <div
            style={u("r28 c:white bb col jb rel hid", {
              flex: "1 1 0",
              minWidth: 0,
              padding: "clamp(18px, 2vw, 26px)",
              background: "#1958ED",
            })}
          >
            <img
              src={im("av3.webp")}
              alt=""
              loading="lazy"
              style={u("abs full", {
                insetInline: 0,
                top: "14%",
                height: "auto",
                WebkitMaskImage: fade,
                maskImage: fade,
              })}
            />
            <div style={u("rel")}>
              <div style={u("fh fs25 fw7 lh1.3")}>{p.card}</div>
              <div style={u("fs15 lh1.5", { color: "#DCE6FF" })}>{p.who}</div>
            </div>
            <div style={u("col g12 rel")}>
              {p.scores.map(([label, value, width]) => (
                <div key={label}>
                  <div style={u("flex jb fs15 fw6")}>
                    <span>{label}</span>
                    <span>{value}</span>
                  </div>
                  <span
                    style={u("block pill mt6 h8", {
                      background: "rgba(255,255,255,.26)",
                    })}
                  >
                    <span
                      style={u("block pill h8 bg:white", {
                        width: width + "%",
                      })}
                    />
                  </span>
                </div>
              ))}
              <div
                style={u("r14 px14 py11 fs15 lh1.6", {
                  background: "rgba(255,255,255,.16)",
                })}
              >
                <b>{p.homeworkLabel}</b> {p.homework}
              </div>
            </div>
          </div>
        </div>
      }
    />
  );
}

export function Money({ t }: P) {
  const m = t.home.money;
  return (
    <Split
      id="money"
      text={
        <>
          <SplitHead h={m.h} p={m.p} />
          <IList items={m.points} />
        </>
      }
      visual={
        <>
          <div style={u("rel hid r28 bg:blue c:white bb", { padding: 28 })}>
            <img
              src={LOGO}
              alt=""
              style={u("abs", {
                width: 210,
                insetInlineEnd: -26,
                bottom: -22,
                opacity: 0.13,
                filter: "brightness(0) invert(1)",
              })}
            />
            <div style={u("rel")}>
              <div style={u("flex jb ac")}>
                <span style={u("fh fs22 fw7")}>{t.phones.academy}</span>
                <span
                  style={u("pill fs14 fw6 px14 py4", {
                    background: "rgba(255,255,255,.18)",
                  })}
                >
                  {m.month}
                </span>
              </div>
              <div style={u("mt28 fs16", { color: "#DCE6FF" })}>{m.net}</div>
              <div style={u("flex wrap jb ae g16")}>
                <div
                  style={u("fh fw8 lh1.15 num", {
                    fontSize: "clamp(44px, 5vw, 62px)",
                  })}
                >
                  {m.amount} <span style={u("fs20 fw5")}>{t.currency}</span>
                </div>
                <span style={u("pill bg:white c:deep fs16 fw6 px22 py10")}>
                  {m.open}
                </span>
              </div>
            </div>
          </div>
          <div style={u("r28 bd:line mt12", { padding: "8px 28px" })}>
            {m.rows.map(([mark, how, who, amount], i) => (
              <div
                key={how}
                style={u("flex ac g14 py14", {
                  borderTop: i ? "1px solid " + LN : undefined,
                })}
              >
                <span
                  style={u("grid pc r12 bg:plate none hid", {
                    width: 58,
                    height: 48,
                  })}
                >
                  <Lg
                    n={mark}
                    s={mark === "insta" ? 19 : 26}
                    label={t.marks[mark]}
                  />
                </span>
                <span style={u("f1")}>
                  <span style={u("block fw6 fs17 lh1.5")}>{how}</span>
                  <span style={u("block fs15 c:mut lh1.5")}>{who}</span>
                </span>
                <span style={u("fw7 fs17 num nw c:ok")}>
                  <span dir="ltr">{amount}</span> {t.currency}
                </span>
              </div>
            ))}
          </div>
        </>
      }
    />
  );
}

/** The course platform's opening: the builder, the three templates, and "another look?". */
export function Courses({ t, ar }: P) {
  const c = t.home.courses;
  return (
    <section id="courses" style={TOP}>
      <Head
        h={c.h}
        p={c.p}
        extra={
          <Pb href={GO.templates} dark={false}>
            {c.all}
          </Pb>
        }
      />
      <Win
        title={c.window}
        img="shot-studio.webp"
        alt={c.alt}
        pos="studio"
        ratio="16/9"
      />
      <div
        id="templates"
        className="two"
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(3, 1fr)",
          borderTop: "1px solid " + LN,
        }}
      >
        {c.templates.map(([name, forWhom, slug], i) => (
          <Link
            key={slug}
            href={GO.template(slug)}
            style={u("block nd", {
              padding: `24px ${PX} 28px`,
              borderInlineStart: i ? "1px solid " + LN : undefined,
            })}
          >
            <img
              src={im(`shot-${slug}.webp`)}
              alt={`${c.firstPage} ${name}`}
              loading="lazy"
              style={u("block full r16 cover", {
                aspectRatio: "5/3",
                objectPosition: "top",
                border: "1px solid " + LN,
                boxSizing: "border-box",
              })}
            />
            <span style={u("flex jb ac mt14")}>
              <span style={u("fh fw7 fs25")}>{name}</span>
              <span style={u("fs16 fw5 c:blue flex ac g6")}>
                {c.live} <Up ar={ar} />
              </span>
            </span>
            <span style={u("block fs16 c:mut")}>{forWhom}</span>
          </Link>
        ))}
      </div>
      <AnotherLook t={t} ar={ar} />
    </section>
  );
}

export function AnotherLook({ t }: P) {
  const c = t.home.courses;
  return (
    <div
      className="stack"
      style={u("flex jb ac g20", {
        borderTop: "1px solid " + LN,
        padding: `30px ${PX}`,
      })}
    >
      <div>
        <h3 style={u("m fh fw7 fs25 lh1.4")}>{c.otherH}</h3>
        <p style={u("m fs17 c:mut")}>{c.otherP}</p>
      </div>
      <Pb href={GO.whatsapp} dark={false} external>
        {c.write}
      </Pb>
    </div>
  );
}

export function Video({ t }: P) {
  const v = t.home.video;
  return (
    <Split
      id="mid"
      flip
      text={
        <>
          <SplitHead h={v.h} p={v.p} />
          <IList items={v.points} />
        </>
      }
      visual={
        <div className="vid" style={u("rel hid r28", { aspectRatio: "16/10" })}>
          <img
            src={im("lesson.webp")}
            alt={v.alt}
            loading="lazy"
            style={u("abs cover full hfull", { inset: 0 })}
          />
          <span
            style={u("abs grid pc pill bg:white", {
              inset: 0,
              margin: "auto",
              width: 76,
              height: 76,
            })}
          >
            <Ic n="play" s={32} c={K} w={1.8} fill={K} />
          </span>
          <span
            className="lab"
            style={u("abs r12 fw6 fs18 c:white px16 py8", {
              top: "22%",
              insetInlineStart: "9%",
              background: "rgba(16,18,24,.62)",
            })}
          >
            {v.name}{" "}
            <span dir="ltr" style={u("num")}>
              4821
            </span>
          </span>
          <div
            dir="ltr"
            style={u("abs flex ac g14 c:white fs15 fw6", {
              insetInline: 0,
              bottom: 0,
              padding: "56px 24px 20px",
              background:
                "linear-gradient(0deg, rgba(16,18,24,.8), rgba(16,18,24,0))",
            })}
          >
            <span style={u("num")}>04:46</span>
            <span
              style={u("f1 h4 pill", { background: "rgba(255,255,255,.4)" })}
            >
              <span style={u("block h4 pill bg:white", { width: "38%" })} />
            </span>
            <span style={u("num")}>12:10</span>
          </div>
        </div>
      }
    />
  );
}

export function Sell({ t }: P) {
  const s = t.home.sell;
  const methods = ["vodafone", "insta", "visa", "mc"] as const;
  return (
    <Split
      text={
        <>
          <SplitHead h={s.h} p={s.p} />
          <IList items={s.points} />
        </>
      }
      visual={
        <>
          <div style={u("r28 bd:line bb", { padding: "26px 28px" })}>
            <div style={u("flex ac g14")}>
              <img
                src={im("cam.webp")}
                alt=""
                loading="lazy"
                style={u("cover r14 none", {
                  width: 62,
                  height: 62,
                  objectPosition: "30% 40%",
                })}
              />
              <span style={u("f1")}>
                <span style={u("block fw6 fs18 lh1.5")}>{s.course}</span>
                <span style={u("block fs15 c:mut")}>{s.lessons}</span>
              </span>
              <span style={u("fw7 fs18 num nw")}>
                {s.price} {t.currency}
              </span>
            </div>
            <div
              style={u("flex jb fs16 c:mut pt18 pb14 mt18", {
                borderTop: "1px dashed #CFD2DA",
              })}
            >
              <span>
                {s.coupon} <span dir="ltr">LENS20</span>
              </span>
              <span dir="ltr" style={u("num")}>
                -190
              </span>
            </div>
            <div style={u("flex jb fw7 fs21")}>
              <span>{s.total}</span>
              <span style={u("num")}>
                {s.due} {t.currency}
              </span>
            </div>
            <div
              className="half"
              style={u("mt18", {
                display: "grid",
                gridTemplateColumns: "repeat(4, 1fr)",
                gap: 10,
              })}
            >
              {methods.map((mark, i) => (
                <span
                  key={mark}
                  style={u("grid pc r14 h52", {
                    border: i === 0 ? "2px solid " + C.ink : "1px solid " + LN,
                  })}
                >
                  <Lg n={mark} s={24} label={t.marks[mark]} />
                </span>
              ))}
            </div>
            <div
              style={u("tc r14 bg:blue c:white fw6 fs18 mt14", { padding: 14 })}
            >
              {s.payNow}
            </div>
          </div>
          <div
            style={u("flex ac g14 r22 bg:b1 mt12", { padding: "14px 20px" })}
          >
            <Face n={2} s={48} />
            <span style={u("f1")}>
              <span style={u("block fw6 fs17 lh1.5")}>{s.buyer}</span>
              <span style={u("block fs15 c:mut")}>{s.receipt}</span>
            </span>
            <span style={u("pill bg:ink c:white fs15 fw6 px18 py8 nw")}>
              {s.activate}
            </span>
          </div>
        </>
      }
    />
  );
}

export function CourseAndCertificate({ t }: P) {
  const two = t.home.two;
  return (
    <>
      <Tiles cells={two.cells} />
      <Buttons>
        <Pb href={GO.trialCourses}>{two.trial}</Pb>
        <Pb href={GO.template("adasa")} dark={false}>
          {two.see}
        </Pb>
      </Buttons>
    </>
  );
}

export function Devices({ t }: P) {
  const d = t.home.devices;
  return (
    <section style={TOP}>
      <Head h={d.h} p={d.p} mb="8px" />
      <div style={{ padding: `0 ${PX} clamp(24px, 3vw, 44px)` }}>
        <Alive
          name="devices"
          alt={d.alt}
          style={u("full", { aspectRatio: "2.15" })}
        />
      </div>
    </section>
  );
}

export function WorksWith({ t }: P) {
  const w = t.home.works;
  return (
    <section style={TOP}>
      <Head h={w.h} p={w.p} />
      <div
        className="half"
        style={u("hid", {
          display: "grid",
          gridTemplateColumns: "repeat(8, 1fr)",
        })}
      >
        {w.items.map(([mark, name, kind]) => (
          <div
            key={mark}
            style={u("tc", {
              padding: "34px 8px 28px",
              borderTop: "1px solid " + LN,
              borderInlineStart: "1px solid " + LN,
              marginInlineStart: -1,
            })}
          >
            <span style={u("grid pc", { height: 34 })}>
              <Lg n={mark} s={32} label={name} />
            </span>
            <div style={u("fw6 fs16 mt16")}>{name}</div>
            <div style={u("fs14 c:mut")}>{kind}</div>
          </div>
        ))}
      </div>
    </section>
  );
}

export function WhoFor({ t, ar }: P) {
  const w = t.home.who;
  return (
    <section style={TOP}>
      <Head h={w.h} p={w.p} />
      <div style={{ padding: `0 ${PX} ${SEC}` }}>
        {w.rows.map(([icon, title, body, product]) => (
          <Link
            key={title}
            href={product === "academy" ? GO.academyPage : GO.coursesPage}
            className="row arow"
            style={u("nd grid ac", {
              gridTemplateColumns: "auto 1fr 1.3fr auto",
              gap: "6px 24px",
              paddingBlock: 26,
              borderTop: "1px solid " + LN,
            })}
          >
            <span style={u("grid pc pill sq54 bd:line")}>
              <Ic n={icon} s={24} />
            </span>
            <span
              style={u("fh fw7 lh1.4", {
                fontSize: "clamp(25px, 2.5vw, 34px)",
              })}
            >
              {title}
            </span>
            <span className="d" style={u("fs17 lh1.7 c:mut")}>
              {body}
            </span>
            <span className="go" style={u("grid pc pill sq48 bd:line")}>
              <Up ar={ar} />
            </span>
          </Link>
        ))}
        <div style={TOP} />
      </div>
    </section>
  );
}

export function HowItStarts({ t }: P) {
  const h = t.home.how;
  return (
    <section id="how" style={TOP}>
      <Head h={h.h} p={h.p} />
      <div
        className="stack"
        style={u("flex as", {
          padding: `0 ${PX} ${SEC}`,
          gap: "clamp(32px, 5vw, 68px)",
        })}
      >
        <ol
          className="grow"
          style={u("m f1", { listStyle: "none", padding: 0 })}
        >
          {h.steps.map(([icon, title, body], i) => (
            <li
              key={title}
              style={u("flex g20 rel", { paddingBottom: i < 3 ? 34 : 0 })}
            >
              {i < 3 && (
                <span
                  aria-hidden="true"
                  style={u("abs", {
                    insetInlineStart: 29,
                    top: 66,
                    bottom: 6,
                    width: 2,
                    background: LN,
                  })}
                />
              )}
              <span
                style={u(
                  "grid pc pill sq60",
                  i === 0
                    ? { background: C.blue, color: "#fff" }
                    : { border: "1px solid " + LN },
                )}
              >
                <Ic n={icon} s={26} />
              </span>
              <div style={u("pt4")}>
                <div style={u("fh fw7 fs25 lh1.4")}>{title}</div>
                <p style={u("m fs17 lh1.7 c:mut")}>{body}</p>
              </div>
            </li>
          ))}
        </ol>
        <div className="grow" style={{ flex: "1.36 1 0", minWidth: 0 }}>
          <div style={u("r28 bd:line hid")}>
            <div
              style={u("flex ac g10 px28 h56 fs15 fw6", {
                borderBottom: "1px solid " + LN,
              })}
            >
              <img
                src={LOGO}
                alt=""
                style={{ width: 24, height: 18, objectFit: "contain" }}
              />
              {h.card}
            </div>
            <div style={{ padding: "10px 28px 28px" }}>
              {h.students.map(([name, teacher, days, time, face]) => (
                <div
                  key={name}
                  style={u("flex ac g14 py14", {
                    borderBottom: "1px solid " + LN,
                  })}
                >
                  <Face n={face} s={48} />
                  <span style={u("f1")}>
                    <span style={u("block fw6 fs17 lh1.5")}>{name}</span>
                    <span style={u("block fs15 c:mut")}>{teacher}</span>
                  </span>
                  <span style={{ textAlign: "end" }}>
                    <span style={u("block fs16 fw5")}>{days}</span>
                    <span style={u("block fs15 c:mut")}>{time}</span>
                  </span>
                </div>
              ))}
              <div
                style={u("flex ac jc g10 r14 mt20 fw6 fs17", {
                  border: "1px dashed #AEB4C2",
                  padding: 16,
                })}
              >
                <Ic n="plus" s={20} />
                {h.add}
              </div>
              <div
                style={u("tc r14 bg:blue c:white fw6 fs17 mt12", {
                  padding: 15,
                })}
              >
                {h.save}
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

/**
 * Prices. The academy system's side is the live price book; the course platform's price is not
 * decided yet, so its side says so instead of showing a number.
 */
export function Pricing({
  t,
  ar,
  initial,
  only,
}: P & {
  initial?: { students: number; annual: boolean };
  only?: "academy" | "courses";
}) {
  const p = t.home.pricing;
  const own = only && (only === "academy" ? t.academyPage : t.coursesPage);
  const pad = `clamp(28px, 3vw, 44px) ${PX}`;
  const academy = (
    <div style={{ padding: pad }}>
      <PriceSlider
        key={JSON.stringify(initial ?? null)}
        t={p}
        ar={ar}
        initial={initial}
      />
    </div>
  );
  const courses = (
    <div
      style={u("bg:plate", {
        padding: pad,
        borderInlineStart: only ? undefined : "1px solid " + LN,
      })}
    >
      <h3 style={u("m fh fw7 fs25")}>{p.courses}</h3>
      <div style={u("mt28 fh fw7 fs28 lh1.3 c:mut")}>{p.coursesPrice}</div>
      <p style={u("m mt12 fs17 lh1.8 c:mut")}>{p.coursesBody}</p>
      <div style={u("mt24")}>
        <Pb href={GO.trialCourses} dark={false}>
          {p.coursesTrial}
        </Pb>
      </div>
    </div>
  );
  return (
    <section id="pricing" style={TOP}>
      <Head h={own?.priceH ?? p.h} p={own?.priceP ?? p.p} />
      <div
        className="two"
        style={{
          display: "grid",
          gridTemplateColumns: only ? "1fr" : "1.5fr 1fr",
          borderTop: "1px solid " + LN,
        }}
      >
        {only !== "courses" && academy}
        {only !== "academy" && courses}
      </div>
    </section>
  );
}

export function Questions({
  t,
  items = t.home.faq.items,
}: P & { items?: readonly (readonly [string, string])[] }) {
  const f = t.home.faq;
  return (
    <section id="faq" style={TOP}>
      <Head h={f.h} p={f.p} mb="16px" />
      <div style={{ padding: `0 ${PX} ${SEC}` }}>
        <Faq items={items} />
      </div>
    </section>
  );
}

/** The blue closing block: pick a product to try, or book a call. */
export function End({ t, only }: P & { only?: "academy" | "courses" }) {
  const e = t.home.end;
  const faces = [0, 3, 1, 5, 4, 2] as const;
  return (
    <section id="start" style={u("bg:blue c:white hid")}>
      <div style={u("tc", { ...WR, padding: `${SEC} ${PX}` })}>
        <div style={u("flex jc")} aria-hidden="true">
          {faces.map((n) => (
            <img
              key={n}
              src={im(`av${n}.webp`)}
              alt=""
              loading="lazy"
              style={u("pill", {
                width: "clamp(54px, 6vw, 84px)",
                height: "auto",
                aspectRatio: "1",
                border: "4px solid #fff",
                marginInline: -7,
              })}
            />
          ))}
        </div>
        <h2
          style={{
            ...H2,
            marginTop: 26,
            fontSize: "clamp(36px, 4.6vw, 64px)",
          }}
        >
          <Rich text={e.h} />
        </h2>
        <p
          style={u("m mt12", {
            marginInline: "auto",
            ...SUB,
            maxWidth: "50ch",
          })}
        >
          {e.p}
        </p>
        <div style={u("flex wrap jc g12 mt28")}>
          {only !== "courses" && (
            <Pb href={GO.trialAcademy} hover="ink">
              {e.academy}
            </Pb>
          )}
          {only !== "academy" && (
            <Pb
              href={GO.trialCourses}
              dark={only === "courses"}
              hover="ink"
              style={only === "courses" ? undefined : { borderColor: "#fff" }}
            >
              {e.courses}
            </Pb>
          )}
        </div>
        <p style={u("m mt20 fs16")}>
          <Link
            href={only === "courses" ? GO.book + "?product=courses" : GO.book}
            className="lnk-w"
            style={{ textUnderlineOffset: 5 }}
          >
            {e.book}
          </Link>
        </p>
      </div>
    </section>
  );
}
