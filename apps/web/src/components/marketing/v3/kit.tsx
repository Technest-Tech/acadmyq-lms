import type { CSSProperties, ReactNode } from "react";
import Link from "next/link";
import { C, FD, u } from "./u";

/** Where the design's images live. */
export const im = (name: string) => "/marketing/v3/" + name;
export const LOGO = "/logo.png";

export const LN = C.line;
export const PX = "clamp(20px, 2.4vw, 32px)";
export const SEC = "clamp(56px, 6.4vw, 92px)";
export const WR: CSSProperties = {
  maxWidth: 1288,
  margin: "0 auto",
  boxSizing: "border-box",
};
export const H2: CSSProperties = {
  margin: 0,
  fontFamily: FD,
  fontWeight: 700,
  fontSize: "clamp(31px, 3.7vw, 50px)",
  lineHeight: 1.26,
  textWrap: "balance",
  letterSpacing: "-.01em",
};
export const SUB: CSSProperties = {
  fontSize: "clamp(17px, 1.4vw, 19px)",
  lineHeight: 1.8,
};

/**
 * A line of copy with the design's two marks: `*word*` is the word the heading stretches (a
 * stylistic set of the heading face), and a line break in the text is a line break on the page.
 */
export function Rich({ text }: { text: string }) {
  return text.split("\n").map((line, row) => (
    <span key={row} style={{ display: "contents" }}>
      {row > 0 && <br />}
      {line.split("*").map((part, i) =>
        i % 2 ? (
          <span key={i} className="ks">
            {part}
          </span>
        ) : (
          part
        ),
      )}
    </span>
  ));
}

const PATHS = {
  home: "M4 11l8-7 8 7v9H4zM10 20v-6h4v6",
  cal: "M4 6h16v14H4zM4 10h16M8 3v5M16 3v5",
  users:
    "M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM2.500 20c0-3.600 2.900-6 6.500-6s6.500 2.400 6.500 6M16 4.500a3.500 3.500 0 0 1 0 6.500M18 14.500c2.200.8 3.500 2.800 3.500 5.500",
  rec: "M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6",
  wal: "M3 7h16a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM3 7l11-3v3M16.500 13.500h.01",
  chart: "M5 20V11M12 20V5M19 20v-6",
  book: "M4 5c3-1 6-.5 8 1.500C14 4.500 17 4 20 5v14c-3-1-6-.5-8 1.500C10 18.500 7 18 4 19zM12 6.500V20.500",
  cog: "M12 15.500a3.500 3.500 0 1 0 0-7 3.500 3.500 0 0 0 0 7zM12 3v2.500M12 18.500V21M3 12h2.500M18.500 12H21M5.600 5.600l1.800 1.800M16.600 16.600l1.800 1.800M5.600 18.400l1.800-1.800M16.600 7.400l1.800-1.800",
  bell: "M6 16V11a6 6 0 0 1 12 0v5l1.500 2h-15zM10 21h4",
  ok: "M5 12.500l4.500 4.500L19 7.500",
  play: "M8 5l11 7-11 7z",
  clock: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v5l3.500 2",
  lock: "M6 11h12v9H6zM9 11V8a3 3 0 0 1 6 0v3",
  globe:
    "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18",
  img: "M4 5h16v14H4zM4 16l5-5 4 4 3-3 4 4",
  file: "M6 3h8l4 4v14H6zM14 3v4h4M9 12h6M9 16h6",
  quiz: "M4 5h16v12H9l-5 4zM9.500 9.500a2.500 2.500 0 1 1 3.200 2.400c-.5.2-.7.5-.7 1.100M12 14.800h.01",
  plus: "M12 5v14M5 12h14",
  star: "M12 4l2.400 5.200 5.600.6-4.200 3.800 1.200 5.600-5-2.900-5 2.900 1.200-5.600L4 9.800l5.600-.6z",
  search: "M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM16.500 16.500L21 21",
  grip: "M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01",
  eye: "M2.500 12s3.500-6 9.500-6 9.500 6 9.500 6-3.500 6-9.500 6-9.500-6-9.500-6zM12 14.500a2.500 2.500 0 1 0 0-5 2.500 2.500 0 0 0 0 5z",
  card: "M3 6h18v12H3zM3 10h18M6.500 15h4",
  msg: "M4 5h16v12H10l-5 4v-4H4z",
  down: "M7 10l5 5 5-5",
  up: "M12 19V6M6 11l6-6 6 6",
  menu: "M4 7h16M4 12h16M4 17h16",
  award:
    "M12 14a5 5 0 1 0 0-10 5 5 0 0 0 0 10zM9 13l-1.500 8 4.500-2.500 4.500 2.500L15 13",
  cam: "M4 8h4l2-3h4l2 3h4v11H4zM12 16.500a3.500 3.500 0 1 0 0-7 3.500 3.500 0 0 0 0 7z",
  pin: "M12 21s7-6.200 7-11.500a7 7 0 0 0-14 0C5 14.800 12 21 12 21zM12 12a2.500 2.500 0 1 0 0-5 2.500 2.500 0 0 0 0 5z",
  ext: "M7 17L17 7M9 7h8v8",
  back: "M14 6l-6 6 6 6",
  tick: "M5 12.500l4.500 4.500L19 7.500",
} as const;
export type IconName = keyof typeof PATHS;

export function Ic({
  n,
  s = 20,
  c = "currentColor",
  w = 1.8,
  fill = "none",
  flip = false,
}: {
  n: IconName;
  s?: number;
  c?: string;
  w?: number;
  fill?: string;
  /** Mirror a directional glyph, for the left-to-right page. */
  flip?: boolean;
}) {
  return (
    <svg
      aria-hidden="true"
      width={s}
      height={s}
      viewBox="0 0 24 24"
      fill={fill}
      stroke={c}
      strokeWidth={w}
      strokeLinecap="round"
      strokeLinejoin="round"
      style={{ flex: "none", transform: flip ? "scaleX(-1)" : undefined }}
    >
      <path d={PATHS[n]} />
    </svg>
  );
}

/** The arrow of a link that leaves the section: up and towards the reading direction's end. */
export function Up({ ar }: { ar: boolean }) {
  return (
    <span
      aria-hidden="true"
      style={u("iblock lh1", { transform: ar ? "scaleX(-1)" : undefined })}
    >
      <Ic n="ext" s={18} />
    </span>
  );
}

const MARKS: Record<string, [path: string, colour: string]> = {
  visa: [
    "M9.112 8.262L5.97 15.758H3.92L2.374 9.775c-.094-.368-.175-.503-.461-.658C1.447 8.864.677 8.627 0 8.479l.046-.217h3.3a.904.904 0 01.894.764l.817 4.338 2.018-5.102zm8.033 5.049c.008-1.979-2.736-2.088-2.717-2.972.006-.269.262-.555.822-.628a3.66 3.66 0 011.913.336l.34-1.59a5.207 5.207 0 00-1.814-.333c-1.917 0-3.266 1.02-3.278 2.479-.012 1.079.963 1.68 1.698 2.04.756.367 1.01.603 1.006.931-.005.504-.602.725-1.16.734-.975.015-1.54-.263-1.992-.473l-.351 1.642c.453.208 1.289.39 2.156.398 2.037 0 3.37-1.006 3.377-2.564m5.061 2.447H24l-1.565-7.496h-1.656a.883.883 0 00-.826.55l-2.909 6.946h2.036l.405-1.12h2.488zm-2.163-2.656l1.02-2.815.588 2.815zm-8.16-4.84l-1.603 7.496H8.34l1.605-7.496z",
    "#1A1F71",
  ],
  vodafone: [
    "M12 0A12 12 0 0 0 0 12A12 12 0 0 0 12 24A12 12 0 0 0 24 12A12 12 0 0 0 12 0M16.25 1.12C16.57 1.12 16.9 1.15 17.11 1.22C14.94 1.67 13.21 3.69 13.22 6C13.22 6.05 13.22 6.11 13.23 6.17C16.87 7.06 18.5 9.25 18.5 12.28C18.54 15.31 16.14 18.64 12.09 18.65C8.82 18.66 5.41 15.86 5.39 11.37C5.38 8.4 7 5.54 9.04 3.85C11.04 2.19 13.77 1.13 16.25 1.12Z",
    "#E60000",
  ],
  orange: ["M0 0h24v24H0V0Zm3.43 20.572h17.143v-3.429H3.43v3.429Z", "#FF7900"],
  whatsapp: [
    "M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413Z",
    "#25D366",
  ],
  googlemeet: [
    "M5.53 2.13 0 7.75h5.53zm.398 0v5.62h7.608v3.65l5.47-4.45c-.014-1.22.031-2.25-.025-3.46-.148-1.09-1.287-1.47-2.236-1.36zM23.1 4.32c-.802.295-1.358.995-2.047 1.49-2.506 2.05-4.982 4.12-7.468 6.19 3.025 2.59 6.04 5.18 9.065 7.76 1.218.671 1.428-.814 1.328-1.64v-13a.828.828 0 0 0-.877-.825zM.038 8.15v7.7h5.53v-7.7zm13.577 8.1H6.008v5.62c3.864-.006 7.737.011 11.58-.009 1.02-.07 1.618-1.12 1.468-2.07v-2.51l-5.47-4.68v3.65zm-13.577 0c.02 1.44-.041 2.88.033 4.31.162.948 1.158 1.43 2.047 1.31h3.464v-5.62z",
    "#00897B",
  ],
  zoom: [
    "M5.033 14.649H.743a.74.74 0 0 1-.686-.458.74.74 0 0 1 .16-.808L3.19 10.41H1.06A1.06 1.06 0 0 1 0 9.35h3.957c.301 0 .57.18.686.458a.74.74 0 0 1-.161.808L1.51 13.59h2.464c.585 0 1.06.475 1.06 1.06zM24 11.338c0-1.14-.927-2.066-2.066-2.066-.61 0-1.158.265-1.537.686a2.061 2.061 0 0 0-1.536-.686c-1.14 0-2.066.926-2.066 2.066v3.311a1.06 1.06 0 0 0 1.06-1.06v-2.251a1.004 1.004 0 0 1 2.013 0v2.251c0 .586.474 1.06 1.06 1.06v-3.311a1.004 1.004 0 0 1 2.012 0v2.251c0 .586.475 1.06 1.06 1.06zM16.265 12a2.728 2.728 0 1 1-5.457 0 2.728 2.728 0 0 1 5.457 0zm-1.06 0a1.669 1.669 0 1 0-3.338 0 1.669 1.669 0 0 0 3.338 0zm-4.82 0a2.728 2.728 0 1 1-5.458 0 2.728 2.728 0 0 1 5.457 0zm-1.06 0a1.669 1.669 0 1 0-3.338 0 1.669 1.669 0 0 0 3.338 0z",
    "#0B5CFF",
  ],
};
const WIDE: Record<string, string> = {
  visa: "0 7.500 24 9",
  zoom: "0 8.300 24 7.400",
};
export type MarkName =
  | "visa"
  | "mc"
  | "vodafone"
  | "orange"
  | "insta"
  | "bank"
  | "whatsapp"
  | "googlemeet"
  | "zoom";

/** A payment or meeting brand, at the height the design gives it. */
export function Lg({
  n,
  s = 32,
  label,
}: {
  n: MarkName;
  s?: number;
  label: string;
}) {
  if (n === "mc")
    return (
      <svg
        role="img"
        aria-label={label}
        width={Math.round(s * 1.5)}
        height={s}
        viewBox="0 0 48 32"
      >
        <circle cx="17" cy="16" r="13" fill="#EB001B" />
        <circle cx="31" cy="16" r="13" fill="#F79E1B" />
        <path
          d="M24 5.050a13 13 0 0 1 0 21.900a13 13 0 0 1 0-21.900z"
          fill="#FF5F00"
        />
      </svg>
    );
  if (n === "insta")
    return (
      <span
        dir="ltr"
        role="img"
        aria-label={label}
        style={u("fw7 nw", {
          fontSize: Math.round(s * 0.62),
          letterSpacing: "-.03em",
          color: "#4B1C78",
        })}
      >
        Insta<span style={{ color: "#D9480F" }}>Pay</span>
      </span>
    );
  if (n === "bank")
    return (
      <span
        role="img"
        aria-label={label}
        style={u("iblock lh1", { height: s })}
      >
        <svg
          width={s}
          height={s}
          viewBox="0 0 24 24"
          fill="none"
          stroke={C.ink}
          strokeWidth="1.6"
          strokeLinejoin="round"
          strokeLinecap="round"
        >
          <path d="M3 9.500L12 4l9 5.500zM5 10v8M10 10v8M14 10v8M19 10v8M3 20.500h18" />
        </svg>
      </span>
    );
  const [d, colour] = MARKS[n]!;
  const wide = WIDE[n];
  return (
    <svg
      role="img"
      aria-label={label}
      width={Math.round(s * (wide ? 1.9 : 1))}
      height={wide ? Math.round(s * 0.72) : s}
      viewBox={wide ?? "0 0 24 24"}
      fill={colour}
    >
      <path d={d} />
    </svg>
  );
}

/** The pill button: dark, or white with a hairline. */
export function Pb({
  href,
  dark = true,
  style,
  external = false,
  hover,
  children,
}: {
  href: string;
  dark?: boolean;
  style?: CSSProperties;
  external?: boolean;
  /** On the blue ground a dark button must not turn blue under the pointer: it deepens instead. */
  hover?: "ink";
  children: ReactNode;
}) {
  const look = u(
    "iblock pill nd fw5 nw tc " + (dark ? "bg:ink c:white" : "bg:white c:ink"),
    {
      padding: "13px 26px",
      fontSize: 17,
      border: "1px solid " + (dark ? C.ink : "#D2D4DA"),
      ...style,
    },
  );
  const cls = dark ? (hover === "ink" ? "pk" : "pd") : "pl";
  if (external)
    return (
      <a
        href={href}
        className={cls}
        style={look}
        target="_blank"
        rel="noopener noreferrer"
      >
        {children}
      </a>
    );
  if (href.startsWith("#"))
    return (
      <a href={href} className={cls} style={look}>
        {children}
      </a>
    );
  return (
    <Link href={href} className={cls} style={look}>
      {children}
    </Link>
  );
}

/** A section's heading and its one line, with an optional button at the far end. */
export function Head({
  h,
  p,
  extra,
  mb = "clamp(28px, 3.4vw, 48px)",
}: {
  h: string;
  p: string;
  extra?: ReactNode;
  mb?: string;
}) {
  return (
    <div
      className="stack"
      style={u("flex jb ae g24", { padding: `${SEC} ${PX} ${mb}` })}
    >
      <div>
        <h2 style={H2}>
          <Rich text={h} />
        </h2>
        <p style={u("m mt14 c:mut", { ...SUB, maxWidth: "58ch" })}>{p}</p>
      </div>
      {extra}
    </div>
  );
}

/** A product screen inside a plain window, on the grey plate. */
export function Win({
  title,
  img,
  alt,
  pos,
  ratio,
}: {
  title: string;
  img: string;
  alt: string;
  pos: "dash" | "studio";
  ratio: string;
}) {
  return (
    <div
      className="sheet"
      style={u("hid bg:plate", {
        margin: `0 ${PX} ${PX}`,
        borderRadius: "clamp(20px, 2vw, 28px)",
        padding: "clamp(18px, 4.6vw, 60px) clamp(14px, 7.4vw, 96px) 0",
      })}
    >
      <div
        style={u("hid bg:white", {
          border: "1px solid #DCDEE4",
          borderBottom: 0,
          borderRadius: "18px 18px 0 0",
        })}
      >
        {/* The captures are of the Arabic product, so the window reads right to left as they do. */}
        <div
          dir="rtl"
          lang="ar"
          style={u("flex ac g10 px18 h46 fs14 fw6", {
            borderBottom: "1px solid " + LN,
          })}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={LOGO}
            alt=""
            style={{ width: 24, height: 18, objectFit: "contain" }}
          />
          {title}
        </div>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={im(img)}
          alt={alt}
          className={"shot " + pos}
          loading="lazy"
          style={u("block full", {
            aspectRatio: ratio,
            objectFit: "cover",
            objectPosition: "top right",
          })}
        />
      </div>
    </div>
  );
}

/** A ruled list of points, each with its icon in a ring. */
export function IList({
  items,
}: {
  items: readonly (readonly [IconName, string, string])[];
}) {
  return (
    <div style={u("mt28")}>
      {items.map(([icon, title, body], i) => (
        <div
          key={title}
          style={u("flex g18 py18", {
            borderTop: "1px solid " + LN,
            borderBottom:
              i === items.length - 1 ? "1px solid " + LN : undefined,
          })}
        >
          <span style={u("grid pc pill sq46 bd:line")}>
            <Ic n={icon} s={21} />
          </span>
          <div>
            <div style={u("fw6 fs18 lh1.5")}>{title}</div>
            <p style={u("m fs16 lh1.7 c:mut")}>{body}</p>
          </div>
        </div>
      ))}
    </div>
  );
}

/** Words on one side, a picture on the other; the picture takes the wider share. */
export function Split({
  id,
  text,
  visual,
  flip = false,
}: {
  id?: string;
  text: ReactNode;
  visual: ReactNode;
  flip?: boolean;
}) {
  const a = (
    <div key="t" className="grow tx" style={{ flex: "1 1 0", minWidth: 0 }}>
      {text}
    </div>
  );
  const b = (
    <div key="v" className="grow" style={{ flex: "1.36 1 0", minWidth: 0 }}>
      {visual}
    </div>
  );
  return (
    <section
      id={id}
      className="stack"
      style={u("flex ac", {
        borderTop: "1px solid " + LN,
        padding: `${SEC} ${PX}`,
        gap: "clamp(32px, 5vw, 68px)",
      })}
    >
      {flip ? [b, a] : [a, b]}
    </section>
  );
}

export function SplitHead({ h, p }: { h: string; p: string }) {
  return (
    <>
      <h2 style={H2}>
        <Rich text={h} />
      </h2>
      <p style={u("m mt14 c:mut", SUB)}>{p}</p>
    </>
  );
}

/** One of the six faces the design uses for people. */
export function Face({ n, s = 34 }: { n: 0 | 1 | 2 | 3 | 4 | 5; s?: number }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={im(`av${n}.webp`)}
      alt=""
      loading="lazy"
      style={u("pill none cover", { width: s, height: s })}
    />
  );
}

/** The row of buttons that closes a block. */
export function Buttons({ children }: { children: ReactNode }) {
  return (
    <div
      style={u("flex wrap jc g12 px16", {
        paddingBlock: 30,
        borderTop: "1px solid " + LN,
      })}
    >
      {children}
    </div>
  );
}

export function Faq({
  items,
  line = LN,
  size = 21,
  family = FD,
}: {
  items: readonly (readonly [string, string])[];
  line?: string;
  size?: number;
  family?: string;
}) {
  return (
    <div>
      {items.map(([q, a], i) => (
        <details
          key={q}
          open={i === 0}
          style={{ borderBottom: "1px solid " + line }}
        >
          <summary
            style={u("flex jb ac g16 py20 fw7", {
              fontFamily: family,
              fontSize: size,
              lineHeight: 1.4,
            })}
          >
            {q}
            <span
              className="plus"
              aria-hidden="true"
              style={{ transition: "transform .2s", display: "inline-flex" }}
            >
              <Ic n="plus" s={22} />
            </span>
          </summary>
          <p style={u("m pb20 fs17 lh1.8", { maxWidth: "62ch" })}>{a}</p>
        </details>
      ))}
    </div>
  );
}
