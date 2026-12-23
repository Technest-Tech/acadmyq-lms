/* eslint-disable @next/next/no-img-element */
import type { CSSProperties } from "react";
import { Ic, im } from "../kit";
import { ALEX, C, u } from "../u";
import { Egp } from "./shared";
import { TW } from "./shared-style";

const { org: OR, blk: BK, bone: BO } = C;
const SOFT = "#CFC5BC";
const DIM = "#A89C92";
const BROWN = "#5E544C";
const PAD = "clamp(56px, 7vw, 104px)";
const H: CSSProperties = {
  fontFamily: ALEX,
  fontSize: "clamp(30px, 3.6vw, 48px)",
  lineHeight: 1.3,
};

const COURSES = [
  [
    "ph1",
    "أساسيات التصوير",
    "لمن اشترى كاميرا ولا يزال على الوضع التلقائي.",
    "24 درسًا، 3 ساعات و43 دقيقة",
    950,
  ],
  [
    "ph3",
    "تصوير المنتجات",
    "إضاءة على طاولة في بيتك، وصور تصلح لمتجر.",
    "16 درسًا، ساعتان ونصف",
    1250,
  ],
  [
    "ph5",
    "من الصورة إلى الفيديو",
    "حركة الكاميرا، والصوت، ومشهد من ثلاث لقطات.",
    "19 درسًا، 3 ساعات",
    1400,
  ],
] as const;

const SHOTS = [
  ["ph4", "قافلة على كثيب", "f/11", "1/250", "ISO 100"],
  ["ph2", "وجه بضوأين", "f/2", "1/160", "ISO 400"],
  ["ph0", "كاميرا على خلفية برتقالية", "f/8", "1/125", "ISO 100"],
] as const;

const UNITS: readonly (readonly [
  title: string,
  size: string,
  lessons: readonly (readonly [string, string])[],
])[] = [
  [
    "تعرّف على الكاميرا",
    "6 دروس، 48 دقيقة",
    [
      ["أجزاء الكاميرا", "6:20"],
      ["أول صورة صحيحة", "8:05"],
      ["كيف تمسكها", "5:40"],
    ],
  ],
  [
    "مثلث التعريض",
    "7 دروس، ساعة و10 دقائق",
    [
      ["سرعة الغالق", "7:12"],
      ["فتحة العدسة والعمق", "9:40"],
      ["حساسية الضوء ISO", "6:58"],
    ],
  ],
  [
    "الضوء",
    "6 دروس، ساعة و5 دقائق",
    [
      ["الضوء الطبيعي", "11:05"],
      ["مصدر ضوء واحد", "12:30"],
    ],
  ],
  [
    "من الصورة إلى البيع",
    "5 دروس، 40 دقيقة",
    [
      ["تسعير جلستك", "9:15"],
      ["ملف أعمالك", "8:20"],
    ],
  ],
];

/** «عدسة»: a trainer who sells recorded courses under their own name. */
export function Adasa() {
  return (
    <>
      <section
        style={u("rel hid c:white col", {
          background: BK,
          minHeight: "clamp(620px, 58vw, 860px)",
        })}
      >
        <img
          src={im("lens.webp")}
          alt="مصوّر يلتقط صورة وقت الغروب"
          style={u("abs cover full hfull", {
            inset: 0,
            objectPosition: "22% 40%",
          })}
        />
        <div
          style={u("fill", {
            background:
              "linear-gradient(180deg, rgba(19,15,12,.5), rgba(19,15,12,0) 30%, rgba(19,15,12,.1) 45%, rgba(19,15,12,.96))",
          })}
        />
        <header style={u("rel flex jb ac py22 full", TW)}>
          <span style={u("fw8 fs20", { fontFamily: ALEX })}>ياسين منير</span>
          <nav className="wide-only" style={u("flex g28 fs16 fw6")}>
            <a href="#courses" style={u("nd")}>
              الدورات
            </a>
            <a href="#inside" style={u("nd")}>
              المنهج
            </a>
            <a href="#about" style={u("nd")}>
              عني
            </a>
          </nav>
          <a
            href="#courses"
            style={u("r4 px20 py10 fw6 nd", {
              border: "1px solid rgba(255,255,255,.6)",
            })}
          >
            حسابي
          </a>
        </header>
        <div
          style={u("rel full", {
            ...TW,
            marginTop: "auto",
            paddingBottom: "clamp(36px, 4.6vw, 72px)",
          })}
        >
          <h1
            style={u("m fw8", {
              fontFamily: ALEX,
              fontSize: "clamp(42px, 7.2vw, 108px)",
              lineHeight: 1.22,
              textWrap: "balance",
            })}
          >
            صوّر الضوء، لا الأشياء
          </h1>
          <div className="stack" style={u("flex jb ae g24 mt12")}>
            <p
              style={u("m fs20 lh1.7", { maxWidth: "46ch", color: "#E4DAD0" })}
            >
              ثلاث دورات في التصوير، من أول إعداد في الكاميرا إلى صورة تُباع.
            </p>
            <a
              href="#inside"
              style={u("r4 px28 py15 fw7 fs18 nd nw flex ac jc g10", {
                background: OR,
                color: BK,
              })}
            >
              <Ic n="play" s={20} c={BK} w={1.8} fill={BK} />
              شاهد أول درس مجانًا
            </a>
          </div>
        </div>
      </section>

      <section id="courses" style={u("c:white", { background: BK })}>
        <div style={{ ...TW, paddingBlock: `clamp(40px, 5vw, 72px) ${PAD}` }}>
          <h2 style={u("m mb28 fw8", H)}>الدورات</h2>
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))",
              gap: "40px 24px",
            }}
          >
            {COURSES.map(([image, title, body, size, price]) => (
              <article key={title} style={u("col")}>
                <img
                  src={im(image + ".webp")}
                  alt=""
                  loading="lazy"
                  style={u("full cover block", { aspectRatio: "16/9" })}
                />
                <div style={u("flex jb ab g16 mt16")}>
                  <h3 style={u("m fs24 fw8 lh1.4", { fontFamily: ALEX })}>
                    {title}
                  </h3>
                  <span
                    style={u("fs22 fw7 nw", { fontFamily: ALEX, color: OR })}
                  >
                    <Egp n={price} />
                  </span>
                </div>
                <p style={u("m mt4 fs17 lh1.7", { color: SOFT })}>{body}</p>
                <p style={u("m mt4 fs15", { color: DIM })}>{size}</p>
              </article>
            ))}
          </div>
        </div>
      </section>

      <div style={{ background: BO }}>
        <section style={{ ...TW, paddingBlock: `${PAD} 0` }}>
          <h2 style={u("m mb24 fw8", H)}>كل صورة بأرقامها</h2>
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))",
              gap: 20,
            }}
          >
            {SHOTS.map(([image, alt, ...numbers]) => (
              <figure key={image} style={u("m")}>
                <img
                  src={im(image + ".webp")}
                  alt={alt}
                  loading="lazy"
                  style={u("full cover block", { aspectRatio: "16/9" })}
                />
                <figcaption
                  dir="ltr"
                  style={u("flex jb fs14 mt8", { color: BROWN })}
                >
                  {numbers.map((value) => (
                    <span key={value}>{value}</span>
                  ))}
                </figcaption>
              </figure>
            ))}
          </div>
        </section>

        <section
          id="inside"
          className="stack"
          style={u("flex g56", {
            ...TW,
            paddingBlock: PAD,
            alignItems: "flex-start",
          })}
        >
          <div style={{ flex: "1.5 1 0", minWidth: 0 }}>
            <h2 style={u("m mb12 fw8", H)}>داخل أساسيات التصوير</h2>
            {UNITS.map(([title, size, lessons], unit) => (
              <details
                key={title}
                open={unit === 0}
                style={{ borderBottom: "1px solid #D9CFC4" }}
              >
                <summary style={u("flex jb ac g16 py20")}>
                  <span style={u("fw8 fs21 lh1.4", { fontFamily: ALEX })}>
                    {title}
                  </span>
                  <span style={u("fs15 nw", { color: BROWN })}>{size}</span>
                </summary>
                <div style={u("pb16")}>
                  {lessons.map(([name, length], i) => {
                    const free = unit === 0 && i === 0;
                    return (
                      <div key={name} style={u("flex jb g12 py10 fs17")}>
                        <span style={u("flex ac g10")}>
                          <Ic n="play" s={18} c={free ? OR : "#8A7D72"} />
                          {name}
                        </span>
                        <span
                          style={u("num", { color: free ? "#A83B00" : BROWN })}
                        >
                          {free ? "شاهده مجانًا" : length}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </details>
            ))}
          </div>
          <aside
            id="pay"
            style={u("bb c:white", {
              flex: "1 1 0",
              minWidth: 0,
              background: BK,
            })}
          >
            <img
              src={im("ph1.webp")}
              alt="رحّالة أمام بحيرة وجبال"
              loading="lazy"
              style={u("full cover block", { aspectRatio: "16/9" })}
            />
            <div style={u("p24")}>
              <div style={u("fw8 fs44 lh1.2", { fontFamily: ALEX })}>
                <Egp n={950} />
              </div>
              <p style={u("m mt8 fs17 lh1.7", { color: SOFT })}>
                تدفع مرة وتشاهد متى شئت. معها أوراق الإعدادات واختبار بعد كل
                وحدة وشهادة تُراجَع برمز.
              </p>
              <a
                href="#pay"
                style={u("block tc mt20 r4 py15 fw7 fs18 nd", {
                  background: OR,
                  color: BK,
                })}
              >
                اشترك في الدورة
              </a>
              <p style={u("m mt12 fs15 tc", { color: DIM })}>
                بطاقة بنكية، أو تحويل وترفع الإيصال
              </p>
            </div>
          </aside>
        </section>
      </div>

      <section id="about" style={u("c:white", { background: BK })}>
        <div
          className="stack"
          style={u("flex g56 ac", { ...TW, paddingBlock: PAD })}
        >
          <img
            src={im("lens.webp")}
            alt="ياسين منير يصوّر"
            loading="lazy"
            style={u("cover block", {
              flex: "1.1 1 0",
              minWidth: 0,
              width: "100%",
              aspectRatio: "5/3",
              objectPosition: "8% 50%",
            })}
          />
          <div style={{ flex: "1 1 0" }}>
            <h2 style={u("m fw8", H)}>
              أصوّر منذ 11 سنة، وأشرح كما كنت أتمنى أن يُشرح لي
            </h2>
            <p style={u("m mt16 fs18 lh1.8", { color: SOFT })}>
              بدأت بكاميرا مستعملة وبلا معلم. في الدورات أختصر لك ما أخذ مني
              سنوات، وأراجع صورك بنفسي في الأسئلة تحت كل درس.
            </p>
          </div>
        </div>
      </section>

      <footer
        style={u("c:white", { background: BK, borderTop: "1px solid #3A312A" })}
      >
        <div style={u("flex wrap jb g16 py28 fs15", { ...TW, color: DIM })}>
          <span>ياسين منير، دورات تصوير</span>
          <span style={u("flex g20")}>
            <a href="#courses" style={u("nd")}>
              الدورات
            </a>
            <a href="#about" style={u("nd")}>
              تواصل
            </a>
          </span>
        </div>
      </footer>
    </>
  );
}
