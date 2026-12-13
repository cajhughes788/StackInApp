import React from "react"
import { AbsoluteFill, Easing, Img, interpolate, spring, staticFile, useCurrentFrame, useVideoConfig } from "remotion"
import { loadFont as loadMono } from "@remotion/google-fonts/PTMono"
import { Aurora } from "../components/backdrop"
import { Words, clamp } from "../components/motion"
import { C, fontFamily } from "../theme"

// "See what I made tonight." A ~14 s vertical ad for the W-2 server stats:
// a made-up end-of-shift receipt, its four numbers lift off and land in the
// real 521 Add entry form (captured in the iPhone 17 Pro Simulator with the
// same made-up numbers), the tip % lifts out of the form, then the stat sheet.
// Every number here is invented; none come from a real receipt.

// A condensed mono close to a POS thermal printer's built-in font.
const { fontFamily: mono } = loadMono("normal", { weights: ["400"], subsets: ["latin"] })


// ---- the shift (made up) --------------------------------------------------
const SHIFT = {
  sales: 1184.5,
  tips: 241.8,
  covers: 18,
  tipOut: 35.5,
  kept: 206.3,
  tipPct: 20.4,
  perCover: 13.43,
}

// ---- easing helpers -------------------------------------------------------
const ease = Easing.bezier(0.22, 1, 0.36, 1) // soft "expo out"
const inOut = Easing.bezier(0.65, 0, 0.35, 1)
const lerp = (f: number, a: number, b: number, from: number, to: number, e = inOut) =>
  interpolate(f, [a, b], [from, to], { ...clamp, easing: e })
const money = (n: number) => "$" + n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })

// ---- the receipt ------------------------------------------------------------
type Line =
  | { kind: "title"; text: string }
  | { kind: "sub"; text: string }
  | { kind: "dash" }
  | { kind: "gap" }
  | { kind: "row"; label: string; count?: string; amount: string; bold?: boolean; key?: ChipKey }

type ChipKey = "tips" | "sales" | "covers" | "tipOut"

const LINES: Line[] = [
  { kind: "title", text: "Server Checkout" },
  { kind: "sub", text: "12/10/2026        11:02 PM" },
  { kind: "sub", text: "EMP 104       REV CTR DINING" },
  { kind: "dash" },
  { kind: "row", label: "GUESTS", amount: "18", bold: true, key: "covers" },
  { kind: "row", label: "CHECKS", amount: "9" },
  { kind: "dash" },
  { kind: "row", label: "W. GL - RED", count: "4", amount: "$60.00" },
  { kind: "row", label: "W. GL - WHITE", count: "2", amount: "$48.00" },
  { kind: "row", label: "APPS", count: "4", amount: "$64.00" },
  { kind: "row", label: "SOUP/SALAD", count: "5", amount: "$70.00" },
  { kind: "row", label: "ENTREES", count: "11", amount: "$532.00" },
  { kind: "row", label: "SPECIALS", count: "4", amount: "$128.50" },
  { kind: "row", label: "DESSERTS", count: "6", amount: "$48.00" },
  { kind: "row", label: "BEER", count: "4", amount: "$28.00" },
  { kind: "row", label: "MIXED DRINKS", count: "9", amount: "$206.00" },
  { kind: "gap" },
  { kind: "row", label: "NET SALES", count: "49", amount: "$1,184.50", bold: true, key: "sales" },
  { kind: "dash" },
  { kind: "row", label: "CREDIT CARDS", count: "9", amount: "$1,248.20" },
  { kind: "row", label: "CHARGE TIPS", count: "9", amount: "$241.80", bold: true, key: "tips" },
  { kind: "row", label: "TIP-OUT BUS/BAR", amount: "($35.50)", bold: true, key: "tipOut" },
  { kind: "dash" },
  { kind: "sub", text: "*** END OF REPORT ***" },
]

// Receipt layout in frame pixels (1080x1920).
const R = { x: 150, y: 540, w: 780, padTop: 64, padX: 52, lh: 44, font: 29 }
const R_H = R.padTop * 2 + LINES.length * R.lh
const lineIndex = (key: ChipKey) => LINES.findIndex((l) => l.kind === "row" && l.key === key)
const valueRight = R.x + R.w - R.padX
const lineCenterY = (i: number) => R.y + R.padTop + i * R.lh + R.lh / 2

// Highlight order on the receipt, and when each sweep starts.
const HIGHLIGHT: Array<{ key: ChipKey; at: number }> = [
  { key: "sales", at: 57 },
  { key: "tips", at: 65 },
  { key: "covers", at: 73 },
  { key: "tipOut", at: 81 },
]
const LIFT = 103 // the four numbers lift off the paper

function receiptMotion(f: number) {
  const rise = spring({ frame: f - 12, fps: 30, config: { damping: 22, stiffness: 70, mass: 1.1 } })
  const push = lerp(f, 45, LIFT, 1, 1.05, Easing.inOut(Easing.quad))
  // One camera move: the paper pans up and out as the phone pans up in.
  const pan = 1 - phonePan(f)
  return { y: (1 - rise) * 1300 - pan * PAN, z: push, blur: pan * 10, opacity: 1 - pan * 0.6, pan }
}

// The slip lies a little crooked on the table, turned about its middle.
const TILT = -1.6
const TILT_CX = R.x + R.w / 2
const TILT_CY = R.y + R_H / 2

// Where a receipt point lands in the frame at frame f.
function receiptToFrame(f: number, x: number, y: number) {
  const m = receiptMotion(f)
  const a = (TILT * Math.PI) / 180
  const dx = x - TILT_CX
  const dy = y - TILT_CY
  const rx = TILT_CX + dx * Math.cos(a) - dy * Math.sin(a)
  const ry = TILT_CY + dx * Math.sin(a) + dy * Math.cos(a)
  return { x: 540 + m.z * (rx - 540), y: 960 + m.z * (ry - 960) + m.y }
}

// A hand-torn top (ragged, uneven) and the printer's cutter along the bottom
// (nearly straight, tiny serrations). Seeded, so it is the same every frame.
function rng(seed: number) {
  return () => {
    seed = (seed * 16807) % 2147483647
    return seed / 2147483647
  }
}
function tornPath(w: number, h: number) {
  const r = rng(52101)
  const pts: string[] = []
  let x = 0
  let drift = 4
  while (x < w) {
    drift = Math.max(0, Math.min(11, drift + (r() - 0.5) * 6))
    pts.push(`${x.toFixed(1)}px ${(drift + r() * 3).toFixed(1)}px`)
    x += 3 + r() * 7
  }
  pts.push(`${w}px ${(drift + r() * 3).toFixed(1)}px`)
  for (let bx = w; bx >= 0; bx -= 5) pts.push(`${bx}px ${(h - (bx / 5) % 2 * 1.6 - r() * 0.8).toFixed(1)}px`)
  return `polygon(${pts.join(",")})`
}

// Dark walnut under the slip, lit from above. Fades as the camera pans to the phone.
const Table: React.FC<{ frame: number }> = ({ frame }) => {
  const m = receiptMotion(frame)
  return (
    <AbsoluteFill style={{ opacity: 1 - m.pan, transform: `translateY(${Math.min(0, m.y) * 0.5}px)` }}>
      <svg width={1080} height={1920} style={{ position: "absolute", inset: 0 }}>
        <filter id="wood" x="0" y="0" width="100%" height="100%">
          <feTurbulence type="fractalNoise" baseFrequency="0.0025 0.06" numOctaves={4} seed={21} />
          <feColorMatrix values="0 0 0 0.11 0.035  0 0 0 0.075 0.022  0 0 0 0.05 0.016  0 0 0 0 1" />
        </filter>
        <rect width="100%" height="100%" filter="url(#wood)" />
      </svg>
      {/* a warm pool of light where the slip lies, falling off to dark */}
      <AbsoluteFill
        style={{
          background:
            "radial-gradient(ellipse 62% 46% at 52% 52%, rgba(255,214,170,0.16), rgba(255,214,170,0.04) 55%, rgba(0,0,0,0) 75%), radial-gradient(ellipse at 50% 50%, rgba(0,0,0,0) 40%, rgba(0,0,0,0.72) 100%)",
        }}
      />
    </AbsoluteFill>
  )
}

const Receipt: React.FC<{ frame: number }> = ({ frame }) => {
  const m = receiptMotion(frame)
  const crease = R_H * 0.47
  return (
    <div
      style={{
        position: "absolute",
        inset: 0,
        transform: `translateY(${m.y}px)`,
        opacity: m.opacity,
        filter: `blur(${m.blur}px)`,
      }}
    >
      <div style={{ position: "absolute", inset: 0, transform: `scale(${m.z})`, transformOrigin: "540px 960px" }}>
        <div
          style={{
            position: "absolute",
            left: R.x,
            top: R.y,
            width: R.w,
            height: R_H,
            transform: `rotate(${TILT}deg)`,
            // a tight contact shadow and a wide soft one; the paper lifts a little at the edges
            filter: "drop-shadow(0 3px 2px rgba(0,0,0,0.55)) drop-shadow(0 26px 34px rgba(0,0,0,0.55))",
          }}
        >
          <div
            style={{
              position: "absolute",
              inset: 0,
              clipPath: tornPath(R.w, R_H),
              // thermal paper: bright, slightly cool, edges curling up and catching less light
              background:
                "linear-gradient(90deg, #d9d8d2 0%, #ecebe6 3.5%, #f6f6f2 12%, #fafaf7 45%, #f4f4ef 80%, #e6e5df 96%, #d2d1ca 100%)",
            }}
          >
            {/* soft wrinkles: paper lit from the top left */}
            <svg width={R.w} height={R_H} style={{ position: "absolute", inset: 0, mixBlendMode: "multiply", opacity: 0.55 }}>
              <filter id="wrinkle" x="0" y="0" width="100%" height="100%">
                <feTurbulence type="fractalNoise" baseFrequency="0.006 0.012" numOctaves={3} seed={9} result="bump" />
                <feDiffuseLighting in="bump" surfaceScale={3.2} lightingColor="#ffffff" diffuseConstant={1.05}>
                  <feDistantLight azimuth={235} elevation={58} />
                </feDiffuseLighting>
              </filter>
              <rect width="100%" height="100%" filter="url(#wrinkle)" />
            </svg>
            {/* fibre grain */}
            <svg width={R.w} height={R_H} style={{ position: "absolute", inset: 0, opacity: 0.16, mixBlendMode: "multiply" }}>
              <filter id="paper">
                <feTurbulence type="fractalNoise" baseFrequency="1.1 0.7" numOctaves={2} seed={7} />
                <feColorMatrix values="0 0 0 0 0.45  0 0 0 0 0.45  0 0 0 0 0.43  0 0 0 0.6 0" />
              </filter>
              <rect width="100%" height="100%" filter="url(#paper)" />
            </svg>
            {/* the fold it was carried in: a dark valley and a lit ridge, shading either side */}
            <div
              style={{
                position: "absolute",
                left: 0,
                right: 0,
                top: crease - 60,
                height: 120,
                background:
                  "linear-gradient(180deg, rgba(0,0,0,0) 0%, rgba(60,60,55,0.06) 44%, rgba(40,40,36,0.22) 49.5%, rgba(255,255,255,0.75) 50.5%, rgba(255,255,255,0.18) 56%, rgba(0,0,0,0) 100%)",
              }}
            />
            {/* overhead light falling off toward the bottom of the slip */}
            <div
              style={{
                position: "absolute",
                inset: 0,
                background:
                  "radial-gradient(ellipse 90% 60% at 45% 30%, rgba(255,250,240,0.10), rgba(0,0,0,0) 70%), linear-gradient(180deg, rgba(0,0,0,0) 55%, rgba(25,22,18,0.13) 100%)",
              }}
            />
            {/* the print, run through a thermal-ink filter */}
            <svg width={0} height={0} style={{ position: "absolute" }}>
              <filter id="thermal" x="-2%" y="-2%" width="104%" height="104%">
                <feTurbulence type="fractalNoise" baseFrequency="0.035 0.22" numOctaves={2} seed={17} result="density" />
                <feColorMatrix in="density" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 -1.6 1.45" result="mask" />
                <feComposite in="SourceGraphic" in2="mask" operator="in" />
              </filter>
            </svg>
            <div style={{ position: "absolute", inset: 0, filter: "url(#thermal)" }}>
              {LINES.map((line, i) => (
                <ReceiptLine key={i} line={line} index={i} frame={frame} />
              ))}
            </div>
            {/* print-head streaks: a few dot columns that print faint */}
            {[118, 121, 352, 506, 507, 640].map((x) => (
              <div
                key={x}
                // "lighten" leaves the paper alone and only thins the ink
                style={{ position: "absolute", top: 0, bottom: 0, left: x, width: 1.5, background: "rgb(150,150,146)", mixBlendMode: "lighten" }}
              />
            ))}
          </div>
          {/* the highlights are the ad's, laid over the paper, not printed on it */}
          {LINES.map((line, i) => (line.kind === "row" && line.key ? <Highlight key={`hl-${i}`} chip={line.key} index={i} frame={frame} /> : null))}
        </div>
      </div>
    </div>
  )
}

const Highlight: React.FC<{ chip: ChipKey; index: number; frame: number }> = ({ chip, index, frame }) => {
  const hl = HIGHLIGHT.find((h) => h.key === chip)!
  const sweep = lerp(frame, hl.at, hl.at + 12, 0, 1, ease)
  const top = R.padTop + index * R.lh
  return (
    <div
      style={{
        position: "absolute",
        left: R.padX - 14,
        top: top + 5,
        height: R.lh - 10,
        width: (R.w - R.padX * 2 + 28) * sweep,
        borderRadius: 6,
        background: "linear-gradient(90deg, rgba(47,168,102,0.22), rgba(61,220,132,0.30))",
        mixBlendMode: "multiply",
      }}
    />
  )
}

const ink = "#2b2c2e"

const ReceiptLine: React.FC<{ line: Line; index: number; frame: number }> = ({ line, index, frame }) => {
  const top = R.padTop + index * R.lh
  const base: React.CSSProperties = {
    position: "absolute",
    left: R.padX,
    right: R.padX,
    top,
    height: R.lh,
    display: "flex",
    alignItems: "center",
    fontFamily: mono,
    fontSize: R.font,
    color: ink,
    letterSpacing: 1.2,
    // thermal dots bleed a touch into the paper
    textShadow: "0 0 0.7px rgba(43,44,46,0.6)",
  }
  if (line.kind === "gap") return null
  if (line.kind === "dash")
    return (
      <div style={{ ...base, justifyContent: "center" }}>
        <div style={{ width: "100%", height: 0, borderTop: `2.5px dashed rgba(43,44,46,0.8)` }} />
      </div>
    )
  if (line.kind === "title")
    // printers do a big heading as double width and height
    return <div style={{ ...base, justifyContent: "center", fontSize: R.font * 1.5, letterSpacing: 2, WebkitTextStroke: "0.6px " + ink }}>{line.text}</div>
  if (line.kind === "sub")
    return <div style={{ ...base, justifyContent: "center", whiteSpace: "pre" }}>{line.text}</div>

  // The amount leaves the paper as its chip lifts: one copy at a time.
  const gone = line.key ? lerp(frame, LIFT, LIFT + 4, 1, 0, Easing.linear) : 1
  return (
    <>
      {/* emphasized rows: the printer strikes each dot twice */}
      <div style={{ ...base, WebkitTextStroke: line.bold ? "0.7px " + ink : undefined }}>
        <span style={{ flex: 1 }}>{line.label}</span>
        {line.count ? <span style={{ width: 90, textAlign: "right" }}>{line.count}</span> : null}
        <span style={{ width: 230, textAlign: "right", opacity: gone }}>{line.amount}</span>
      </div>
    </>
  )
}

// ---- the phone ---------------------------------------------------------------
// public/w2/form-clean.png: 1206 wide, the app's header in its top 352 rows,
// then the Add entry form. The screen shows its first 2622 rows.
const SRC_W = 1206
const SCREEN_ROWS = 2622
const S = 1560 / SCREEN_ROWS // frame px per source px before the camera

// Source-pixel spots measured from the capture.
const FIELD = {
  tips: { y: 923, right: 1042, cover: [866, 890, 1062, 957], ph: "0.00" },
  sales: { y: 1864, right: 1042, cover: [700, 1832, 1062, 1896], ph: "0.00" },
  covers: { y: 2056, right: 1042, cover: [700, 2024, 1062, 2088], ph: "0" },
  tipOut: { y: 2248, right: 1042, cover: [700, 2216, 1062, 2280], ph: "0.00" },
} as const
const SUMMARY_COVER = [120, 2368, 1094, 2566]
const TIP_PCT_WORD = { x0: 528, x1: 646, y: 2397 }

const PHONE_IN = LIFT - 2
const PAN = 2300
const PAN_LEN = 36
// How much of the pan is still to go: 1 before it starts, 0 once the phone is in.
function phonePan(f: number) {
  return 1 - lerp(f, PHONE_IN, PHONE_IN + PAN_LEN, 0, 1, Easing.bezier(0.45, 0, 0.15, 1))
}
// Each number leaves the paper and drops into its field as the phone arrives.
const FLY: Record<ChipKey, number> = { tips: LIFT + 3, sales: LIFT + 7, covers: LIFT + 11, tipOut: LIFT + 15 }
const FLY_LEN = 30
const SUMMARY_AT = FLY.tipOut + FLY_LEN + 4
const PUSH = [SUMMARY_AT + 27, SUMMARY_AT + 59] as const
const HERO = [PUSH[1] + 4, PUSH[1] + 32] as const
const STATS = HERO[1] + 22
const END = STATS + 96
export const SHIFT_STATS_DURATION = END + 84

function cam(f: number) {
  return {
    z: lerp(f, PUSH[0], PUSH[1], 1.2, 1.9),
    fy: lerp(f, PUSH[0], PUSH[1], 1590, 2330),
    // in frame px, divided by the zoom so phone and paper pan at one speed
    rise: (phonePan(f) * PAN) / 1.2,
  }
}

function phoneToFrame(f: number, sx: number, sy: number) {
  const c = cam(f)
  return { x: 540 + c.z * (sx - SRC_W / 2) * S, y: 960 + c.z * ((sy - c.fy) * S + c.rise) }
}

const Phone: React.FC<{ frame: number }> = ({ frame }) => {
  const c = cam(frame)
  const screenW = SRC_W * S
  const screenH = SCREEN_ROWS * S
  const bezel = 13
  const dim = lerp(frame, HERO[0], HERO[1], 0, 1)
  const out = lerp(frame, STATS - 6, STATS + 10, 0, 1)
  const reveal = (k: ChipKey) => (frame >= FLY[k] + FLY_LEN ? 0 : 1)
  const placeholder = (k: ChipKey) => lerp(frame, FLY[k] + FLY_LEN - 14, FLY[k] + FLY_LEN - 7, 1, 0, Easing.linear)
  const summary = lerp(frame, SUMMARY_AT, SUMMARY_AT + 14, 0, 1, ease)
  if (out >= 1) return null
  return (
    <div
      style={{
        position: "absolute",
        inset: 0,
        transform: `scale(${c.z})`,
        transformOrigin: "540px 960px",
        opacity: 1 - out,
        filter: `blur(${dim * 9 + out * 10}px) brightness(${1 - dim * 0.6})`,
      }}
    >
      <div
        style={{
          position: "absolute",
          left: 540 - screenW / 2 - bezel,
          top: 960 - c.fy * S + c.rise - bezel,
          width: screenW + bezel * 2,
          height: screenH + bezel * 2,
          borderRadius: 112,
          padding: bezel,
          background: "linear-gradient(150deg, #5b6166 0%, #2a2f33 30%, #16191b 62%, #3d4347 100%)",
          boxShadow:
            "0 60px 140px rgba(0,0,0,0.7), 0 0 0 2px rgba(255,255,255,0.10) inset, 0 0 90px rgba(47,168,102,0.18)",
        }}
      >
        <div style={{ width: screenW, height: screenH, borderRadius: 100, overflow: "hidden", position: "relative", background: "#16191b" }}>
          <Img src={staticFile("w2/form-clean.png")} style={{ position: "absolute", left: 0, top: 0, width: screenW }} />
          {(Object.keys(FIELD) as ChipKey[]).map((k) => {
            const fld = FIELD[k]
            const [x0, y0, x1, y1] = fld.cover
            const o = reveal(k)
            if (o <= 0) return null
            return (
              <div
                key={k}
                style={{
                  position: "absolute",
                  left: x0 * S,
                  top: y0 * S,
                  width: (x1 - x0) * S,
                  height: (y1 - y0) * S,
                  background: "rgb(53,62,68)",
                  opacity: o,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "flex-end",
                  paddingRight: (x1 - fld.right - 3) * S,
                  fontFamily,
                  fontSize: 51 * S,
                  color: `rgba(160,168,163,${placeholder(k)})`,
                  fontVariantNumeric: "tabular-nums",
                }}
              >
                {fld.ph}
              </div>
            )
          })}
          {/* the green pulse where each number lands */}
          {(Object.keys(FIELD) as ChipKey[]).map((k) => {
            const p = lerp(frame, FLY[k] + FLY_LEN - 4, FLY[k] + FLY_LEN + 18, 0, 1, Easing.out(Easing.quad))
            if (p <= 0 || p >= 1) return null
            const y = FIELD[k].y
            return (
              <div
                key={`pulse-${k}`}
                style={{
                  position: "absolute",
                  left: 111 * S,
                  top: (y - 71) * S,
                  width: (1094 - 111) * S,
                  height: 142 * S,
                  borderRadius: 70 * S,
                  boxShadow: `0 0 0 ${3 + p * 4}px rgba(61,220,132,${0.85 * (1 - p)}), 0 0 ${30 * (1 - p)}px rgba(61,220,132,${0.6 * (1 - p)})`,
                }}
              />
            )
          })}
          {/* the summary lines appear once every number is in */}
          <div
            style={{
              position: "absolute",
              left: SUMMARY_COVER[0] * S,
              top: SUMMARY_COVER[1] * S,
              width: (SUMMARY_COVER[2] - SUMMARY_COVER[0]) * S,
              height: (SUMMARY_COVER[3] - SUMMARY_COVER[1]) * S,
              background: "rgb(40,48,53)",
              opacity: 1 - summary,
            }}
          />
          {/* the tip % leaves the form as it lifts into the hero */}
          {frame >= HERO[0] ? (
            <div
              style={{
                position: "absolute",
                left: TIP_PCT_WORD.x0 * S,
                top: (TIP_PCT_WORD.y - 18) * S,
                width: (TIP_PCT_WORD.x1 - TIP_PCT_WORD.x0) * S,
                height: 36 * S,
                background: "rgb(40,48,53)",
              }}
            />
          ) : null}
        </div>
      </div>
    </div>
  )
}

// ---- chips: the receipt's numbers on their way into the form -------------------
const CHIP_TEXT: Record<ChipKey, string> = { tips: "$241.80", sales: "$1,184.50", covers: "18", tipOut: "$35.50" }

const Chip: React.FC<{ k: ChipKey; frame: number }> = ({ k, frame }) => {
  if (frame < LIFT) return null
  const start = receiptToFrame(LIFT, valueRight, lineCenterY(lineIndex(k)))
  const lift = lerp(frame, LIFT, LIFT + 8, 0, 1, ease)
  // it rises a touch off the paper before it goes
  const spread: Record<ChipKey, number> = { covers: -14, sales: -14, tips: -22, tipOut: 22 }
  const hover = { x: start.x, y: start.y + spread[k] * lift }
  const t = lerp(frame, FLY[k], FLY[k] + FLY_LEN, 0, 1, inOut)
  const end = phoneToFrame(frame, FIELD[k].right, FIELD[k].y)
  // a gentle arc out to the side and down
  const ctrl = { x: Math.max(hover.x, end.x) + 70, y: (hover.y + end.y) / 2 }
  const x = (1 - t) * (1 - t) * hover.x + 2 * (1 - t) * t * ctrl.x + t * t * end.x
  const y = (1 - t) * (1 - t) * hover.y + 2 * (1 - t) * t * ctrl.y + t * t * end.y
  const z = cam(frame).z
  const endSize = 51 * S * z
  const size = interpolate(t, [0, 1], [R.font * 1.05 * (1 + 0.2 * lift), endSize], clamp)
  const glass = 1 - interpolate(t, [0.55, 0.95], [0, 1], clamp)
  const fade = frame >= FLY[k] + FLY_LEN ? 0 : 1
  const padX = size * 0.5 * glass
  if (fade <= 0) return null
  const textColor = interpolate(t, [0, 0.5], [0, 1], clamp)
  return (
    <div
      style={{
        position: "absolute",
        left: x,
        top: y,
        transform: `translate(calc(-100% + ${padX}px), -50%)`,
        opacity: fade,
        padding: `${size * 0.3 * glass}px ${padX}px`,
        lineHeight: 1,
        borderRadius: 999,
        background: `rgba(18,24,22,${0.82 * glass * lift})`,
        border: `${2 * glass * lift}px solid rgba(61,220,132,${0.7 * glass})`,
        boxShadow: `0 ${18 * glass}px ${50 * glass}px rgba(0,0,0,${0.5 * glass * lift}), 0 0 ${40 * glass * lift}px rgba(61,220,132,${0.35 * glass})`,
        fontFamily: t > 0.5 ? fontFamily : mono,
        fontWeight: t > 0.5 ? 400 : 600,
        fontSize: size,
        color: textColor > 0.5 ? C.text : `rgb(${38 + 198 * lift},${38 + 197 * lift},${36 + 194 * lift})`,
        whiteSpace: "nowrap",
        fontVariantNumeric: "tabular-nums",
      }}
    >
      {t > 0.5 ? CHIP_TEXT[k].replace(/[$,]/g, "") : CHIP_TEXT[k]}
    </div>
  )
}

// ---- tip % hero, then the stat sheet ------------------------------------------
const HeroTipPct: React.FC<{ frame: number }> = ({ frame }) => {
  if (frame < HERO[0]) return null
  const startPt = phoneToFrame(HERO[0], (TIP_PCT_WORD.x0 + TIP_PCT_WORD.x1) / 2, TIP_PCT_WORD.y)
  const startSize = 36 * S * cam(HERO[0]).z
  const p = lerp(frame, HERO[0], HERO[1], 0, 1, Easing.bezier(0.5, 0, 0.1, 1))
  const q = lerp(frame, STATS, STATS + 20, 0, 1, inOut) // moves up for the stat sheet
  const out = lerp(frame, END - 4, END + 12, 0, 1)
  const x = interpolate(p, [0, 1], [startPt.x, 540])
  const y = interpolate(p, [0, 1], [startPt.y, 840]) + q * (400 - 840)
  const size = interpolate(p, [0, 1], [startSize, 300]) * (1 - q * 0.42)
  const label = lerp(frame, HERO[1] - 8, HERO[1] + 8, 0, 1, ease) * (1 - out)
  const sub = lerp(frame, HERO[1] + 2, HERO[1] + 16, 0, 1, ease) * (1 - q)
  const glow = 0.25 + 0.55 * p
  return (
    <AbsoluteFill style={{ opacity: 1 - out, filter: `blur(${out * 12}px)` }}>
      <div
        style={{
          position: "absolute",
          left: x,
          top: y - size * 0.86 - 10,
          transform: "translate(-50%, -100%)",
          fontFamily,
          fontWeight: 500,
          fontSize: 34 * (1 - q * 0.25),
          letterSpacing: 8,
          color: C.muted,
          opacity: label,
        }}
      >
        TIP %
      </div>
      <div
        style={{
          position: "absolute",
          left: x,
          top: y,
          transform: "translate(-50%, -50%)",
          fontFamily,
          fontWeight: interpolate(p, [0, 1], [500, 650]),
          fontSize: size,
          letterSpacing: -0.045 * size,
          color: p > 0.2 ? C.text : "#ECEBE6",
          fontVariantNumeric: "tabular-nums",
          whiteSpace: "nowrap",
          textShadow: `0 0 ${60 * glow}px rgba(61,220,132,${0.45 * glow})`,
          backgroundImage: "linear-gradient(180deg, #FFFFFF 10%, #CFEBDB 70%, #8FD9AE 100%)",
          WebkitBackgroundClip: "text",
          WebkitTextFillColor: p > 0.3 ? "transparent" : undefined,
        }}
      >
        20.4%
      </div>
      <div
        style={{
          position: "absolute",
          left: 540,
          top: y + size * 0.62,
          transform: `translate(-50%, ${(1 - sub) * 20}px)`,
          fontFamily,
          fontWeight: 300,
          fontSize: 44,
          color: C.text,
          opacity: sub,
          whiteSpace: "nowrap",
        }}
      >
        of <b style={{ fontWeight: 600 }}>$1,184.50</b> in sales
      </div>
    </AbsoluteFill>
  )
}

const TILES: Array<{ label: string; value: number; fmt: (n: number) => string; accent?: boolean; sign?: string }> = [
  { label: "TOTAL TIPS", value: SHIFT.tips, fmt: money },
  { label: "SALES", value: SHIFT.sales, fmt: money },
  { label: "TIPPED OUT", value: SHIFT.tipOut, fmt: (n) => "−" + money(n) },
  { label: "YOU KEPT", value: SHIFT.kept, fmt: money, accent: true },
  { label: "COVERS", value: SHIFT.covers, fmt: (n) => Math.round(n).toString() },
  { label: "PER COVER", value: SHIFT.perCover, fmt: money },
]

const StatSheet: React.FC<{ frame: number }> = ({ frame }) => {
  const { fps } = useVideoConfig()
  if (frame < STATS) return null
  const out = lerp(frame, END - 4, END + 12, 0, 1)
  const colW = 456
  const rowH = 196
  const gap = 26
  const left = (1080 - colW * 2 - gap) / 2
  const top = 620
  return (
    <AbsoluteFill style={{ opacity: 1 - out, filter: `blur(${out * 12}px)` }}>
      {TILES.map((tile, i) => {
        const at = STATS + 8 + i * 4
        const p = spring({ frame: frame - at, fps, config: { damping: 17, stiffness: 150, mass: 0.8 } })
        const count = lerp(frame, at, at + 22, 0, 1, Easing.out(Easing.cubic))
        const col = i % 2
        const row = Math.floor(i / 2)
        return (
          <div
            key={tile.label}
            style={{
              position: "absolute",
              left: left + col * (colW + gap),
              top: top + row * (rowH + gap),
              width: colW,
              height: rowH,
              borderRadius: 34,
              boxSizing: "border-box",
              padding: "30px 34px",
              background: tile.accent
                ? "linear-gradient(160deg, rgba(47,168,102,0.30), rgba(14,91,70,0.32))"
                : "linear-gradient(160deg, rgba(40,48,53,0.86), rgba(24,30,33,0.86))",
              border: `2px solid ${tile.accent ? "rgba(61,220,132,0.65)" : "rgba(236,235,230,0.10)"}`,
              boxShadow: tile.accent
                ? "0 30px 80px rgba(0,0,0,0.45), 0 0 60px rgba(61,220,132,0.28)"
                : "0 30px 80px rgba(0,0,0,0.45)",
              opacity: Math.min(1, p * 1.4),
              transform: `translateY(${(1 - p) * 70}px) scale(${0.92 + 0.08 * p})`,
              filter: `blur(${(1 - Math.min(1, p)) * 8}px)`,
              display: "flex",
              flexDirection: "column",
              justifyContent: "space-between",
            }}
          >
            <div style={{ fontFamily, fontSize: 25, fontWeight: 500, letterSpacing: 4, color: tile.accent ? "#9FE8BD" : C.muted }}>
              {tile.label}
            </div>
            <div
              style={{
                fontFamily,
                fontSize: 70,
                fontWeight: 600,
                letterSpacing: -2,
                color: tile.accent ? C.greenBright : C.text,
                fontVariantNumeric: "tabular-nums",
                textShadow: tile.accent ? "0 0 30px rgba(61,220,132,0.45)" : "none",
              }}
            >
              {tile.fmt(tile.value * count)}
            </div>
          </div>
        )
      })}
    </AbsoluteFill>
  )
}

const EndCard: React.FC<{ frame: number }> = ({ frame }) => {
  if (frame < END) return null
  const f = frame - END
  const p = spring({ frame: f - 6, fps: 30, config: { damping: 18, stiffness: 100 } })
  const cta = spring({ frame: f - 30, fps: 30, config: { damping: 18, stiffness: 110 } })
  return (
    <AbsoluteFill style={{ alignItems: "center" }}>
      <div
        style={{
          position: "absolute",
          top: 560,
          transform: `scale(${0.75 + 0.25 * p})`,
          opacity: p,
          filter: `blur(${(1 - p) * 18}px)`,
        }}
      >
        <Img
          src={staticFile("brand-logo.png")}
          style={{
            width: 300,
            height: 300,
            borderRadius: 68,
            boxShadow: "0 30px 90px rgba(0,0,0,0.6), 0 0 80px rgba(47,168,102,0.35), inset 0 0 0 2px rgba(255,255,255,0.1)",
          }}
        />
      </div>
      <div style={{ position: "absolute", top: 960, width: 1000 }}>
        <Words text="Know your night." delay={END + 12} size={84} weight={500} />
      </div>
      <div style={{ position: "absolute", top: 1072, width: 1000 }}>
        <Words text="Every shift. **Every stat.**" delay={END + 22} size={52} weight={300} />
      </div>
      <div
        style={{
          position: "absolute",
          top: 1250,
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          gap: 26,
          opacity: cta,
          transform: `translateY(${(1 - cta) * 30}px)`,
        }}
      >
        <div
          style={{
            background: C.text,
            color: C.charcoal,
            fontFamily,
            fontWeight: 700,
            fontSize: 38,
            padding: "24px 56px",
            borderRadius: 999,
            boxShadow: "0 20px 60px rgba(0,0,0,0.5)",
          }}
        >
          Download free
        </div>
        <div style={{ fontFamily, fontSize: 30, color: C.muted, letterSpacing: 0.6 }}>On iPhone and the web</div>
      </div>
    </AbsoluteFill>
  )
}

// Film grain: a whisper of moving noise so the dark gradients don't band.
const Grain: React.FC<{ frame: number }> = ({ frame }) => (
  <svg width={1080} height={1920} style={{ position: "absolute", inset: 0, opacity: 0.07, mixBlendMode: "overlay", pointerEvents: "none" }}>
    <filter id="grain">
      <feTurbulence type="fractalNoise" baseFrequency="0.85" numOctaves={2} seed={Math.floor(frame / 2) % 50} />
      <feColorMatrix type="saturate" values="0" />
    </filter>
    <rect width="100%" height="100%" filter="url(#grain)" />
  </svg>
)

// Captions sit on a soft shade so they stay readable over the phone.
const Caption: React.FC<{ frame: number; from: number; to: number; top: number; children: React.ReactNode }> = ({ frame, from, to, top, children }) => {
  if (frame < from || frame > to) return null
  const out = lerp(frame, to - 10, to, 0, 1, Easing.linear)
  return (
    <div style={{ position: "absolute", left: 0, right: 0, top, opacity: 1 - out, filter: `blur(${out * 8}px)` }}>
      <div
        style={{
          position: "absolute",
          left: 0,
          right: 0,
          top: -90,
          height: 300,
          background: "radial-gradient(ellipse 60% 50% at 50% 50%, rgba(8,11,12,0.78), rgba(8,11,12,0))",
        }}
      />
      <div style={{ position: "relative", padding: "0 70px" }}>{children}</div>
    </div>
  )
}

export const ShiftStats: React.FC = () => {
  const frame = useCurrentFrame()
  const glow = 0.32 + lerp(frame, HERO[0], HERO[1], 0, 0.25) - lerp(frame, END, END + 20, 0, 0.1)
  return (
    <AbsoluteFill style={{ backgroundColor: C.bg, overflow: "hidden" }}>
      <Aurora glow={glow} streaks={false} />
      {/* a soft overhead pool of light on the table */}
      <AbsoluteFill
        style={{
          background: "radial-gradient(ellipse 55% 42% at 50% 46%, rgba(236,235,230,0.07), rgba(0,0,0,0) 70%)",
          opacity: 1 - lerp(frame, LIFT, LIFT + 30, 0, 1),
        }}
      />
      {frame < LIFT + 40 ? <Table frame={frame} /> : null}
      {frame < LIFT + 34 ? <Receipt frame={frame} /> : null}
      {frame >= PHONE_IN - 2 ? <Phone frame={frame} /> : null}
      {(Object.keys(FLY) as ChipKey[]).map((k) => (
        <Chip key={k} k={k} frame={frame} />
      ))}
      <HeroTipPct frame={frame} />
      <StatSheet frame={frame} />
      <EndCard frame={frame} />

      <Caption frame={frame} from={0} to={LIFT + 8} top={250}>
        <Words text="See what I made **tonight.**" delay={4} size={78} weight={500} />
      </Caption>
      <Caption frame={frame} from={PHONE_IN + 14} to={PUSH[0] + 6} top={1745}>
        <Words text="Every number, **right where it goes.**" delay={PHONE_IN + 16} size={52} weight={400} />
      </Caption>
      <Caption frame={frame} from={STATS + 30} to={END + 2} top={1400}>
        <Words text="Your whole shift, **at a glance.**" delay={STATS + 32} size={58} weight={400} />
      </Caption>
      <Grain frame={frame} />
    </AbsoluteFill>
  )
}
