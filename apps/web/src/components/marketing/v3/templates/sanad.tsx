/* eslint-disable @next/next/no-img-element */
import type { CSSProperties } from "react";
import { Faq, im } from "../kit";
import { C, KUFI, u } from "../u";
import { TW } from "./shared-style";
import { SlotPicker } from "./slot-picker";

const { gr: G, gr2: G2, sand: SA, gold: GO } = C;
const LINE = "1px solid #D8CBAE";
const TEXT = "#4A4A3C";
const QUIET = "#5C5A45";
const PAD = "clamp(56px, 7vw, 100px)";
const H: CSSProperties = {
  fontFamily: KUFI,
  fontSize: "clamp(34px, 4vw, 54px)",
  lineHeight: 1.4,
  color: G,
};

const PATHS = [
  [
    "تأسيس القراءة",
    "للأطفال ولمن يبدأ من الصفر. من الحرف إلى الكلمة إلى السطر.",
    [
      ["الحصة", "30 دقيقة"],
      ["في الأسبوع", "ثلاث حصص"],
      ["الشهر", "700 ج.م"],
    ],
  ],
  [
    "التجويد التطبيقي",
    "لمن يقرأ ويريد أن يصحّح. الحكم يُشرح مرة، ثم نطبّقه على ما تقرأ.",
    [
      ["الحصة", "45 دقيقة"],
      ["في الأسبوع", "حصتان"],
      ["الشهر", "800 ج.م"],
    ],
  ],
  [
    "الحفظ والمراجعة",
    "جديد كل حصة، ومراجعة ثابتة حتى لا يضيع ما حفظته.",
    [
      ["الحصة", "45 دقيقة"],
      ["في الأسبوع", "ثلاث حصص"],
      ["الشهر", "1,100 ج.م"],
    ],
  ],
] as const;

const LOG_HEADS = ["الجديد", "المراجعة", "ملاحظة المعلمة"] as const;
const LOG = [
  [
    "الاثنين 21 ديسمبر",
    "سورة المُلك، من 1 إلى 5",
    "سورة القلم كاملة",
    "تحتاج تكرارًا قبل الحصة القادمة",
  ],
  [
    "السبت 19 ديسمبر",
    "سورة القلم، من 44 إلى آخرها",
    "سورة الحاقة",
    "أتقنت، ننتقل",
  ],
  [
    "الأربعاء 16 ديسمبر",
    "سورة القلم، من 34 إلى 43",
    "سورة المعارج",
    "ثلاثة أخطاء، صُحّحت في الحصة",
  ],
] as const;
const LOG_COLUMNS = "1fr 1.4fr 1.2fr 1.4fr";

/** The eight-pointed star lattice, as a repeating line drawing. */
function Khatim({
  size,
  stroke,
  width,
  opacity,
}: {
  size: number;
  stroke: string;
  width: number;
  opacity: number;
}) {
  const a = size / 2;
  const q = size * 0.3;
  const r = q * Math.SQRT2;
  const n = (v: number) => Number(v.toFixed(1));
  const d =
    `M${a - q} ${a - q}H${a + q}V${a + q}H${a - q}Z` +
    `M${a} ${n(a - r)}L${n(a + r)} ${a}L${a} ${n(a + r)}L${n(a - r)} ${a}Z` +
    `M${a} 0V${n(a - r)}M${a} ${size}V${n(a + r)}M0 ${a}H${n(a - r)}M${size} ${a}H${n(a + r)}` +
    `M0 0L${a - q} ${a - q}M${size} 0L${a + q} ${a - q}M0 ${size}L${a - q} ${a + q}M${size} ${size}L${a + q} ${a + q}`;
  return (
    <svg
      aria-hidden="true"
      width="100%"
      height="100%"
      style={{ position: "absolute", inset: 0, opacity }}
    >
      <defs>
        <pattern
          id="khatim"
          width={size}
          height={size}
          patternUnits="userSpaceOnUse"
        >
          <path d={d} fill="none" stroke={stroke} strokeWidth={width} />
        </pattern>
      </defs>
      <rect width="100%" height="100%" fill="url(#khatim)" />
    </svg>
  );
}

/** «سند»: a Quran teacher who takes students one to one. */
export function Sanad() {
  return (
    <>
      <section style={u("rel hid c:white", { background: G })}>
        <img
          src={im("court.webp")}
          alt=""
          style={u("abs cover full hfull", {
            inset: 0,
            objectPosition: "50% 60%",
          })}
        />
        <div
          style={u("fill", {
            background:
              "linear-gradient(270deg, rgba(10,43,37,.95), rgba(10,43,37,.8) 48%, rgba(10,43,37,.3))",
          })}
        />
        <div style={u("rel")}>
          <header style={u("flex jb ac py22", TW)}>
            <span style={u("fw7 fs30 lh1.2", { fontFamily: KUFI })}>سند</span>
            <nav className="wide-only" style={u("flex g28 fs16 fw6")}>
              <a href="#paths" style={u("nd")}>
                المسارات
              </a>
              <a href="#slots" style={u("nd")}>
                المواعيد
              </a>
              <a href="#log" style={u("nd")}>
                دفتر الطالب
              </a>
              <a href="#faq" style={u("nd")}>
                أسئلة
              </a>
            </nav>
            <a
              href="#slots"
              style={u("r8 px20 py11 fw6 nd", { border: "1px solid " + GO })}
            >
              دخول الطالب
            </a>
          </header>
          <div
            className="stack"
            style={u("flex ac jb g48", {
              ...TW,
              paddingBlock: "clamp(40px, 5vw, 76px) clamp(64px, 8vw, 120px)",
            })}
          >
            <div style={{ flex: "1.3 1 0" }}>
              <h1
                style={u("m fw7", {
                  fontFamily: KUFI,
                  fontSize: "clamp(44px, 5.8vw, 84px)",
                  lineHeight: 1.35,
                  textWrap: "balance",
                })}
              >
                اقرأ على معلمة تسمعك حرفًا حرفًا
              </h1>
              <p
                style={u("m mt16 fs20 lh1.8", {
                  maxWidth: "40ch",
                  color: "#D5E3DC",
                })}
              >
                حصص فردية للكبار والأطفال مع أ. مريم عبد الله، صوتًا وصورة، في
                موعد ثابت تختاره.
              </p>
              <a
                href="#slots"
                style={u("iblock mt28 r8 px28 py15 fw7 fs18 nd", {
                  background: GO,
                  color: G2,
                })}
              >
                احجز حصة تجريبية
              </a>
            </div>
            <div className="wide-only" style={u("none")}>
              <div style={{ width: 400, height: 480 }} />
            </div>
          </div>
        </div>
      </section>

      <div style={u("full", { background: SA })}>
        <section id="paths" style={{ ...TW, paddingBlock: PAD }}>
          <h2 style={u("m mb28 fw7", H)}>من أين تبدأ؟</h2>
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))",
              borderInlineEnd: LINE,
              borderBlock: LINE,
            }}
          >
            {PATHS.map(([title, body, facts]) => (
              <article
                key={title}
                style={u("p32 col bb", { borderInlineStart: LINE })}
              >
                <h3
                  style={u("m fs30 fw7 lh1.4", { fontFamily: KUFI, color: G })}
                >
                  {title}
                </h3>
                <p
                  style={u("m mt8 fs17 lh1.8", { color: TEXT, minHeight: 92 })}
                >
                  {body}
                </p>
                <dl style={u("m mt16 fs16 col g8")}>
                  {facts.map(([label, value]) => (
                    <div
                      key={label}
                      style={u("flex jb py8", { borderTop: LINE })}
                    >
                      <dt style={{ color: QUIET }}>{label}</dt>
                      <dd style={u("m fw6")}>{value}</dd>
                    </div>
                  ))}
                </dl>
              </article>
            ))}
          </div>
        </section>
      </div>

      <section id="slots" style={u("c:white", { background: G2 })}>
        <SlotPicker />
      </section>

      <div style={{ background: SA }}>
        <section style={{ ...TW, paddingTop: PAD }}>
          <div className="stack" style={u("flex g48 ac")}>
            <img
              src={im("rehal.webp")}
              alt="كتاب على حامل خشبي بجوار نافذة"
              loading="lazy"
              style={u("block cover full", {
                flex: "1.25 1 0",
                minWidth: 0,
                aspectRatio: "4/3",
                borderRadius: 10,
              })}
            />
            <div style={{ flex: "1 1 0" }}>
              <img
                src={im("pt0.webp")}
                alt="أ. مريم عبد الله"
                loading="lazy"
                style={u("block cover pill", { width: 96, height: 96 })}
              />
              <h2
                style={u("m mt16 fw7", {
                  fontFamily: KUFI,
                  fontSize: "clamp(32px, 3.6vw, 48px)",
                  lineHeight: 1.45,
                  color: G,
                })}
              >
                أ. مريم عبد الله
              </h2>
              <p
                style={u("m mt8 fs18 lh1.9", { color: TEXT, maxWidth: "44ch" })}
              >
                تُدرّس التلاوة منذ عشر سنوات. تسمعك أولًا، ثم تختار معك نقطة
                البداية، ولا تنتقل قبل أن تُتقن ما قبلها.
              </p>
            </div>
          </div>
        </section>

        <section id="log" style={{ ...TW, paddingBlock: PAD }}>
          <h2 style={u("m fw7", H)}>دفتر الطالب</h2>
          <p
            style={u("m mt4 mb24 fs18 lh1.8", {
              maxWidth: "56ch",
              color: TEXT,
            })}
          >
            بعد كل حصة تكتب المعلمة ما قُرئ وما يُراجع. تفتحه من هاتفك في أي
            وقت.
          </p>
          <div
            className="wide-only"
            style={u("grid g20 pb10 fs15", {
              gridTemplateColumns: LOG_COLUMNS,
              color: QUIET,
            })}
          >
            <span>الحصة</span>
            {LOG_HEADS.map((head) => (
              <span key={head}>{head}</span>
            ))}
          </div>
          {LOG.map(([day, ...cells]) => (
            <div
              key={day}
              className="row-lg"
              style={u("grid g20 py18 fs17", {
                gridTemplateColumns: LOG_COLUMNS,
                borderTop: LINE,
              })}
            >
              <span style={u("fw6")}>{day}</span>
              {cells.map((cell, i) => (
                <span key={cell} className="sm-full">
                  <span
                    className="small-only"
                    style={u("fs14", { color: QUIET })}
                  >
                    {LOG_HEADS[i]}:{" "}
                  </span>
                  {cell}
                </span>
              ))}
            </div>
          ))}
        </section>

        <section id="faq" style={{ ...TW, paddingBottom: PAD }}>
          <h2 style={u("m mb12 fw7", H)}>أسئلة تتكرر</h2>
          <Faq
            family={KUFI}
            size={26}
            line="#D8CBAE"
            items={[
              [
                "هل يصلح لطفل في الخامسة؟",
                "نعم، بحصص من 30 دقيقة، ويفضّل أن يجلس معه أحد الوالدين في أول أسبوعين.",
              ],
              [
                "ماذا لو اعتذرت عن حصة؟",
                "اعتذر قبلها بأربع ساعات وتُحفظ لك، ونتفق على موعد بديل.",
              ],
              ["كيف أدفع؟", "بالبطاقة، أو تحوّل وترفع صورة الإيصال من صفحتك."],
            ]}
          />
        </section>
      </div>

      <footer id="book" style={u("rel hid c:white tc", { background: G })}>
        <Khatim size={120} stroke={GO} width={1.1} opacity={0.3} />
        <div style={u("rel py56 px24")}>
          <div
            style={u("fw7", {
              fontFamily: KUFI,
              fontSize: "clamp(34px, 4vw, 54px)",
              lineHeight: 1.5,
            })}
          >
            الحصة الأولى بدون رسوم
          </div>
          <a
            href="#slots"
            style={u("iblock mt16 r8 px28 py15 fw7 fs18 nd", {
              background: GO,
              color: G2,
            })}
          >
            اختر الموعد
          </a>
        </div>
      </footer>
    </>
  );
}
