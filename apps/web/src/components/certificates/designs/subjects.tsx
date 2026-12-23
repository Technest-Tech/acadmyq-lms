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
  SERIF,
  shade,
  SignatureBlock,
  signatures,
  useSvgId,
} from "../kit";

/**
 * SUBJECTS — for courses alone, each drawn from what the course is about.
 *
 *  • Aamal (business): the columns of a chart, rising to the far edge of the page.
 *  • Taqniya (technology): the code that checks the certificate is the chip of a circuit board, and
 *    its traces run round the page.
 *  • Lughat (languages): an airmail letter. The code is its stamp, and the postmark carries the date.
 */

const W = CERT_WIDTH;
const H = CERT_HEIGHT;

/* ─────────────────────────── Aamal ─────────────────────────── */

/** Each column: its height, and how far its colour is from the trainer's own. */
const COLUMNS = [
  [118, 0.86],
  [196, 0.74],
  [290, 0.6],
  [402, 0.42],
  [536, 0.22],
  [694, 0],
] as const;

export function AamalCertificate(props: CertificateRenderProps) {
  const { content, recipientName, dateLabel, lang, courseTitle } = props;
  const ar = lang === "ar";
  const copy = CERT_COPY[lang];
  const accent = content.accentColor || "#0B5D4E";
  const ink = "#13211F";
  const quiet = "#566561";
  const brass = "#C6902F";
  const sigs = signatures(content, lang, props.signatureImages);
  const title = pick(content, "title", lang);
  const name = recipientName || copy.recipient;
  const meta = metaLine(props, sigs.length === 1);
  const lead = ar ? "right" : "left";
  const trail = ar ? "left" : "right";
  const column = 46;
  const gap = 8;
  const chart = COLUMNS.length * (column + gap);
  const pad = 84;

  const sigValue = { fontSize: 18, fontWeight: 700, color: ink, textAlign: "start" as const };
  const sigCaption = { fontSize: 13, color: quiet, textAlign: "start" as const };

  return (
    <div style={{ ...frameBox(lang, SANS), background: "#FFFFFF", color: ink }}>
      <svg style={{ position: "absolute", inset: 0 }} width={W} height={H} aria-hidden>
        {COLUMNS.map(([height, light], i) => {
          const x = W - chart + i * (column + gap) + gap;
          return <rect key={i} x={ar ? W - x - column : x} y={H - height} width={column} height={height} fill={shade(accent, light)} />;
        })}
        {/* What was reached: the top of the tallest one. */}
        <rect x={ar ? 0 : W - column} y={H - 694 - 18} width={column} height={10} fill={brass} />
      </svg>

      <div style={{ position: "absolute", top: 68, [lead]: pad, [trail]: 230, display: "flex", alignItems: "center", gap: 16 }}>
        <LogoMark src={logoOf(props)} size={58} />
        <div style={{ fontSize: ar ? 23 : 21, fontWeight: 700, ...clampLines(ar ? 23 : 21, 1.35, 2) }}>{pick(content, "academyName", lang)}</div>
      </div>

      <div style={{ position: "absolute", top: 156, bottom: 208, [lead]: pad, [trail]: chart + 20, display: "flex", flexDirection: "column", justifyContent: "center", alignItems: "flex-start", textAlign: "start" }}>
        <div style={{ fontSize: fitText(title, ar ? 46 : 42, 24), fontWeight: 700, lineHeight: 1.2, color: accent }}>{title}</div>
        <div style={{ marginTop: 26, fontSize: ar ? 19 : 17, color: quiet }}>{pick(content, "presentation", lang)}</div>
        <RecipientName name={name} size={ar ? 58 : 54} comfortable={20} style={{ marginTop: 4, fontWeight: 700 }} />
        {courseTitle && (
          <div style={{ marginTop: 14, paddingInlineStart: 16, borderInlineStart: `5px solid ${brass}`, fontWeight: 700, ...courseLines(courseTitle, ar ? 23 : 21, 84) }}>
            {courseTitle}
          </div>
        )}
        <div style={{ marginTop: 16, fontSize: ar ? 18 : 17, color: quiet, maxWidth: 580, flexShrink: 0, ...clampLines(ar ? 18 : 17, 1.7, 3) }}>{pick(content, "body", lang)}</div>
      </div>

      <div style={{ position: "absolute", bottom: 96, [lead]: pad, display: "flex", alignItems: "flex-end", gap: 40 }}>
        {sigs.map(
          (sig, i) =>
            sig && <SignatureBlock key={i} value={sig.name} caption={sig.title} image={sig.image} width={212} rule={`2px solid ${ink}`} valueStyle={sigValue} captionStyle={sigCaption} />,
        )}
        {sigs.length === 1 && <SignatureBlock value={dateLabel} caption={copy.date} width={212} rule={`2px solid ${ink}`} valueStyle={sigValue} captionStyle={sigCaption} />}
      </div>

      {meta && <div style={{ position: "absolute", bottom: 52, [lead]: pad, fontSize: 12, color: quiet }}>{meta}</div>}

      {props.qr && (
        <div style={{ position: "absolute", bottom: 52, [trail]: 54 }}>
          <QrMark qr={props.qr} ring="#FFFFFF" size={104} />
        </div>
      )}
    </div>
  );
}

/* ─────────────────────────── Taqniya ─────────────────────────── */

const CHIP = 92;
const CHIP_TOP = H - 96 - CHIP;
const PINS = [0, 1, 2, 3, 4] as const;

/**
 * The trace of one pin of the chip's left side: out, down at 45° to the foot of the page, along it,
 * and up the margin. Each lies inside the one below it, so none ever crosses another.
 */
function trace(pin: number): { path: string; end: readonly [number, number] } {
  const y = CHIP_TOP + 10 + pin * 18;
  const foot = H - 62 + pin * 10;
  const margin = 86 - pin * 12;
  const turn = W / 2 - CHIP / 2 - 44 + pin * 7;
  const end = [margin, [596, 500, 392, 262, 120][pin] ?? 120] as const;
  const bend = 14;
  return {
    path: `M${W / 2 - CHIP / 2 - 9} ${y} H${turn} L${turn - (foot - y)} ${foot} H${margin + bend} L${margin} ${foot - bend} V${end[1] + 6}`,
    end,
  };
}

export function TaqniyaCertificate(props: CertificateRenderProps) {
  const { content, recipientName, dateLabel, lang, courseTitle } = props;
  const ar = lang === "ar";
  const copy = CERT_COPY[lang];
  const accent = content.accentColor || "#4CC3E0";
  const board = "#0C1C2E";
  const light = "#EDF3F8";
  const quiet = "#A9B9C9";
  const copper = "#DDA15E";
  const sigs = signatures(content, lang, props.signatureImages);
  const title = pick(content, "title", lang);
  const name = recipientName || copy.recipient;
  const meta = metaLine(props, sigs.length === 1);

  const sigValue = { fontSize: 18, fontWeight: 700, color: light };
  const sigCaption = { fontSize: 13, color: quiet };
  const rule = `1.5px solid ${alpha(accent, 0.7)}`;

  return (
    <div style={{ ...frameBox(lang, SANS), background: board, color: light }}>
      <svg style={{ position: "absolute", inset: 0 }} width={W} height={H} aria-hidden>
        {[1, -1].map((side) => (
          <g key={side} transform={side === 1 ? undefined : `translate(${W} 0) scale(-1 1)`}>
            {PINS.map((pin) => {
              const { path, end } = trace(pin);
              return (
                <g key={pin}>
                  <path d={path} fill="none" stroke={accent} strokeWidth={2.4} strokeLinejoin="round" opacity={pin % 2 === 0 ? 0.85 : 0.4} />
                  <circle cx={end[0]} cy={end[1]} r={6.5} fill={board} stroke={copper} strokeWidth={3} />
                  <rect x={W / 2 - CHIP / 2 - 10} y={CHIP_TOP + 7 + pin * 18} width={12} height={6} fill={copper} />
                </g>
              );
            })}
          </g>
        ))}
      </svg>

      <div style={{ position: "absolute", top: 60, left: 132, right: 132, display: "flex", alignItems: "center", justifyContent: "center", gap: 14 }}>
        <LogoMark src={logoOf(props)} size={52} frame={{ borderRadius: 10, background: "#FFFFFF" }} />
        <div style={{ fontSize: ar ? 22 : 20, fontWeight: 700, whiteSpace: "nowrap" }}>{pick(content, "academyName", lang)}</div>
      </div>

      <div style={contentBand(126, 208, 150)}>
        <div style={{ fontSize: fitText(title, ar ? 50 : 46, 24), fontWeight: 700, lineHeight: 1.2, color: accent }}>{title}</div>
        <div style={{ marginTop: 24, fontSize: ar ? 19 : 17, color: quiet }}>{pick(content, "presentation", lang)}</div>
        <RecipientName name={name} size={ar ? 62 : 58} comfortable={24} style={{ marginTop: 4, fontWeight: 700, color: "#FFFFFF" }} />
        {courseTitle && (
          <div style={{ marginTop: 16, padding: "8px 22px", border: `1.5px solid ${alpha(accent, 0.75)}`, borderRadius: 6, fontWeight: 700, maxWidth: 740, ...courseLines(courseTitle, ar ? 20 : 18, 84, 1.45, 3) }}>
            {courseTitle}
          </div>
        )}
        <div style={{ marginTop: 18, fontSize: ar ? 18 : 16.5, color: quiet, maxWidth: 680, flexShrink: 0, ...clampLines(ar ? 18 : 16.5, 1.7, 3) }}>{pick(content, "body", lang)}</div>
      </div>

      <div style={{ position: "absolute", bottom: 96, left: 148, right: 148, display: "flex", alignItems: "flex-end", justifyContent: "space-between" }}>
        {sigs[1] ? (
          <SignatureBlock value={sigs[1].name} caption={sigs[1].title} image={sigs[1].image} plate="#FFFFFF" rule={rule} valueStyle={sigValue} captionStyle={sigCaption} />
        ) : (
          <SignatureBlock value={dateLabel} caption={copy.date} rule={rule} valueStyle={sigValue} captionStyle={sigCaption} />
        )}
        {props.qr ? (
          <QrMark qr={props.qr} ring={copper} size={CHIP} />
        ) : (
          <div style={{ width: CHIP, height: CHIP, boxSizing: "border-box", borderRadius: 8, border: `2px solid ${copper}`, background: shade(board, 0.1), padding: 16 }}>
            <div style={{ width: "100%", height: "100%", boxSizing: "border-box", borderRadius: 4, border: `2px solid ${accent}` }} />
          </div>
        )}
        <SignatureBlock value={sigs[0].name} caption={sigs[0].title} image={sigs[0].image} plate="#FFFFFF" rule={rule} valueStyle={sigValue} captionStyle={sigCaption} />
      </div>

      {meta && <div style={{ position: "absolute", top: 34, left: 0, right: 0, textAlign: "center", fontSize: 11.5, color: quiet }}>{meta}</div>}
    </div>
  );
}

/* ─────────────────────────── Lughat ─────────────────────────── */

const STAMP = { width: 136, height: 162 } as const;

/** The edge of a stamp: half circles bitten out of a rectangle. */
function perforated(width: number, height: number, tooth = 6): string {
  const side = (length: number, dx: number, dy: number) => {
    const count = Math.floor(length / (tooth * 2.5));
    const straight = (length - count * tooth) / (count + 1);
    let d = "";
    for (let i = 0; i < count; i++) {
      d += `l${dx * straight} ${dy * straight}a${tooth / 2} ${tooth / 2} 0 0 0 ${dx * tooth} ${dy * tooth}`;
    }
    return `${d}l${dx * straight} ${dy * straight}`;
  };
  return `M0 0${side(width, 1, 0)}${side(height, 0, 1)}${side(width, -1, 0)}${side(height, 0, -1)}z`;
}

export function LughatCertificate(props: CertificateRenderProps) {
  const { content, recipientName, dateLabel, lang, courseTitle } = props;
  const ar = lang === "ar";
  const copy = CERT_COPY[lang];
  const accent = content.accentColor || "#C2362B";
  const ink = "#1D2B45";
  const quiet = "#5A6780";
  const paper = "#FAFBFD";
  const sigs = signatures(content, lang, props.signatureImages);
  const title = pick(content, "title", lang);
  const name = recipientName || copy.recipient;
  const stripes = useSvgId("lughat-stripes");
  const edge = 26;
  const pad = 92;
  const lead = ar ? "right" : "left";
  const trail = ar ? "left" : "right";
  const display = ar ? NASKH : SERIF;

  const sigValue = { fontSize: 18, fontWeight: 700, color: ink, textAlign: "start" as const };
  const sigCaption = { fontSize: 13, color: quiet, textAlign: "start" as const };

  return (
    <div style={{ ...frameBox(lang, SANS), background: paper, color: ink }}>
      <svg style={{ position: "absolute", inset: 0 }} width={W} height={H} aria-hidden>
        <defs>
          <pattern id={stripes} width={104} height={104} patternUnits="userSpaceOnUse" patternTransform="skewX(-32)">
            <rect width={104} height={104} fill={paper} />
            <rect width={30} height={104} fill={accent} />
            <rect x={52} width={30} height={104} fill={ink} />
          </pattern>
        </defs>
        <rect width={W} height={H} fill={`url(#${stripes})`} />
        <rect x={edge} y={edge} width={W - edge * 2} height={H - edge * 2} rx={6} fill={paper} />
      </svg>

      {/* Two alphabets, set the way each is taught: large, on its own. */}
      <div style={{ position: "absolute", bottom: 40, [trail]: 66, width: 330, height: 330, direction: "ltr" }}>
        <div style={{ position: "absolute", left: 0, bottom: -4, fontFamily: SERIF, fontSize: 250, lineHeight: "300px", fontWeight: 700, color: ink, opacity: 0.09 }}>A</div>
        <div style={{ position: "absolute", right: 0, bottom: 10, fontFamily: NASKH, fontSize: 250, lineHeight: "340px", fontWeight: 700, color: accent, opacity: 0.16, direction: "rtl" }}>ض</div>
      </div>

      <div style={{ position: "absolute", top: 72, [lead]: pad, [trail]: 420, display: "flex", alignItems: "center", gap: 16 }}>
        <LogoMark src={logoOf(props)} size={58} />
        <div style={{ fontSize: ar ? 23 : 21, fontWeight: 700, ...clampLines(ar ? 23 : 21, 1.35, 2) }}>{pick(content, "academyName", lang)}</div>
      </div>

      {/* The stamp, and the postmark over its edge. It never reaches the code. */}
      <div style={{ position: "absolute", top: 62, [trail]: 66, width: STAMP.width, height: STAMP.height }}>
        <svg style={{ position: "absolute", inset: 0, overflow: "visible" }} width={STAMP.width} height={STAMP.height} aria-hidden>
          <path d={perforated(STAMP.width, STAMP.height)} fill="#FFFFFF" stroke="#B9C4D4" strokeWidth={1} />
          <rect x={11} y={STAMP.height - 27} width={STAMP.width - 22} height={16} fill={accent} />
        </svg>
        <div style={{ position: "absolute", top: 13, left: 12, right: 12, height: 112, display: "flex", alignItems: "center", justifyContent: "center" }}>
          {props.qr ? (
            <QrMark qr={props.qr} ring="#FFFFFF" size={112} />
          ) : (
            <div style={{ fontFamily: NASKH, fontSize: 84, lineHeight: "112px", fontWeight: 700, color: ink }}>ض</div>
          )}
        </div>
      </div>
      <div style={{ position: "absolute", top: 82, [trail]: 66 + STAMP.width - 4, width: 210, height: 118 }}>
        <svg style={{ position: "absolute", inset: 0 }} width={210} height={118} aria-hidden>
          <g fill="none" stroke={quiet} transform={ar ? undefined : "translate(210 0) scale(-1 1)"}>
            {[30, 44, 58, 72, 86].map((y) => (
              <path key={y} d={`M6 ${y}q12 -9 24 0t24 0t24 0t24 0`} strokeWidth={1.6} opacity={0.6} />
            ))}
            <circle cx={150} cy={59} r={55} strokeWidth={2} fill={paper} />
            <circle cx={150} cy={59} r={48} strokeWidth={1} />
          </g>
        </svg>
        <div style={{ position: "absolute", top: 0, [ar ? "left" : "right"]: 102, width: 96, height: 118, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", textAlign: "center", color: quiet }}>
          <div style={{ fontSize: 11 }}>{copy.date}</div>
          <div style={{ marginTop: 2, fontSize: 13, fontWeight: 700, lineHeight: 1.3, maxWidth: 74 }}>{dateLabel}</div>
        </div>
      </div>

      <div style={{ position: "absolute", top: 190, bottom: 196, [lead]: pad, [trail]: 240, display: "flex", flexDirection: "column", justifyContent: "center", alignItems: "flex-start", textAlign: "start" }}>
        <div style={{ fontFamily: display, fontSize: fitText(title, ar ? 52 : 46, 26), fontWeight: 700, lineHeight: 1.25, color: accent }}>{title}</div>
        <div style={{ marginTop: 14, fontSize: ar ? 19 : 17, color: quiet }}>{pick(content, "presentation", lang)}</div>
        <RecipientName name={name} size={ar ? 58 : 54} comfortable={26} lineHeight={ar ? 1.6 : 1.25} style={{ marginTop: 2, fontFamily: display, fontWeight: 700 }} />
        <div style={{ marginTop: 8, width: 620, height: 2, background: ink }} />
        {courseTitle && <div style={{ marginTop: 14, fontWeight: 700, ...courseLines(courseTitle, ar ? 23 : 21, 84) }}>{courseTitle}</div>}
        <div style={{ marginTop: 10, fontSize: ar ? 18 : 17, color: quiet, maxWidth: 640, flexShrink: 0, ...clampLines(ar ? 18 : 17, 1.7, 3) }}>{pick(content, "body", lang)}</div>
      </div>

      <div style={{ position: "absolute", bottom: 88, [lead]: pad, display: "flex", alignItems: "flex-end", gap: 40 }}>
        {sigs.map(
          (sig, i) =>
            sig && <SignatureBlock key={i} value={sig.name} caption={sig.title} image={sig.image} rule={`1.5px solid ${ink}`} valueStyle={sigValue} captionStyle={sigCaption} />,
        )}
      </div>

      {props.serialLabel?.trim() && <div style={{ position: "absolute", bottom: 50, [lead]: pad, fontSize: 12, color: quiet }}>{props.serialLabel}</div>}
    </div>
  );
}
