/* eslint-disable @next/next/no-img-element */
import type { CSSProperties, ReactNode } from "react";
import type { SiteCopy } from "@/content/marketing/v3/types";
import { Face, Ic, im, type IconName } from "./kit";
import { ALEX, C, KUFI, RUB, u } from "./u";

/**
 * The phones of the design: 280 × 600 drawings of the product and of the three site templates.
 *
 * The two product phones follow the page's language. The three template phones do not: they are
 * pictures of Arabic sites, so they stay Arabic and right to left on the English page too.
 */

const K = C.ink;

export function Tag({
  tone = "ok",
  children,
}: {
  tone?: "ok" | "warn" | "red" | "b" | "g";
  children: ReactNode;
}) {
  const [fg, bg] = {
    ok: [C.ok, C.okb],
    warn: [C.warn, C.warnb],
    red: [C.red, C.redb],
    b: [C.deep, C.b1],
    g: [C.mut, C.plate],
  }[tone];
  return (
    <span
      style={u("iblock pill nw fs12 fw6 px10 lh2", {
        color: fg,
        background: bg,
      })}
    >
      {children}
    </span>
  );
}

/** An amount with its small currency mark. */
export function Money({ n, currency }: { n: string; currency: string }) {
  return (
    <>
      <span style={u("num nw")}>{n}</span>{" "}
      <span style={{ fontSize: ".62em", fontWeight: 600, opacity: 0.75 }}>
        {currency}
      </span>
    </>
  );
}

function Phone({
  bg = "#fff",
  style,
  arabic = false,
  children,
}: {
  bg?: string;
  style?: CSSProperties;
  arabic?: boolean;
  children: ReactNode;
}) {
  return (
    <div
      {...(arabic ? { dir: "rtl", lang: "ar" } : {})}
      style={u("rel hid bb none w280 h600 r38", {
        background: bg,
        border: "1px solid #CBD2DF",
        ...style,
      })}
    >
      {children}
    </div>
  );
}

function StatusBar({ c = K }: { c?: string }) {
  return (
    <div
      dir="ltr"
      style={u("flex jb ac px22 pt12 fs12 fw6", { color: c })}
      aria-hidden="true"
    >
      <span>9:41</span>
      <span style={u("flex g4 ac")}>
        <svg width="34" height="11" viewBox="0 0 34 11" fill={c}>
          <path d="M0 8h2.500v3H0zM4 5.500h2.500V11H4zM8 3h2.500v8H8zM12 0h2.500v11H12z" />
          <rect
            x="19.500"
            y=".5"
            width="12"
            height="10"
            rx="3"
            fill="none"
            stroke={c}
          />
          <rect x="21.500" y="2.500" width="7" height="6" rx="1.200" />
        </svg>
      </span>
    </div>
  );
}

export function ParentPhone({ t }: { t: SiteCopy }) {
  const p = t.phones.parent;
  return (
    <Phone>
      <StatusBar />
      <div style={u("px16 pt14 col g12")}>
        <div style={u("flex jb ac")}>
          <div>
            <div style={u("fs12 c:mut lh1.3")}>{t.phones.academy}</div>
            <div style={u("fh fs22 fw8 lh1.3")}>{p.hello}</div>
          </div>
          <Face n={5} s={42} />
        </div>
        <div style={u("flex g6 fs13 fw6")}>
          <span style={u("pill px14 py5 bg:ink c:white")}>{p.kids[0]}</span>
          <span style={u("pill px14 py5 bd:line")}>{p.kids[1]}</span>
        </div>
        <div style={u("r20 bg:blue c:white p16")}>
          <div style={u("flex jb ac fs13")}>
            <span>{p.next}</span>
            <span>{p.teacher}</span>
          </div>
          <div style={u("fh fs28 fw8 lh1.25 mt4")}>{p.when}</div>
          <div style={u("mt12 r12 bg:white c:ink fw6 fs14 tc py9")}>
            {p.enter}
          </div>
        </div>
        <div style={u("r18 bd:line p14")}>
          <div style={u("flex jb ab")}>
            <span style={u("fw6 fs14")}>{p.pack}</span>
            <span style={u("fs13 c:mut")}>{p.left}</span>
          </div>
          <div style={u("flex g4 mt10")}>
            {Array.from({ length: 8 }, (_, i) => (
              <span
                key={i}
                style={u("f1 h8 r4", {
                  background: i < 3 ? C.blue : "#DCE2EE",
                })}
              />
            ))}
          </div>
        </div>
        <div style={u("r18 bd:line p14")}>
          <div style={u("flex jb ac")}>
            <span style={u("fw6 fs14")}>{p.report}</span>
            <Tag>{p.came}</Tag>
          </div>
          <p style={u("m mt6 fs13 c:mut lh1.6")}>{p.note}</p>
        </div>
        <div style={u("r18 bg:warnb p14 flex jb ac")}>
          <div>
            <div style={u("fs12 c:warn lh1.4")}>{p.bill}</div>
            <div style={u("fh fs22 fw8 lh1.2")}>
              <Money n="1,200" currency={t.currency} />
            </div>
          </div>
          <span style={u("pill bg:ink c:white fs13 fw6 px14 py8")}>
            {p.upload}
          </span>
        </div>
      </div>
    </Phone>
  );
}

export function TeacherPhone({ t }: { t: SiteCopy }) {
  const p = t.phones.teacher;
  return (
    <Phone>
      <StatusBar />
      <div style={u("px16 pt14 col g12")}>
        <div style={u("flex jb ac")}>
          <div>
            <div style={u("fs12 c:mut lh1.3")}>{t.phones.academy}</div>
            <div style={u("fh fs22 fw8 lh1.3")}>{p.title}</div>
          </div>
          <Face n={0} s={42} />
        </div>
        <div style={u("r20 bg:ink c:white p16")}>
          <div style={u("flex jb ac fs13")}>
            <span>{p.since}</span>
            <span style={u("iblock r4 sq8", { background: C.y })} />
          </div>
          <div style={u("fh fs28 fw8 lh1.25 mt4")}>{p.student}</div>
          <div style={u("fs13", { color: "#B4B9C6" })}>{p.level}</div>
          <div style={u("cols3 g6 mt14 fs13 fw6 tc")}>
            <span style={u("r10 bg:y c:ink py9")}>{p.marks[0]}</span>
            <span style={u("r10 py9", { background: "#2A2E3A" })}>
              {p.marks[1]}
            </span>
            <span style={u("r10 py9", { background: "#2A2E3A" })}>
              {p.marks[2]}
            </span>
          </div>
        </div>
        <div style={u("r18 bd:line px14 pt10 pb4")}>
          <div style={u("fs13 c:mut pb6")}>{p.count}</div>
          {p.rows.map(([time, who, state, tone]) => (
            <div
              key={time}
              style={u("flex ac g10 py10", {
                borderTop: "1px solid " + C.line,
              })}
            >
              <span dir="ltr" style={u("fh fs18 fw8 w42 num")}>
                {time}
              </span>
              <span style={u("f1 fs14 fw6")}>{who}</span>
              <Tag tone={tone}>{state}</Tag>
            </div>
          ))}
        </div>
        <div style={u("r18 bg:b1 p14 flex jb ac")}>
          <div>
            <div style={u("fs12 c:deep lh1.4")}>{p.pay}</div>
            <div style={u("fh fs24 fw8 lh1.2")}>
              <Money n="3,420" currency={t.currency} />
            </div>
          </div>
          <span style={u("fs13 c:deep fw6")}>{p.hours}</span>
        </div>
      </div>
    </Phone>
  );
}

/** The ضاد template (a language academy), on a phone. */
export function DadPhone() {
  return (
    <Phone arabic style={{ color: C.plum }}>
      <div style={u("fs12 fw6 tc c:white py9 px12", { background: C.tom })}>
        بدأ التسجيل لمجموعات يناير
      </div>
      <div style={u("flex jb ac px16 py12")}>
        <span style={u("fs17 fw7", { fontFamily: RUB })}>ضاد</span>
        <Ic n="menu" s={22} />
      </div>
      <div style={u("px16")}>
        <div style={u("fs36 fw8 lh1.18", { fontFamily: RUB, color: C.plum })}>
          اللغة تُتعلَّم
          <br />
          بالكلام
        </div>
        <p style={u("m mt10 fs14 lh1.6", { color: "#5B5366" })}>
          مجموعات من ستة طلاب، والمعلم يسمع كل واحد في كل حصة.
        </p>
        <div style={u("flex g8 mt14 fs14 fw6")}>
          <span style={u("r12 px16 py10 c:white", { background: C.tom })}>
            احجز مقعدك
          </span>
          <span style={u("r12 px16 py10", { border: "1px solid #CFC8D6" })}>
            حدد مستواك
          </span>
        </div>
      </div>
      <img
        src={im("class.webp")}
        alt=""
        style={u("block full cover mt20", { height: 150 })}
      />
      <div style={u("p16")}>
        <div style={u("fs18 fw7", { fontFamily: RUB })}>
          مجموعات تبدأ قريبًا
        </div>
        <div style={u("mt10 r14 p14 flex jb ac", { background: C.sky })}>
          <div>
            <div style={u("fw7 fs15")}>الإنجليزية A2</div>
            <div style={u("fs13", { color: "#3D4A63" })}>
              السبت والثلاثاء 7:00 م
            </div>
          </div>
          <span style={u("fw7 fs15")}>بقي مقعدان</span>
        </div>
      </div>
    </Phone>
  );
}

/** The سند template (a Quran teacher), on a phone. */
export function SanadPhone() {
  return (
    <Phone arabic bg={C.sand}>
      <div style={u("rel hid h318 c:white", { background: C.gr })}>
        <img
          src={im("court.webp")}
          alt=""
          style={u("abs cover", {
            inset: 0,
            width: "100%",
            height: "100%",
            objectPosition: "62% 50%",
          })}
        />
        <div
          style={u("fill", {
            background:
              "linear-gradient(180deg, rgba(10,43,37,.82), rgba(10,43,37,.66) 55%, rgba(10,43,37,.9))",
          })}
        />
        <div style={u("rel")}>
          <StatusBar c="#fff" />
          <div style={u("flex jb ac px16 pt12")}>
            <span style={u("fs18 fw7", { fontFamily: KUFI })}>سند</span>
            <Ic n="menu" s={22} />
          </div>
          <div style={u("px16 pt24 tc")}>
            <div style={u("fs33 fw7 lh1.35", { fontFamily: KUFI })}>
              اقرأ على معلمة
              <br />
              تسمعك حرفًا حرفًا
            </div>
            <p style={u("m mt8 fs14 lh1.6", { color: "#D5E3DC" })}>
              حصص فردية للكبار والأطفال.
            </p>
            <span
              style={u("iblock mt14 r8 px20 py10 fw7 fs14", {
                background: C.gold,
                color: C.gr2,
              })}
            >
              احجز حصة تجريبية
            </span>
          </div>
        </div>
      </div>
      <div style={u("px16 pt16 pb20 hfull", { background: C.sand })}>
        <div style={u("fs20 fw7", { fontFamily: KUFI, color: C.gr })}>
          من أين تبدأ؟
        </div>
        {[
          ["تأسيس القراءة", "لمن يبدأ من الحروف"],
          ["التجويد التطبيقي", "لمن يقرأ ويريد أن يصحّح"],
          ["الحفظ والمراجعة", "وِرد ثابت كل أسبوع"],
        ].map(([a, b]) => (
          <div
            key={a}
            style={u("flex jb ac py11", { borderBottom: "1px solid #D8CBAE" })}
          >
            <div>
              <div style={u("fw7 fs15", { color: C.gr })}>{a}</div>
              <div style={u("fs13", { color: "#5C5A45" })}>{b}</div>
            </div>
            <Ic n="back" s={18} c={C.gr} />
          </div>
        ))}
      </div>
    </Phone>
  );
}

/** The عدسة template (a trainer under his own name), on a phone. */
export function LensPhone() {
  return (
    <Phone arabic bg={C.blk}>
      <div style={u("rel h352 hid", { background: C.blk })}>
        <img
          src={im("lens.webp")}
          alt=""
          style={u("abs cover", {
            inset: 0,
            width: "100%",
            height: "100%",
            objectPosition: "27% 50%",
          })}
        />
        <div
          style={u("fill", {
            background:
              "linear-gradient(180deg, rgba(19,15,12,.55), rgba(19,15,12,0) 38%, rgba(19,15,12,.94))",
          })}
        />
        <div style={u("rel c:white")}>
          <StatusBar c="#fff" />
          <div style={u("flex jb ac px16 pt12")}>
            <span style={u("fs15 fw6", { fontFamily: ALEX })}>ياسين منير</span>
            <Ic n="menu" s={22} />
          </div>
        </div>
        <div style={u("abs bot18 px16 c:white", { insetInline: 0 })}>
          <div style={u("fs29 fw8 lh1.3", { fontFamily: ALEX })}>
            صوّر الضوء، لا الأشياء
          </div>
        </div>
      </div>
      <div style={u("px16 pt16 c:white", { background: C.blk, height: 300 })}>
        <p style={u("m fs14 lh1.6", { color: "#CFC5BC" })}>
          ثلاث دورات في التصوير، من أول إعداد في الكاميرا إلى صورة تُباع.
        </p>
        <span
          style={u("block tc mt12 r4 py11 fw6 fs15", {
            background: C.org,
            color: C.blk,
          })}
        >
          شاهد أول درس
        </span>
        <div style={u("mt16 flex g12 ac")}>
          <img
            src={im("ph1.webp")}
            alt=""
            style={u("cover r4 none", { width: 92, height: 62 })}
          />
          <div>
            <div style={u("fw6 fs14")}>أساسيات التصوير</div>
            <div style={u("fs13", { color: "#CFC5BC" })}>24 درسًا</div>
            <div style={u("fw7 fs15", { color: C.org })}>
              <Money n="950" currency="ج.م" />
            </div>
          </div>
        </div>
      </div>
    </Phone>
  );
}

/** A lesson player on a phone, as the templates show it. */
export function PlayerPhone({
  course,
  cover,
  unit,
  title,
  items,
  accent = C.org,
  watermark = "rgba(255,255,255,.85)",
}: {
  course: string;
  cover: string;
  unit: string;
  title: string;
  items: readonly (readonly [
    "ok" | "play" | "quiz" | "file" | "lock",
    string,
    string,
  ])[];
  accent?: string;
  watermark?: string;
}) {
  const look: Record<string, [string, string]> = {
    ok: [C.okb, C.ok],
    play: [C.ink, "#fff"],
    quiz: [C.b1, C.deep],
    file: [C.b1, C.deep],
    lock: [C.plate, C.mut],
  };
  return (
    <Phone arabic>
      <div style={u("c:white", { background: C.blk })}>
        <StatusBar c="#fff" />
        <div style={u("flex g10 ac px16 py12 fs13")}>
          <Ic n="back" s={18} />
          <span style={u("fw6")}>{course}</span>
        </div>
        <div style={u("rel h158 hid")}>
          <img src={im(cover)} alt="" style={u("cover full hfull")} />
          <span
            style={u("abs fs11 fw6", {
              insetInlineEnd: 26,
              top: 34,
              color: watermark,
            })}
          >
            سلمى أحمد
            <br />
            0100 ••• 4821
          </span>
          <span
            style={u("abs grid pc pill sq54 bg:white c:ink", {
              inset: 0,
              margin: "auto",
            })}
          >
            <Ic n="play" s={24} c={K} w={1.8} fill={K} />
          </span>
          <span
            style={u("abs h4", {
              insetInline: 0,
              bottom: 0,
              background: "rgba(255,255,255,.35)",
            })}
          >
            <span style={u("block h4", { width: "38%", background: accent })} />
          </span>
        </div>
      </div>
      <div style={u("p16 col g4")}>
        <div style={u("fs12 c:mut")}>{unit}</div>
        <div style={u("fh fs22 fw8 lh1.25")}>{title}</div>
        {items.map(([kind, text, length], i) => {
          const [bg, fg] = look[kind]!;
          return (
            <div
              key={text}
              style={u("flex ac g10 py11", {
                borderTop: "1px solid " + C.line,
                marginTop: i === 0 ? 10 : undefined,
              })}
            >
              <span
                style={u("grid pc pill sq26 none", {
                  background: bg,
                  color: fg,
                })}
              >
                <Ic n={kind as IconName} s={14} c={fg} w={2.4} />
              </span>
              <span style={u("f1 fs14" + (kind === "play" ? " fw7" : ""))}>
                {text}
              </span>
              <span style={u("fs12 c:mut num")}>{length}</span>
            </div>
          );
        })}
      </div>
    </Phone>
  );
}
