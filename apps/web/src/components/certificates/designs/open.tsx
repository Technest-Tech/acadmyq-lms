import {
  alpha,
  CERT_COPY,
  CERT_HEIGHT,
  CERT_WIDTH,
  type CertificateRenderProps,
  clampLines,
  contentBand,
  courseLines,
  fitText,
  frameBox,
  LogoMark,
  logoOf,
  metaLine,
  NASKH,
  pick,
  QrMark,
  RecipientName,
  SANS,
  SCRIPT,
  SERIF,
  shade,
  SignatureBlock,
  signatures,
  useSvgId,
} from "../kit";

/**
 * OPEN — for courses alone, and for a course of any subject.
 *
 *  • Ibdaa (creative): a run of cut shapes along two edges, as a designer's first exercise.
 *  • Wathiqa (formal): an engraved band with its corners bitten in, and laurel round the code.
 *  • Itmam (simple): nothing but words and one ring, closed: the progress of a course at its end.
 */

const W = CERT_WIDTH;
const H = CERT_HEIGHT;

/* ─────────────────────────── Ibdaa ─────────────────────────── */

const TILE = W / 8;

type Shape = "quarter" | "half" | "disc" | "arcs" | "dots" | "wedge" | "bars" | "leaf";

/** One square of the run, drawn in a unit of TILE. `turn` is in quarters. */
function Cut({ shape, color, turn = 0 }: { shape: Shape; color: string; turn?: number }) {
  const s = TILE;
  const h = s / 2;
  const drawn = {
    quarter: <path d={`M0 0H${s}A${s} ${s} 0 0 1 0 ${s}z`} fill={color} />,
    half: <path d={`M0 0H${s}A${h} ${h} 0 0 1 0 0z`} fill={color} />,
    disc: <circle cx={h} cy={h} r={h * 0.62} fill={color} />,
    arcs: (
      <g fill="none" stroke={color} strokeWidth={s * 0.12}>
        {[0.28, 0.56, 0.84].map((r) => (
          <path key={r} d={`M${s * r} 0A${s * r} ${s * r} 0 0 1 0 ${s * r}`} />
        ))}
      </g>
    ),
    dots: (
      <g fill={color}>
        {[0, 1, 2, 3].flatMap((x) => [0, 1, 2, 3].map((y) => <circle key={`${x}${y}`} cx={s * (0.14 + x * 0.24)} cy={s * (0.14 + y * 0.24)} r={s * 0.062} />))}
      </g>
    ),
    wedge: <path d={`M0 0H${s}L0 ${s}z`} fill={color} />,
    bars: (
      <g fill={color}>
        {[0, 1, 2, 3].map((i) => (
          <rect key={i} x={s * (0.06 + i * 0.25)} width={s * 0.125} height={s} />
        ))}
      </g>
    ),
    leaf: <path d={`M0 0H${h}A${h} ${h} 0 0 1 ${s} ${h}V${s}H${h}A${h} ${h} 0 0 1 0 ${h}z`} fill={color} />,
  }[shape];
  return <g transform={`rotate(${turn * 90} ${h} ${h})`}>{drawn}</g>;
}

export function IbdaaCertificate(props: CertificateRenderProps) {
  const { content, recipientName, dateLabel, lang, courseTitle } = props;
  const ar = lang === "ar";
  const copy = CERT_COPY[lang];
  const accent = content.accentColor || "#5B4BDB";
  const ink = "#1F1D36";
  const quiet = "#5E5C74";
  const sun = "#FFB627";
  const pale = shade(accent, 0.84);
  const sigs = signatures(content, lang, props.signatureImages);
  const title = pick(content, "title", lang);
  const name = recipientName || copy.recipient;
  const meta = metaLine(props, sigs.length === 1);
  const lead = ar ? "right" : "left";
  const trail = ar ? "left" : "right";
  const pad = 78;

  // From the leading corner along the top, then down the far edge.
  const run: readonly [string, Shape, string, number?][] = [
    [accent, "quarter", sun],
    [pale, "disc", ink],
    [sun, "half", accent],
    [ink, "arcs", pale],
    ["#FFFFFF", "dots", accent],
    [accent, "wedge", ink, 1],
    [pale, "leaf", accent],
    [ink, "quarter", sun, 2],
    [sun, "bars", ink],
    [pale, "quarter", accent, 1],
    [accent, "disc", "#FFFFFF"],
    ["#FFFFFF", "arcs", ink, 2],
    [sun, "wedge", accent, 3],
  ];

  const sigValue = { fontSize: 18, fontWeight: 700, color: ink, textAlign: "start" as const };
  const sigCaption = { fontSize: 13, color: quiet, textAlign: "start" as const };

  return (
    <div style={{ ...frameBox(lang, SANS), background: "#FFFFFF", color: ink }}>
      <svg style={{ position: "absolute", inset: 0 }} width={W} height={H} aria-hidden>
        <g transform={ar ? `translate(${W} 0) scale(-1 1)` : undefined}>
          {run.map(([ground, shape, color, turn], i) => (
            <g key={i} transform={`translate(${Math.min(i, 7) * TILE} ${Math.max(0, i - 7) * TILE})`}>
              <rect width={TILE} height={TILE} fill={ground} />
              <Cut shape={shape} color={color} turn={turn} />
            </g>
          ))}
        </g>
      </svg>

      <div style={{ position: "absolute", top: TILE + 40, [lead]: pad, [trail]: TILE + 60, display: "flex", alignItems: "center", gap: 14 }}>
        <LogoMark src={logoOf(props)} size={50} />
        <div style={{ fontSize: ar ? 21 : 19, fontWeight: 700, whiteSpace: "nowrap" }}>{pick(content, "academyName", lang)}</div>
      </div>

      <div style={{ position: "absolute", top: TILE + 100, bottom: 190, [lead]: pad, [trail]: TILE + 60, display: "flex", flexDirection: "column", justifyContent: "center", alignItems: "flex-start", textAlign: "start" }}>
        <div style={{ fontSize: fitText(title, ar ? 40 : 37, 30), fontWeight: 700, lineHeight: 1.2 }}>{title}</div>
        <div style={{ marginTop: 14, fontSize: ar ? 19 : 17, color: quiet }}>{pick(content, "presentation", lang)}</div>
        <RecipientName name={name} size={ar ? 72 : 68} comfortable={20} lineHeight={1.25} style={{ fontWeight: 700, color: accent }} />
        {courseTitle && <div style={{ marginTop: 6, fontWeight: 700, ...courseLines(courseTitle, ar ? 23 : 21, 84) }}>{courseTitle}</div>}
        <div style={{ marginTop: 10, fontSize: ar ? 18 : 17, color: quiet, maxWidth: 700, flexShrink: 0, ...clampLines(ar ? 18 : 17, 1.7, 3) }}>{pick(content, "body", lang)}</div>
      </div>

      <div style={{ position: "absolute", bottom: 78, [lead]: pad, [trail]: TILE + 60, display: "flex", alignItems: "flex-end", justifyContent: "space-between" }}>
        <div style={{ display: "flex", alignItems: "flex-end", gap: 36 }}>
          {sigs.map(
            (sig, i) =>
              sig && <SignatureBlock key={i} value={sig.name} caption={sig.title} image={sig.image} rule={`2px solid ${ink}`} valueStyle={sigValue} captionStyle={sigCaption} />,
          )}
          {sigs.length === 1 && <SignatureBlock value={dateLabel} caption={copy.date} rule={`2px solid ${ink}`} valueStyle={sigValue} captionStyle={sigCaption} />}
        </div>
        {props.qr && <QrMark qr={props.qr} ring="#D9D8E3" size={100} />}
      </div>

      {meta && <div style={{ position: "absolute", bottom: 42, [lead]: pad, fontSize: 12, color: quiet }}>{meta}</div>}
    </div>
  );
}

/* ─────────────────────────── Wathiqa ─────────────────────────── */

/** A rectangle whose corners are quarter circles taken out of it. */
function bitten(inset: number, bite: number): string {
  const r = bite;
  const [x, y, right, bottom] = [inset, inset, W - inset, H - inset];
  return `M${x + r} ${y}H${right - r}A${r} ${r} 0 0 0 ${right} ${y + r}V${bottom - r}A${r} ${r} 0 0 0 ${right - r} ${bottom}H${x + r}A${r} ${r} 0 0 0 ${x} ${bottom - r}V${y + r}A${r} ${r} 0 0 0 ${x + r} ${y}z`;
}

/** The left half of a laurel wreath round (0, 0): a stem and its leaves, from the foot up. */
function Laurel({ radius, color }: { radius: number; color: string }) {
  const leaves = Array.from({ length: 8 }, (_, i) => 100 + i * 17);
  const at = (deg: number, r: number) => [r * Math.cos((deg * Math.PI) / 180), r * Math.sin((deg * Math.PI) / 180)] as const;
  const [fromX, fromY] = at(94, radius);
  const [toX, toY] = at(226, radius);
  return (
    <g>
      <path d={`M${fromX.toFixed(1)} ${fromY.toFixed(1)}A${radius} ${radius} 0 0 1 ${toX.toFixed(1)} ${toY.toFixed(1)}`} fill="none" stroke={color} strokeWidth={1.6} />
      {leaves.flatMap((deg) =>
        [1, -1].map((side) => {
          const [x, y] = at(deg, radius);
          return (
            <path
              key={`${deg}${side}`}
              d="M0 0C5 -6 14 -6 21 0C14 5 5 5 0 0z"
              fill={color}
              transform={`translate(${x.toFixed(1)} ${y.toFixed(1)}) rotate(${deg + 90 + side * 34})`}
            />
          );
        }),
      )}
    </g>
  );
}

export function WathiqaCertificate(props: CertificateRenderProps) {
  const { content, recipientName, dateLabel, lang, courseTitle } = props;
  const ar = lang === "ar";
  const copy = CERT_COPY[lang];
  const accent = content.accentColor || "#6E1F2F";
  const ink = "#221C1D";
  const quiet = "#5F5657";
  const display = ar ? NASKH : SERIF;
  const sigs = signatures(content, lang, props.signatureImages);
  const title = pick(content, "title", lang);
  const name = recipientName || copy.recipient;
  const meta = metaLine(props, sigs.length === 1);
  const hatch = useSvgId("wathiqa-hatch");
  const wreath = 72;
  // High enough that the serial number under the wreath stays clear of its leaves.
  const foot = 124;

  const sigValue = { fontSize: 19, color: ink };
  const sigCaption = { fontSize: ar ? 15 : 14, color: accent };
  const rule = `1px solid ${ink}`;

  return (
    <div style={{ ...frameBox(lang, display), background: "#FFFFFF", color: ink }}>
      <svg style={{ position: "absolute", inset: 0 }} width={W} height={H} aria-hidden>
        <defs>
          <pattern id={hatch} width={4.5} height={4.5} patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <rect width={1.5} height={4.5} fill={accent} />
          </pattern>
        </defs>
        <path d={`${bitten(28, 46)}${bitten(52, 46)}`} fillRule="evenodd" fill={`url(#${hatch})`} />
        <path d={bitten(28, 46)} fill="none" stroke={accent} strokeWidth={3} />
        <path d={bitten(52, 46)} fill="none" stroke={accent} strokeWidth={2} />
        <path d={bitten(61, 46)} fill="none" stroke={accent} strokeWidth={0.8} />
        {([
          [40, 40],
          [W - 40, 40],
          [40, H - 40],
          [W - 40, H - 40],
        ] as const).map(([x, y]) => (
          <g key={`${x}${y}`} fill="none" stroke={accent}>
            <circle cx={x} cy={y} r={14} strokeWidth={2} />
            <circle cx={x} cy={y} r={6} fill={accent} stroke="none" />
          </g>
        ))}
        <g transform={`translate(${W / 2} ${H - foot - 46})`}>
          <Laurel radius={wreath} color={accent} />
          <g transform="scale(-1 1)">
            <Laurel radius={wreath} color={accent} />
          </g>
        </g>
      </svg>

      <div style={contentBand(84, 246, 150)}>
        <LogoMark src={logoOf(props)} size={52} frame={{ marginBottom: 4 }} />
        <div style={{ fontSize: ar ? 23 : 20, fontWeight: 700, color: ink }}>{pick(content, "academyName", lang)}</div>
        <div style={{ marginTop: 8, fontSize: fitText(title, ar ? 56 : 48, 24), lineHeight: ar ? 1.3 : 1.2, fontWeight: 700, color: accent }}>{title}</div>
        <div style={{ marginTop: 6, fontSize: ar ? 21 : 18, color: quiet, fontStyle: ar ? "normal" : "italic" }}>{pick(content, "presentation", lang)}</div>
        <RecipientName name={name} size={ar ? 60 : 78} comfortable={24} lineHeight={ar ? 1.75 : 1.2} style={{ fontFamily: ar ? NASKH : SCRIPT, fontWeight: ar ? 700 : 400 }} />
        <div style={{ marginTop: 4, width: 460, height: 1, background: alpha(accent, 0.6) }} />
        {courseTitle && <div style={{ marginTop: ar ? 8 : 12, fontWeight: 700, maxWidth: 760, ...courseLines(courseTitle, ar ? 24 : 21, 84, ar ? 1.6 : 1.4) }}>{courseTitle}</div>}
        <div style={{ marginTop: 6, fontSize: ar ? 19 : 17, color: quiet, maxWidth: 720, flexShrink: 0, ...clampLines(ar ? 19 : 17, 1.6, 3) }}>{pick(content, "body", lang)}</div>
      </div>

      <div style={{ position: "absolute", bottom: foot, left: 132, right: 132, display: "flex", alignItems: "flex-end", justifyContent: "space-between" }}>
        {sigs[1] ? (
          <SignatureBlock value={sigs[1].name} caption={sigs[1].title} image={sigs[1].image} width={230} rule={rule} valueStyle={sigValue} captionStyle={sigCaption} />
        ) : (
          <SignatureBlock value={dateLabel} caption={copy.date} width={230} rule={rule} valueStyle={sigValue} captionStyle={sigCaption} />
        )}
        {props.qr ? (
          <QrMark qr={props.qr} ring={alpha(accent, 0.4)} />
        ) : (
          <div style={{ width: 92, height: 92, display: "flex", alignItems: "center", justifyContent: "center" }}>
            <div style={{ width: 64, height: 64, boxSizing: "border-box", borderRadius: "50%", border: `5px double ${accent}`, background: alpha(accent, 0.08) }} />
          </div>
        )}
        <SignatureBlock value={sigs[0].name} caption={sigs[0].title} image={sigs[0].image} width={230} rule={rule} valueStyle={sigValue} captionStyle={sigCaption} />
      </div>

      {meta && <div style={{ position: "absolute", bottom: 68, left: 0, right: 0, textAlign: "center", fontFamily: SANS, fontSize: 11.5, color: quiet }}>{meta}</div>}
    </div>
  );
}

/* ─────────────────────────── Itmam ─────────────────────────── */

export function ItmamCertificate(props: CertificateRenderProps) {
  const { content, recipientName, dateLabel, lang, courseTitle, serialLabel } = props;
  const ar = lang === "ar";
  const copy = CERT_COPY[lang];
  const accent = content.accentColor || "#E4572E";
  const ink = "#17181C";
  const quiet = "#62656E";
  const sigs = signatures(content, lang, props.signatureImages);
  const title = pick(content, "title", lang);
  const name = recipientName || copy.recipient;
  const lead = ar ? "right" : "left";
  const trail = ar ? "left" : "right";
  const pad = 88;
  const ring = 268;
  const line = 26;
  const c = ring / 2;
  const r = c - line / 2;

  const sigValue = { fontSize: 18, fontWeight: 700, color: ink, textAlign: "start" as const };
  const sigCaption = { fontSize: 13, color: quiet, textAlign: "start" as const };

  return (
    <div style={{ ...frameBox(lang, SANS), background: "#FFFFFF", color: ink }}>
      <div style={{ position: "absolute", top: 76, [lead]: pad, [trail]: pad, display: "flex", alignItems: "center", gap: 16 }}>
        <LogoMark src={logoOf(props)} size={56} />
        <div style={{ fontSize: ar ? 23 : 21, fontWeight: 700, whiteSpace: "nowrap" }}>{pick(content, "academyName", lang)}</div>
      </div>

      <div style={{ position: "absolute", top: 156, bottom: 208, [lead]: pad, [trail]: pad + ring + 44, display: "flex", flexDirection: "column", justifyContent: "center", alignItems: "flex-start", textAlign: "start" }}>
        <div style={{ fontSize: fitText(title, ar ? 34 : 31, 34), fontWeight: 700, lineHeight: 1.3, color: accent }}>{title}</div>
        <div style={{ marginTop: 20, fontSize: ar ? 20 : 18, color: quiet }}>{pick(content, "presentation", lang)}</div>
        <RecipientName name={name} size={ar ? 76 : 70} comfortable={15} lineHeight={1.2} style={{ marginTop: 2, fontWeight: 700 }} />
        {courseTitle && <div style={{ marginTop: 16, fontWeight: 700, ...courseLines(courseTitle, ar ? 26 : 24, 84) }}>{courseTitle}</div>}
        <div style={{ marginTop: 10, fontSize: ar ? 18 : 17, color: quiet, maxWidth: 580, flexShrink: 0, ...clampLines(ar ? 18 : 17, 1.7, 3) }}>{pick(content, "body", lang)}</div>
      </div>

      {/* The ring of a finished course: its end lies over its beginning. */}
      <div style={{ position: "absolute", top: 208, [trail]: pad, width: ring, height: ring }}>
        <svg style={{ position: "absolute", inset: 0 }} width={ring} height={ring} aria-hidden>
          <circle cx={c} cy={c} r={r} fill="none" stroke={accent} strokeWidth={line} />
          <circle cx={c + (ar ? 5 : -5)} cy={line / 2} r={line / 2} fill={shade(accent, -0.28)} />
          <circle cx={c} cy={line / 2} r={line / 2} fill={accent} />
          {!props.qr && <path d={`M${c - 40} ${c + 2}l28 28l54 -58`} fill="none" stroke={ink} strokeWidth={14} strokeLinecap="round" strokeLinejoin="round" />}
        </svg>
        {props.qr && (
          <div style={{ position: "absolute", inset: 0, display: "flex", alignItems: "center", justifyContent: "center" }}>
            <QrMark qr={props.qr} ring="#FFFFFF" size={124} />
          </div>
        )}
      </div>

      <div style={{ position: "absolute", bottom: 88, [lead]: pad, display: "flex", alignItems: "flex-end", gap: 40 }}>
        {sigs.map(
          (sig, i) =>
            sig && <SignatureBlock key={i} value={sig.name} caption={sig.title} image={sig.image} rule={`1.5px solid ${ink}`} valueStyle={sigValue} captionStyle={sigCaption} />,
        )}
      </div>
      <div style={{ position: "absolute", bottom: 88, [trail]: pad, width: ring, textAlign: "center" }}>
        <div style={{ fontSize: 18, fontWeight: 700 }}>{dateLabel}</div>
        <div style={{ marginTop: 6, fontSize: 13, color: quiet }}>{serialLabel || copy.date}</div>
      </div>
    </div>
  );
}
