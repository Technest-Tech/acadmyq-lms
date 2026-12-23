/* eslint-disable @next/next/no-img-element */
import type { CSSProperties } from "react";
import { Faq, im } from "../kit";
import { PlayerPhone } from "../phones";
import { C, RUB, u } from "../u";
import { Egp } from "./shared";
import { TW } from "./shared-style";

const { tom: T, but: BU, sky: SK, plum: PL } = C;
const GREY = "#5B5366";
const PAD = "clamp(56px, 7vw, 104px)";
const H: CSSProperties = {
  fontFamily: RUB,
  fontSize: "clamp(32px, 4vw, 54px)",
  lineHeight: 1.2,
};

const LETTERS = [
  ["ض", T, "#fff"],
  ["A", SK, PL],
  ["ñ", BU, PL],
  ["Q", PL, "#fff"],
] as const;

const GROUPS = [
  [
    "A",
    "الإنجليزية",
    "من A1 إلى C1",
    "السبت والثلاثاء 7:00 م",
    "بقي مقعدان",
    1200,
    SK,
    PL,
  ],
  [
    "é",
    "الفرنسية",
    "من A1 إلى B2",
    "الأحد والأربعاء 6:00 م",
    "بقي 4 مقاعد",
    1350,
    BU,
    T,
  ],
  [
    "ü",
    "الألمانية",
    "من A1 إلى B1",
    "الاثنين والخميس 8:00 م",
    "بقي 3 مقاعد",
    1400,
    PL,
    BU,
  ],
  [
    "ض",
    "العربية لغير الناطقين",
    "أربعة مستويات",
    "الجمعة 4:00 م",
    "مجموعة جديدة",
    1100,
    T,
    "#fff",
  ],
] as const;

const HOUR = [
  [12, "تذكير", "كلمات الحصة الماضية", BU, PL],
  [
    33,
    "كلام",
    "كل طالب يتحدث ثماني دقائق على الأقل، والمعلم يدوّن الأخطاء",
    T,
    "#fff",
  ],
  [15, "تصحيح", "ثلاثة أخطاء لكل طالب، وواجب عليها", SK, PL],
] as const;

const TEACHERS = [
  [2, "رنا عادل", "الإنجليزية، تدرّس المحادثة منذ 2016"],
  [1, "مازن وهبة", "الفرنسية، عاش ست سنوات في ليون"],
  [5, "ليلى شكري", "الألمانية، تجهّز لاختبار Goethe"],
  [4, "باسم نصر", "العربية لغير الناطقين"],
] as const;

/** «ضاد»: a language academy that teaches in small groups. */
export function Dad() {
  return (
    <>
      <div style={u("tc c:white fw6 fs15 py10 px24", { background: T })}>
        بدأ التسجيل لمجموعات يناير. اختبار تحديد المستوى مجاني.
      </div>
      <header style={u("flex jb ac g16 py18", TW)}>
        <span style={u("fw9 fs28", { fontFamily: RUB })}>ضاد</span>
        <nav className="wide-only" style={u("flex g28 fs16 fw6")}>
          <a href="#langs" style={u("nd")}>
            اللغات
          </a>
          <a href="#hour" style={u("nd")}>
            كيف ندرّس
          </a>
          <a href="#teachers" style={u("nd")}>
            المعلمون
          </a>
          <a href="#faq" style={u("nd")}>
            أسئلة
          </a>
        </nav>
        <a
          href="#book"
          style={u("r12 px20 py11 c:white fw6 nd", { background: PL })}
        >
          دخول الطالب
        </a>
      </header>

      <section className="stack" style={u("flex", { alignItems: "stretch" })}>
        <div
          style={u("col jc", {
            flex: "1.1 1 0",
            minWidth: 0,
            padding:
              "clamp(32px, 5vw, 80px) max(24px, calc((100vw - 1200px) / 2 + 24px)) clamp(32px, 5vw, 80px) 48px",
          })}
        >
          <h1
            style={u("m fw9", {
              fontFamily: RUB,
              fontSize: "clamp(46px, 6.6vw, 98px)",
              lineHeight: 1.12,
              textWrap: "balance",
            })}
          >
            اللغة تُتعلَّم بالكلام
          </h1>
          <p style={u("m mt20 fs20 lh1.7", { maxWidth: "34ch", color: GREY })}>
            مجموعات من ستة طلاب، والمعلم يسمع كل واحد في كل حصة.
          </p>
          <div style={u("flex wrap g12 mt28")}>
            <a
              href="#langs"
              style={u("r12 px28 py15 c:white fw7 fs18 nd", { background: T })}
            >
              اختر مجموعتك
            </a>
            <a
              href="#hour"
              style={u("r12 px28 py15 fw7 fs18 nd", {
                border: "2px solid " + PL,
              })}
            >
              حدد مستواك
            </a>
          </div>
        </div>
        <div
          style={u("rel", {
            flex: "1 1 0",
            minWidth: 0,
            minHeight: "clamp(360px, 42vw, 640px)",
          })}
        >
          <img
            src={im("class.webp")}
            alt="مجموعة من خمسة طلاب يتحدثون حول طاولة"
            style={u("abs cover full hfull", {
              inset: 0,
              objectPosition: "40% 50%",
            })}
          />
          <div
            aria-hidden="true"
            style={u("abs", {
              insetInline: 0,
              bottom: 0,
              display: "grid",
              gridTemplateColumns: "repeat(4, 1fr)",
            })}
          >
            {LETTERS.map(([letter, background, color]) => (
              <span
                key={letter}
                style={u("grid pc", {
                  height: "clamp(72px, 8vw, 118px)",
                  background,
                  color,
                  font: `900 clamp(34px, 4vw, 58px)/1 ${RUB}`,
                })}
              >
                {letter}
              </span>
            ))}
          </div>
        </div>
      </section>

      <section id="langs" style={{ ...TW, paddingBlock: PAD }}>
        <h2 style={u("m mb24 fw9", H)}>مجموعات يناير</h2>
        {GROUPS.map(
          ([letter, name, level, when, seats, price, background, color]) => (
            <div
              key={letter}
              className="row-lg"
              style={u("grid ac g24 py16", {
                gridTemplateColumns: "auto 1.4fr 1.4fr 1fr auto auto",
                borderTop: "2px solid " + PL,
              })}
            >
              <span
                aria-hidden="true"
                style={u("grid pc sq72", {
                  background,
                  color,
                  font: `900 44px/1 ${RUB}`,
                })}
              >
                {letter}
              </span>
              <span>
                <span style={u("block fw9 fs26 lh1.2", { fontFamily: RUB })}>
                  {name}
                </span>
                <span style={u("fs15", { color: GREY })}>{level}</span>
              </span>
              <span className="sm-full" style={u("fs17 fw5")}>
                {when}
              </span>
              <span className="sm-full" style={u("fs16 fw6", { color: T })}>
                {seats}
              </span>
              <span
                className="sm-full"
                style={u("fs22 fw7", { fontFamily: RUB })}
              >
                <Egp n={price} />
              </span>
              <a
                href="#book"
                className="sm-full"
                style={u("r12 px20 py11 c:white fw6 nd tc", { background: PL })}
              >
                احجز
              </a>
            </div>
          ),
        )}
        <div style={{ borderTop: "2px solid " + PL }} />
      </section>

      <section id="hour" style={{ ...TW, paddingBottom: PAD }}>
        <h2 style={u("m fw9", H)}>ستون دقيقة، أكثرها لك</h2>
        <p style={u("m mt10 mb24 fs18", { color: GREY })}>
          هكذا تمضي الحصة بالدقائق.
        </p>
        <div className="stack" style={u("flex")}>
          {HOUR.map(([minutes, title, body, background, color]) => (
            <div
              key={title}
              style={u("p20 bb col jb", {
                flex: minutes + " 1 0",
                minWidth: 0,
                minHeight: 190,
                background,
                color,
              })}
            >
              <span style={{ font: `900 clamp(34px, 4.6vw, 64px)/1 ${RUB}` }}>
                {minutes}
              </span>
              <span>
                <span style={u("block fw7 fs18")}>{title}</span>
                <span style={u("block fs15 lh1.5")}>{body}</span>
              </span>
            </div>
          ))}
        </div>
      </section>

      <section style={{ background: SK }}>
        <div className="stack" style={u("flex g48 ac", TW)}>
          <div style={u("f1 py56")}>
            <h2
              style={u("m fw9", {
                fontFamily: RUB,
                fontSize: "clamp(30px, 3.6vw, 48px)",
                lineHeight: 1.25,
              })}
            >
              فاتك جزء من الحصة؟ شاهده مرة أخرى
            </h2>
            <p style={u("m mt16 fs18 lh1.8", { maxWidth: "44ch" })}>
              كل حصة تُسجَّل وتُقسَّم إلى دروس قصيرة، ومعها كلمات اليوم واختبار
              من خمس دقائق.
            </p>
          </div>
          <div
            style={u("none hid", {
              height: 430,
              paddingTop: 48,
              alignSelf: "flex-end",
              marginInline: "auto",
            })}
          >
            <PlayerPhone
              course="الإنجليزية A2"
              cover="class.webp"
              unit="الأسبوع 4، الحصة 7"
              title="في المطار"
              accent={T}
              watermark="#fff"
              items={[
                ["ok", "كلمات السفر", "6:10"],
                ["play", "في المطار", "8:25"],
                ["quiz", "اختبار الحصة", "8 أسئلة"],
                ["file", "كلمات اليوم", "PDF"],
                ["lock", "في الفندق", "7:40"],
              ]}
            />
          </div>
        </div>
      </section>

      <section id="teachers" style={{ ...TW, paddingBlock: PAD }}>
        <h2 style={u("m mb28 fw9", H)}>من يدرّسك</h2>
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(230px, 1fr))",
            gap: "28px 20px",
          }}
        >
          {TEACHERS.map(([face, name, body]) => (
            <div key={name}>
              <img
                src={im(`pt${face}.webp`)}
                alt={name}
                loading="lazy"
                style={u("block full cover", { aspectRatio: "1/1" })}
              />
              <div style={u("fw7 fs20 mt14", { fontFamily: RUB })}>{name}</div>
              <div style={u("fs16 lh1.6", { color: GREY })}>{body}</div>
            </div>
          ))}
        </div>
      </section>

      <section id="faq" style={{ ...TW, paddingBottom: PAD }}>
        <h2 style={u("m mb12 fw9", H)}>قبل أن تحجز</h2>
        <Faq
          family={RUB}
          size={22}
          line="#CFC8D6"
          items={[
            [
              "كيف أعرف مستواي؟",
              "مكالمة من عشر دقائق مع معلم، بدون رسوم. بعدها نرشّح لك المجموعة المناسبة.",
            ],
            [
              "ماذا لو غبت عن حصة؟",
              "تجد تسجيل الحصة والواجب في حسابك، ويمكنك حضور نفس الدرس مع مجموعة أخرى.",
            ],
            ["هل الحصص مسجّلة؟", "نعم، وتبقى في حسابك حتى نهاية المستوى."],
          ]}
        />
      </section>

      <footer id="book" style={u("c:white", { background: PL })}>
        <div
          className="stack"
          style={u("flex jb ae g32", { ...TW, paddingBlock: 56 })}
        >
          <div>
            <div style={{ font: `900 clamp(64px, 10vw, 150px)/1 ${RUB}` }}>
              ضاد
            </div>
            <p style={u("m mt16 fs17", { color: "#CFC5DB" })}>
              حي النخيل، المنصورة. من السبت إلى الخميس.
            </p>
          </div>
          <a
            href="#langs"
            style={u("r12 px28 py16 fw7 fs19 nd tc", {
              background: BU,
              color: PL,
            })}
          >
            احجز مقعدك
          </a>
        </div>
      </footer>
    </>
  );
}
