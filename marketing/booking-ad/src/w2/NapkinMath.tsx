import React from "react"
import { AbsoluteFill, Easing, Img, interpolate, spring, staticFile, useCurrentFrame } from "remotion"
import { loadFont as loadHand } from "@remotion/google-fonts/Caveat"
import { Aurora } from "../components/backdrop"
import { Words, clamp } from "../components/motion"
import { C, fontFamily } from "../theme"

// "Napkin math." A ~21 s vertical ad for the new W-2 features:
//  1. a server's after-close napkin math that never comes out,
//  2. a tip sheet screenshot: its numbers lift off into a saved shift,
//     the other servers' lines add up into "Tipped out" on their own,
//  3. cash said out loud drops into the shift,
//  4. the night lands on December, and the month forecast checks the goal,
//  5. end card.
// Every number and name is invented. The money adds up:
//   kept 206.30 = 241.80 card tips − 35.50 tipped out (14.50 + 12.00 + 9.00)
//   with 40.00 cash: 246.30. December so far 2,158 + rest 2,702 = 4,860 = 108% of a 4,500 goal.

const { fontFamily: hand } = loadHand("normal", { weights: ["500", "600"], subsets: ["latin"] })

const ease = Easing.bezier(0.22, 1, 0.36, 1)
const inOut = Easing.bezier(0.65, 0, 0.35, 1)
const lerp = (f: number, a: number, b: number, from: number, to: number, e = inOut) =>
  interpolate(f, [a, b], [from, to], { ...clamp, easing: e })
const money = (n: number) => "$" + n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const whole = (n: number) => "$" + Math.round(n).toLocaleString("en-US")
const sp = (f: number, d = 18, s = 120) => spring({ frame: f, fps: 30, config: { damping: d, stiffness: s, mass: 0.9 } })

// ---- timing (frames at 30 fps) -------------------------------------------------
const NAPKIN_OUT = [92, 112] as const
const SHEET_IN = 106
const SCAN = [130, 154] as const
const CARD_IN = 134
const FLY_LEN = 28
const FLY = { sales: 158, tips: 162, kept: 166, bus: 172, bar: 176, host: 180 } as const
type FlyKey = keyof typeof FLY
const SHEET_OUT = [208, 228] as const
const BANNER = [212, 262] as const
const CARD_UP = [256, 282] as const
const MIC_IN = 268
const SAY = [284, 292, 300, 308] as const
const CASH_FLY = 318
const CASH_LEN = 26
const KEPT_COUNT = [CASH_FLY + CASH_LEN, CASH_FLY + CASH_LEN + 22] as const
const CARD_OUT = [380, 400] as const
const TODAY_FLY = 384
const TODAY_LEN = 30
const CAL_IN = 378
const TOTALS = 430
const CAL_OUT = [524, 540] as const
const END = 532
export const NAPKIN_DURATION = END + 104

// ---- the shift ---------------------------------------------------------------------
const SHIFT = { sales: 1184.5, tips: 241.8, kept: 206.3, cash: 40, others: { bus: 14.5, bar: 12, host: 9 } }
const TIPPED_OUT = SHIFT.others.bus + SHIFT.others.bar + SHIFT.others.host // 35.50
const KEPT_WITH_CASH = SHIFT.kept + SHIFT.cash // 246.30

// ---- backdrop -------------------------------------------------------------------------
const Grain: React.FC<{ frame: number }> = ({ frame }) => (
  <svg width={1080} height={1920} style={{ position: "absolute", inset: 0, opacity: 0.07, mixBlendMode: "overlay", pointerEvents: "none" }}>
    <filter id="nm-grain">
      <feTurbulence type="fractalNoise" baseFrequency="0.85" numOctaves={2} seed={Math.floor(frame / 2) % 50} />
      <feColorMatrix type="saturate" values="0" />
    </filter>
    <rect width="100%" height="100%" filter="url(#nm-grain)" />
  </svg>
)

// The bar top the napkin lies on: dark wood, a warm pool of light.
const BarTop: React.FC<{ frame: number }> = ({ frame }) => {
  const out = lerp(frame, NAPKIN_OUT[0], NAPKIN_OUT[1] + 8, 0, 1)
  if (out >= 1) return null
  return (
    <AbsoluteFill style={{ opacity: 1 - out }}>
      <svg width={1080} height={1920} style={{ position: "absolute", inset: 0 }}>
        <filter id="nm-wood" x="0" y="0" width="100%" height="100%">
          <feTurbulence type="fractalNoise" baseFrequency="0.06 0.0025" numOctaves={4} seed={33} />
          <feColorMatrix values="0 0 0 0.11 0.035  0 0 0 0.075 0.022  0 0 0 0.05 0.016  0 0 0 0 1" />
        </filter>
        <rect width="100%" height="100%" filter="url(#nm-wood)" />
      </svg>
      <AbsoluteFill
        style={{
          background:
            "radial-gradient(ellipse 60% 40% at 50% 54%, rgba(255,210,160,0.17), rgba(255,210,160,0.04) 55%, rgba(0,0,0,0) 75%), radial-gradient(ellipse at 50% 50%, rgba(0,0,0,0) 40%, rgba(0,0,0,0.75) 100%)",
        }}
      />
    </AbsoluteFill>
  )
}

// ---- 1. the napkin ---------------------------------------------------------------------
const NAP = { x: 170, y: 600, size: 740, tilt: 3.2 }
const INK = "#1f3c8c"

// Each handwritten line writes itself on, left to right.
const NAP_LINES: Array<{ text: React.ReactNode; y: number; at: number; len: number; size?: number }> = [
  { text: <>tips &nbsp;241.80</>, y: 120, at: 8, len: 14 },
  { text: <>− bussers &nbsp;?</>, y: 222, at: 22, len: 12 },
  { text: <>− bar &nbsp;?</>, y: 312, at: 34, len: 9 },
  { text: <>− host &nbsp;?</>, y: 402, at: 43, len: 9 },
  { text: <>= 211? &nbsp;206?</>, y: 540, at: 58, len: 13, size: 92 },
]

const Napkin: React.FC<{ frame: number }> = ({ frame }) => {
  const rise = sp(frame - 2, 20, 80)
  const out = lerp(frame, NAPKIN_OUT[0], NAPKIN_OUT[1], 0, 1, Easing.in(Easing.cubic))
  if (out >= 1) return null
  // pen marks drawn as strokes
  const draw = (at: number, len: number) => lerp(frame, at, at + len, 1, 0, Easing.inOut(Easing.quad))
  const rule = draw(52, 6)
  const strike = draw(74, 5)
  const circle = draw(80, 10)
  return (
    <div
      style={{
        position: "absolute",
        left: NAP.x,
        top: NAP.y,
        width: NAP.size,
        height: NAP.size,
        transform: `translateY(${(1 - rise) * 900 + out * 1100}px) rotate(${NAP.tilt + out * 14}deg) scale(${1 - out * 0.2})`,
        filter: `blur(${out * 10}px) drop-shadow(0 4px 3px rgba(0,0,0,0.5)) drop-shadow(0 30px 40px rgba(0,0,0,0.55))`,
        opacity: 1 - out * 0.4,
      }}
    >
      {/* paper: soft, a little warm, embossed border */}
      <div
        style={{
          position: "absolute",
          inset: 0,
          borderRadius: 6,
          background: "linear-gradient(135deg, #f3efe6 0%, #f8f5ee 40%, #efeae0 100%)",
          overflow: "hidden",
        }}
      >
        <svg width={NAP.size} height={NAP.size} style={{ position: "absolute", inset: 0, mixBlendMode: "multiply", opacity: 0.5 }}>
          <filter id="nm-tissue" x="0" y="0" width="100%" height="100%">
            <feTurbulence type="fractalNoise" baseFrequency="0.02 0.03" numOctaves={3} seed={4} result="b" />
            <feDiffuseLighting in="b" surfaceScale={2} lightingColor="#fff" diffuseConstant={1.05}>
              <feDistantLight azimuth={230} elevation={60} />
            </feDiffuseLighting>
          </filter>
          <rect width="100%" height="100%" filter="url(#nm-tissue)" />
        </svg>
        {/* the fold lines it came out of the stack with */}
        <div style={{ position: "absolute", left: NAP.size / 2 - 1, top: 0, bottom: 0, width: 2, background: "linear-gradient(90deg, rgba(0,0,0,0.06), rgba(255,255,255,0.7))" }} />
        <div style={{ position: "absolute", top: NAP.size / 2 - 1, left: 0, right: 0, height: 2, background: "linear-gradient(180deg, rgba(0,0,0,0.06), rgba(255,255,255,0.7))" }} />
        {/* embossed border */}
        <div style={{ position: "absolute", inset: 28, border: "3px solid rgba(160,150,130,0.22)", borderRadius: 4, boxShadow: "inset 0 1px 0 rgba(255,255,255,0.8), 0 1px 0 rgba(255,255,255,0.8)" }} />
        <div style={{ position: "absolute", inset: 42, border: "1.5px dashed rgba(160,150,130,0.25)", borderRadius: 2 }} />
      </div>
      {/* the pen */}
      <div style={{ position: "absolute", inset: 0, transform: "rotate(-2deg)" }}>
        {NAP_LINES.map((l, i) => {
          const p = lerp(frame, l.at, l.at + l.len, 0, 1, Easing.linear)
          return (
            <div
              key={i}
              style={{
                position: "absolute",
                left: 96,
                top: l.y - (l.size ?? 80) * 0.6,
                fontFamily: hand,
                fontWeight: 600,
                fontSize: l.size ?? 80,
                color: INK,
                whiteSpace: "nowrap",
                clipPath: `inset(-20px ${(1 - p) * 100}% -20px -20px)`,
                textShadow: "0 0 0.8px rgba(31,60,140,0.7)",
              }}
            >
              {l.text}
            </div>
          )
        })}
        <svg width={NAP.size} height={NAP.size} style={{ position: "absolute", inset: 0, overflow: "visible" }}>
          {/* the line under the sum */}
          <path d="M 90 455 C 250 448, 420 462, 560 450" stroke={INK} strokeWidth={6} fill="none" strokeLinecap="round" pathLength={1} strokeDasharray={1} strokeDashoffset={rule} />
          {/* crossing out the first guess */}
          <path d="M 170 528 C 230 516, 290 530, 345 512" stroke={INK} strokeWidth={6} fill="none" strokeLinecap="round" pathLength={1} strokeDasharray={1} strokeDashoffset={strike} />
          {/* the second guess circled twice, then a question mark */}
          <path
            d="M 470 470 C 360 470, 355 585, 470 590 C 590 595, 600 480, 480 470 C 420 466, 390 500, 400 520"
            stroke={INK}
            strokeWidth={5}
            fill="none"
            strokeLinecap="round"
            pathLength={1}
            strokeDasharray={1}
            strokeDashoffset={circle}
          />
        </svg>
        <div
          style={{
            position: "absolute",
            left: 590,
            top: 420,
            fontFamily: hand,
            fontWeight: 600,
            fontSize: 130,
            color: INK,
            opacity: lerp(frame, 88, 90, 0, 1, Easing.linear),
            transform: `rotate(12deg) scale(${0.8 + 0.2 * sp(frame - 88, 12, 200)})`,
          }}
        >
          ?
        </div>
      </div>
    </div>
  )
}

// ---- 2. the tip sheet screenshot ----------------------------------------------------------
const SHEET = { x: 170, y: 330, w: 740, h: 640 }
const SHEET_RIGHT = SHEET.x + SHEET.w - 44
type SheetRow = { label: string; value: number; y: number; key?: FlyKey; you?: boolean; bold?: boolean }
const SHEET_ROWS: SheetRow[] = [
  { label: "Total Sales", value: SHIFT.sales, y: 160, key: "sales", bold: true },
  { label: "Charge Tips", value: SHIFT.tips, y: 228, key: "tips", bold: true },
  { label: "You", value: SHIFT.kept, y: 372, key: "kept", you: true },
  { label: "J. Ortiz · Busser", value: SHIFT.others.bus, y: 438, key: "bus" },
  { label: "M. Lee · Bar", value: SHIFT.others.bar, y: 504, key: "bar" },
  { label: "R. Shah · Host", value: SHIFT.others.host, y: 570, key: "host" },
]

const TipSheet: React.FC<{ frame: number }> = ({ frame }) => {
  if (frame < SHEET_IN) return null
  const p = sp(frame - SHEET_IN, 17, 110)
  const out = lerp(frame, SHEET_OUT[0], SHEET_OUT[1], 0, 1)
  if (out >= 1) return null
  const scan = lerp(frame, SCAN[0], SCAN[1], 0, 1, Easing.inOut(Easing.quad))
  const scanOn = frame >= SCAN[0] && frame <= SCAN[1] + 6
  return (
    <div
      style={{
        position: "absolute",
        left: SHEET.x,
        top: SHEET.y,
        width: SHEET.w,
        height: SHEET.h,
        transform: `translateY(${(1 - p) * -120 - out * 260}px) scale(${0.86 + 0.14 * p - out * 0.08}) rotate(${(1 - p) * -4}deg)`,
        opacity: Math.min(1, p * 1.5) * (1 - out),
        filter: `blur(${(1 - Math.min(1, p)) * 14 + out * 12}px)`,
      }}
    >
      {/* a phone screenshot: white page, rounded corners, a thin frame */}
      <div
        style={{
          position: "absolute",
          inset: 0,
          borderRadius: 40,
          background: "#fbfbf9",
          overflow: "hidden",
          boxShadow: "0 50px 120px rgba(0,0,0,0.6), 0 0 0 10px rgba(30,35,38,0.95), 0 0 0 12px rgba(255,255,255,0.12)",
        }}
      >
        <div style={{ position: "absolute", left: 44, right: 44, top: 44, display: "flex", justifyContent: "space-between", alignItems: "baseline", fontFamily }}>
          <span style={{ fontSize: 40, fontWeight: 700, color: "#1d2326", letterSpacing: -0.5 }}>Tip Report</span>
          <span style={{ fontSize: 28, color: "#6c7378" }}>Fri 12/11 · PM</span>
        </div>
        <div style={{ position: "absolute", left: 44, right: 44, top: 108, height: 2, background: "#e4e4df" }} />
        <div style={{ position: "absolute", left: 44, right: 44, top: 290, height: 2, background: "#e4e4df" }} />
        <div style={{ position: "absolute", left: 44, top: 310, fontFamily, fontSize: 24, fontWeight: 600, letterSpacing: 3, color: "#8a9095" }}>TIP-OUT</div>
        {SHEET_ROWS.map((r) => {
          const gone = r.key ? lerp(frame, FLY[r.key], FLY[r.key] + 4, 1, 0, Easing.linear) : 1
          // rows light up as the scan passes them
          const lit = scanOn ? lerp(scan, (r.y - 40) / SHEET.h, (r.y + 10) / SHEET.h, 0, 1, Easing.linear) : frame > SCAN[1] ? 1 : 0
          return (
            <div key={r.label} style={{ position: "absolute", left: 30, right: 30, top: r.y - 30, height: 60 }}>
              <div
                style={{
                  position: "absolute",
                  inset: 0,
                  borderRadius: 14,
                  background: r.you ? `rgba(47,168,102,${0.16 * lit + 0.05})` : `rgba(47,168,102,${0.1 * lit})`,
                }}
              />
              <div
                style={{
                  position: "absolute",
                  left: 14,
                  right: 14,
                  top: 0,
                  bottom: 0,
                  display: "flex",
                  alignItems: "center",
                  fontFamily,
                  fontSize: 32,
                  color: "#1d2326",
                  fontWeight: r.bold || r.you ? 600 : 400,
                }}
              >
                <span style={{ flex: 1 }}>{r.label}</span>
                <span style={{ fontVariantNumeric: "tabular-nums", opacity: gone }}>{money(r.value)}</span>
              </div>
            </div>
          )
        })}
        {/* the reader's scan line */}
        {scanOn ? (
          <div
            style={{
              position: "absolute",
              left: 0,
              right: 0,
              top: scan * SHEET.h - 60,
              height: 60,
              background: "linear-gradient(180deg, rgba(61,220,132,0) 0%, rgba(61,220,132,0.35) 92%, rgba(61,220,132,0.95) 100%)",
              opacity: 1 - lerp(frame, SCAN[1], SCAN[1] + 6, 0, 1, Easing.linear),
            }}
          />
        ) : null}
      </div>
    </div>
  )
}

// ---- the 521 shift card ------------------------------------------------------------------------
const CARD = { x: 120, w: 840, h: 640 }
const CARD_RIGHT = CARD.x + CARD.w - 52
type CardRow = "sales" | "tips" | "tipOut" | "cash"
const CARD_ROWS: Array<{ key: CardRow; label: string }> = [
  { key: "sales", label: "Sales" },
  { key: "tips", label: "Card tips" },
  { key: "tipOut", label: "Tipped out" },
  { key: "cash", label: "Cash tips" },
]
const rowY = (i: number) => 150 + i * 88 + 44 // centre, from card top
const KEPT_Y = 560

function cardTop(f: number) {
  return lerp(f, CARD_UP[0], CARD_UP[1], 1050, 560)
}
// Where a card value lands in the frame.
function cardPoint(f: number, row: CardRow | "kept") {
  const top = cardTop(f)
  const y = row === "kept" ? KEPT_Y : rowY(CARD_ROWS.findIndex((r) => r.key === row))
  return { x: CARD_RIGHT, y: top + y }
}

function tippedOutAt(f: number) {
  let sum = 0
  for (const k of ["bus", "bar", "host"] as const) if (f >= FLY[k] + FLY_LEN) sum += SHIFT.others[k]
  return sum
}

const ShiftCard: React.FC<{ frame: number }> = ({ frame }) => {
  if (frame < CARD_IN) return null
  const p = sp(frame - CARD_IN, 18, 100)
  const out = lerp(frame, CARD_OUT[0], CARD_OUT[1], 0, 1)
  if (out >= 1) return null
  const top = cardTop(frame)
  const landed = (k: FlyKey) => frame >= FLY[k] + FLY_LEN
  const cashIn = frame >= CASH_FLY + CASH_LEN
  const tipOut = tippedOutAt(frame)
  const keptVal =
    frame < KEPT_COUNT[0] ? SHIFT.kept : SHIFT.kept + SHIFT.cash * lerp(frame, KEPT_COUNT[0], KEPT_COUNT[1], 0, 1, Easing.out(Easing.cubic))
  const keptGone = frame >= TODAY_FLY ? 0 : 1
  const value = (k: CardRow): { text: string; on: boolean; minus?: boolean } => {
    if (k === "sales") return { text: money(SHIFT.sales), on: landed("sales") }
    if (k === "tips") return { text: money(SHIFT.tips), on: landed("tips") }
    if (k === "tipOut") return { text: "−" + money(tipOut), on: tipOut > 0, minus: true }
    return { text: money(SHIFT.cash), on: cashIn }
  }
  const pulse = (at: number) => {
    const q = lerp(frame, at - 2, at + 18, 0, 1, Easing.out(Easing.quad))
    return q > 0 && q < 1 ? q : null
  }
  const keptPulse = Math.max(pulse(FLY.kept + FLY_LEN) ?? 0, pulse(KEPT_COUNT[1]) ?? 0)
  return (
    <div
      style={{
        position: "absolute",
        left: CARD.x,
        top,
        width: CARD.w,
        height: CARD.h,
        transform: `translateY(${(1 - p) * 500}px) scale(${1 - out * 0.12})`,
        opacity: Math.min(1, p * 1.4) * (1 - out),
        filter: `blur(${(1 - Math.min(1, p)) * 10 + out * 12}px)`,
        borderRadius: 48,
        background: "linear-gradient(165deg, rgba(40,48,53,0.94), rgba(24,30,33,0.94))",
        border: "2px solid rgba(236,235,230,0.10)",
        boxShadow: "0 50px 120px rgba(0,0,0,0.55), 0 0 80px rgba(47,168,102,0.12)",
        fontFamily,
      }}
    >
      <div style={{ position: "absolute", left: 52, right: 52, top: 46, display: "flex", alignItems: "center", justifyContent: "space-between" }}>
        <span style={{ fontSize: 40, fontWeight: 600, color: C.text, letterSpacing: -0.5 }}>Fri, Dec 11</span>
        <span
          style={{
            fontSize: 24,
            fontWeight: 600,
            letterSpacing: 1,
            color: "#9FE8BD",
            padding: "10px 22px",
            borderRadius: 999,
            background: "rgba(47,168,102,0.18)",
            border: "1.5px solid rgba(61,220,132,0.4)",
          }}
        >
          {frame >= CASH_FLY ? "Tip sheet + voice" : "From tip sheet"}
        </span>
      </div>
      {CARD_ROWS.map((r, i) => {
        const v = value(r.key)
        const y = rowY(i)
        const at = r.key === "tipOut" ? FLY.bus + FLY_LEN : r.key === "cash" ? CASH_FLY + CASH_LEN : FLY[r.key as FlyKey] + FLY_LEN
        const q = r.key === "tipOut" ? Math.max(pulse(FLY.bus + FLY_LEN) ?? 0, pulse(FLY.bar + FLY_LEN) ?? 0, pulse(FLY.host + FLY_LEN) ?? 0) : pulse(at) ?? 0
        return (
          <div key={r.key} style={{ position: "absolute", left: 30, right: 30, top: y - 40, height: 80 }}>
            {q > 0 ? (
              <div
                style={{
                  position: "absolute",
                  inset: 0,
                  borderRadius: 24,
                  boxShadow: `0 0 0 ${2 + q * 4}px rgba(61,220,132,${0.8 * (1 - q)}), 0 0 ${30 * (1 - q)}px rgba(61,220,132,${0.5 * (1 - q)})`,
                }}
              />
            ) : null}
            <div style={{ position: "absolute", left: 22, right: 22, top: 0, bottom: 0, display: "flex", alignItems: "center", fontSize: 36 }}>
              <span style={{ flex: 1, color: C.muted }}>{r.label}</span>
              {r.key === "tipOut" && v.on ? (
                <span style={{ fontSize: 22, color: "rgba(159,232,189,0.85)", marginRight: 22, letterSpacing: 0.5 }}>worked out for you</span>
              ) : null}
              <span style={{ fontVariantNumeric: "tabular-nums", color: v.on ? (v.minus ? "#F2B8C1" : C.text) : "rgba(236,235,230,0.28)" }}>{v.on ? v.text : "—"}</span>
            </div>
          </div>
        )
      })}
      <div style={{ position: "absolute", left: 52, right: 52, top: 498, height: 2, background: "rgba(236,235,230,0.10)" }} />
      <div style={{ position: "absolute", left: 30, right: 30, top: KEPT_Y - 56, height: 112 }}>
        {keptPulse > 0 ? (
          <div
            style={{
              position: "absolute",
              inset: 0,
              borderRadius: 28,
              boxShadow: `0 0 0 ${2 + keptPulse * 4}px rgba(61,220,132,${0.8 * (1 - keptPulse)}), 0 0 ${40 * (1 - keptPulse)}px rgba(61,220,132,${0.5 * (1 - keptPulse)})`,
            }}
          />
        ) : null}
        <div style={{ position: "absolute", left: 22, right: 22, top: 0, bottom: 0, display: "flex", alignItems: "center" }}>
          <span style={{ flex: 1, fontSize: 30, letterSpacing: 4, fontWeight: 600, color: "#9FE8BD" }}>YOU KEPT</span>
          <span
            style={{
              fontSize: 76,
              fontWeight: 650,
              letterSpacing: -2,
              color: landed("kept") ? C.greenBright : "rgba(236,235,230,0.28)",
              fontVariantNumeric: "tabular-nums",
              textShadow: landed("kept") ? "0 0 34px rgba(61,220,132,0.45)" : "none",
              opacity: keptGone,
            }}
          >
            {landed("kept") ? money(keptVal) : "—"}
          </span>
        </div>
      </div>
    </div>
  )
}

// "Shift saved" under the card, with Undo, like the app's auto-save banner.
const SavedBanner: React.FC<{ frame: number }> = ({ frame }) => {
  if (frame < BANNER[0] || frame > BANNER[1]) return null
  const p = sp(frame - BANNER[0], 16, 140)
  const out = lerp(frame, BANNER[1] - 10, BANNER[1], 0, 1, Easing.linear)
  return (
    <div
      style={{
        position: "absolute",
        left: 170,
        right: 170,
        top: cardTop(frame) + CARD.h + 36,
        height: 96,
        borderRadius: 999,
        background: "rgba(16,22,20,0.92)",
        border: "1.5px solid rgba(61,220,132,0.35)",
        boxShadow: "0 24px 60px rgba(0,0,0,0.5)",
        display: "flex",
        alignItems: "center",
        padding: "0 36px",
        gap: 20,
        fontFamily,
        fontSize: 32,
        color: C.text,
        opacity: Math.min(1, p) * (1 - out),
        transform: `translateY(${(1 - p) * 40}px)`,
      }}
    >
      <div style={{ width: 44, height: 44, borderRadius: 22, background: C.green, display: "flex", alignItems: "center", justifyContent: "center" }}>
        <svg width={24} height={24} viewBox="0 0 24 24">
          <path d="M5 12.5 L10 17 L19 7" stroke="#fff" strokeWidth={3.2} fill="none" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </div>
      <span style={{ flex: 1 }}>Shift saved</span>
      <span style={{ color: C.greenBright, fontWeight: 600 }}>Undo</span>
    </div>
  )
}

// ---- chips: numbers on their way somewhere ------------------------------------------------
const Chip: React.FC<{
  frame: number
  text: string
  start: number
  len: number
  from: { x: number; y: number }
  to: (f: number) => { x: number; y: number }
  fromSize: number
  toSize: number
  bend?: number
  dark?: boolean
}> = ({ frame, text, start, len, from, to, fromSize, toSize, bend = 80, dark }) => {
  if (frame < start || frame >= start + len) return null
  const t = lerp(frame, start, start + len, 0, 1, inOut)
  const lift = lerp(frame, start, start + 6, 0, 1, ease)
  const end = to(frame)
  const ctrl = { x: Math.max(from.x, end.x) + bend, y: (from.y + end.y) / 2 }
  const x = (1 - t) * (1 - t) * from.x + 2 * (1 - t) * t * ctrl.x + t * t * end.x
  const y = (1 - t) * (1 - t) * from.y + 2 * (1 - t) * t * ctrl.y + t * t * end.y
  const size = interpolate(t, [0, 1], [fromSize * (1 + 0.15 * lift), toSize], clamp)
  const glass = 1 - interpolate(t, [0.6, 0.97], [0, 1], clamp)
  const padX = size * 0.5 * glass
  const ink = dark && t < 0.35 ? "#1d2326" : C.text
  return (
    <div
      style={{
        position: "absolute",
        left: x,
        top: y,
        transform: `translate(calc(-100% + ${padX}px), -50%)`,
        padding: `${size * 0.3 * glass}px ${padX}px`,
        lineHeight: 1,
        borderRadius: 999,
        background: `rgba(18,24,22,${0.86 * glass * lift})`,
        border: `${2 * glass * lift}px solid rgba(61,220,132,${0.7 * glass})`,
        boxShadow: `0 ${18 * glass}px ${50 * glass}px rgba(0,0,0,${0.5 * glass * lift}), 0 0 ${40 * glass * lift}px rgba(61,220,132,${0.35 * glass})`,
        fontFamily,
        fontWeight: 500,
        fontSize: size,
        color: lift > 0.4 ? C.text : ink,
        whiteSpace: "nowrap",
        fontVariantNumeric: "tabular-nums",
      }}
    >
      {text}
    </div>
  )
}

const SheetChips: React.FC<{ frame: number }> = ({ frame }) => {
  const target: Record<FlyKey, CardRow | "kept"> = { sales: "sales", tips: "tips", kept: "kept", bus: "tipOut", bar: "tipOut", host: "tipOut" }
  return (
    <>
      {SHEET_ROWS.map((r) => {
        const k = r.key!
        const others = k === "bus" || k === "bar" || k === "host"
        return (
          <Chip
            key={k}
            frame={frame}
            text={(others ? "−" : "") + money(r.value)}
            start={FLY[k]}
            len={FLY_LEN}
            from={{ x: SHEET_RIGHT, y: SHEET.y + r.y }}
            to={(f) => cardPoint(f, target[k])}
            fromSize={32}
            toSize={k === "kept" ? 76 : 36}
            bend={others ? 200 : 160}
            dark
          />
        )
      })}
    </>
  )
}

// ---- 3. say it --------------------------------------------------------------------------------
const MIC = { x: 540, y: 1360 }
const SAY_WORDS = ["“…and", "forty", "in", "cash.”"]
const SAY_Y = 1560

const Voice: React.FC<{ frame: number }> = ({ frame }) => {
  if (frame < MIC_IN) return null
  const p = sp(frame - MIC_IN, 16, 120)
  const out = lerp(frame, CARD_OUT[0] - 10, CARD_OUT[0] + 6, 0, 1)
  if (out >= 1) return null
  const listening = frame >= SAY[0] - 4 && frame < CASH_FLY + 4
  const level = (i: number) => {
    if (!listening) return 0.12
    const t = frame - SAY[0]
    return 0.25 + 0.75 * Math.abs(Math.sin(t * 0.55 + i * 1.7) * Math.cos(t * 0.23 + i * 0.6))
  }
  const ring = (frame - MIC_IN) % 36 / 36
  return (
    <AbsoluteFill style={{ opacity: Math.min(1, p) * (1 - out), filter: `blur(${out * 10}px)` }}>
      {/* the mic */}
      <div
        style={{
          position: "absolute",
          left: MIC.x - 70,
          top: MIC.y - 70,
          width: 140,
          height: 140,
          borderRadius: 70,
          background: "radial-gradient(circle at 35% 30%, #4fe398, #2FA866 55%, #1b7d4a)",
          boxShadow: `0 0 0 ${ring * 60}px rgba(61,220,132,${listening ? 0.25 * (1 - ring) : 0}), 0 20px 60px rgba(0,0,0,0.5), 0 0 60px rgba(61,220,132,0.4)`,
          transform: `scale(${0.6 + 0.4 * p})`,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <svg width={60} height={60} viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth={2} strokeLinecap="round">
          <rect x={9} y={3} width={6} height={11} rx={3} fill="#fff" />
          <path d="M5.5 11 a6.5 6.5 0 0 0 13 0 M12 17.5 V21" />
        </svg>
      </div>
      {/* the waveform either side */}
      {Array.from({ length: 14 }).map((_, i) => {
        const side = i < 7 ? -1 : 1
        const j = i % 7
        const h = 16 + level(i) * (90 - j * 9)
        return (
          <div
            key={i}
            style={{
              position: "absolute",
              left: MIC.x + side * (120 + j * 30) - 6,
              top: MIC.y - h / 2,
              width: 12,
              height: h,
              borderRadius: 6,
              background: `rgba(61,220,132,${0.85 - j * 0.09})`,
            }}
          />
        )
      })}
      {/* what was heard */}
      <div style={{ position: "absolute", left: 0, right: 0, top: SAY_Y - 40, display: "flex", justifyContent: "center", gap: 18, fontFamily, fontSize: 64, fontWeight: 400 }}>
        {SAY_WORDS.map((w, i) => {
          const q = sp(frame - SAY[i], 20, 140)
          const isForty = i === 1
          const lifted = isForty && frame >= CASH_FLY
          return (
            <span
              key={w}
              style={{
                display: "inline-block",
                opacity: q * (lifted ? 0.35 : 1),
                transform: `translateY(${(1 - q) * 24}px)`,
                filter: `blur(${(1 - q) * 8}px)`,
                color: isForty ? C.greenBright : C.text,
                fontWeight: isForty ? 600 : 400,
                textShadow: isForty ? "0 0 26px rgba(61,220,132,0.5)" : "none",
              }}
            >
              {w}
            </span>
          )
        })}
      </div>
    </AbsoluteFill>
  )
}

// ---- 4. the month --------------------------------------------------------------------------
// December 2026 starts on a Tuesday; Sunday-first grid.
const FIRST_DOW = 2
const CELL = 112
const GAP = 10
const GRID = { x: (1080 - (7 * CELL + 6 * GAP)) / 2, y: 520 }
const TODAY = 11
// What each night so far kept (made up). With today's 246.30 they make 2,158.00.
const PAST: Record<number, number> = { 1: 151.2, 2: 168.4, 3: 192.1, 4: 298.6, 5: 331.2, 6: 214.8, 8: 158.9, 9: 176.3, 10: 220.2 }
const SO_FAR = Object.values(PAST).reduce((a, b) => a + b, 0) + KEPT_WITH_CASH // 2,158.00
const REST = 2702
const MONTH = SO_FAR + REST // 4,860
const GOAL = 4500
// How strong each weekday usually is, for the estimate tint on the days to come.
const WEEKDAY_STRENGTH = [0.7, 0.15, 0.5, 0.55, 0.6, 0.95, 1]

function cellPos(day: number) {
  const i = day - 1 + FIRST_DOW
  const col = i % 7
  const row = Math.floor(i / 7)
  return { x: GRID.x + col * (CELL + GAP), y: GRID.y + row * (CELL + GAP), col }
}

const Month: React.FC<{ frame: number }> = ({ frame }) => {
  if (frame < CAL_IN) return null
  const out = lerp(frame, CAL_OUT[0], CAL_OUT[1], 0, 1)
  if (out >= 1) return null
  const head = sp(frame - CAL_IN, 18, 110)
  const todayIn = frame >= TODAY_FLY + TODAY_LEN
  const todayPulse = lerp(frame, TODAY_FLY + TODAY_LEN - 2, TODAY_FLY + TODAY_LEN + 20, 0, 1, Easing.out(Easing.quad))
  const maxKept = 340
  return (
    <AbsoluteFill style={{ opacity: 1 - out, filter: `blur(${out * 12}px)` }}>
      <div
        style={{
          position: "absolute",
          left: GRID.x,
          right: GRID.x,
          top: GRID.y - 120,
          display: "flex",
          alignItems: "baseline",
          justifyContent: "space-between",
          fontFamily,
          opacity: head,
          transform: `translateY(${(1 - head) * 30}px)`,
        }}
      >
        <span style={{ fontSize: 52, fontWeight: 600, color: C.text, letterSpacing: -1 }}>December</span>
        <span style={{ fontSize: 28, color: C.muted }}>This month</span>
      </div>
      {["S", "M", "T", "W", "T", "F", "S"].map((d, i) => (
        <div
          key={i}
          style={{ position: "absolute", left: GRID.x + i * (CELL + GAP), width: CELL, top: GRID.y - 48, textAlign: "center", fontFamily, fontSize: 24, color: C.muted, opacity: head, letterSpacing: 2 }}
        >
          {d}
        </div>
      ))}
      {Array.from({ length: 31 }).map((_, i) => {
        const day = i + 1
        const { x, y, col } = cellPos(day)
        const past = day < TODAY
        const today = day === TODAY
        const kept = PAST[day]
        const at = past ? CAL_IN + 4 + day * 2 : today ? CAL_IN + 4 : TOTALS - 16 + (day - TODAY) * 1.4
        const q = sp(frame - at, 18, 150)
        let bg = "rgba(236,235,230,0.04)"
        let border = "1.5px solid rgba(236,235,230,0.06)"
        if (past && kept) {
          const a = 0.18 + 0.62 * (kept / maxKept)
          bg = `linear-gradient(160deg, rgba(61,220,132,${a}), rgba(14,91,70,${a * 0.9}))`
          border = `1.5px solid rgba(61,220,132,${0.25 + a * 0.4})`
        }
        if (today && todayIn) {
          bg = "linear-gradient(160deg, rgba(61,220,132,0.95), rgba(31,140,90,0.9))"
          border = "2px solid rgba(180,255,210,0.9)"
        }
        if (!past && !today) {
          const s = WEEKDAY_STRENGTH[col]
          bg = `rgba(61,220,132,${0.03 + 0.12 * s})`
          border = `1.5px dashed rgba(61,220,132,${0.15 + 0.3 * s})`
        }
        return (
          <div
            key={day}
            style={{
              position: "absolute",
              left: x,
              top: y,
              width: CELL,
              height: CELL,
              borderRadius: 22,
              background: bg,
              border,
              boxSizing: "border-box",
              opacity: Math.min(1, q * 1.3),
              transform: `scale(${0.7 + 0.3 * q})`,
              boxShadow: today && todayIn ? `0 0 ${40 + 30 * (1 - todayPulse)}px rgba(61,220,132,${0.6 - 0.3 * todayPulse}), 0 0 0 ${todayPulse * 18}px rgba(61,220,132,${0.5 * (1 - todayPulse)})` : "none",
              fontFamily,
            }}
          >
            <div style={{ position: "absolute", left: 14, top: 10, fontSize: 24, fontWeight: 600, color: today && todayIn ? "#0b2a1b" : past ? C.text : C.muted }}>{day}</div>
            {past && kept ? (
              <div style={{ position: "absolute", right: 12, bottom: 12, fontSize: 21, color: "rgba(236,235,230,0.85)", fontVariantNumeric: "tabular-nums" }}>{whole(kept)}</div>
            ) : null}
            {today && todayIn ? (
              <div style={{ position: "absolute", right: 10, bottom: 10, fontSize: 22, fontWeight: 700, color: "#0b2a1b", fontVariantNumeric: "tabular-nums" }}>{whole(KEPT_WITH_CASH)}</div>
            ) : null}
          </div>
        )
      })}
      <Totals frame={frame} />
    </AbsoluteFill>
  )
}

const Totals: React.FC<{ frame: number }> = ({ frame }) => {
  if (frame < TOTALS) return null
  const top = GRID.y + 5 * (CELL + GAP) + 30
  const row = (i: number) => sp(frame - TOTALS - i * 5, 18, 130)
  const count = lerp(frame, TOTALS + 10, TOTALS + 44, 0, 1, Easing.out(Easing.cubic))
  const bar = lerp(frame, TOTALS + 16, TOTALS + 54, 0, 1, Easing.out(Easing.cubic))
  const check = sp(frame - (TOTALS + 54), 15, 140)
  const barW = 844
  const scaleMax = MONTH * 1.04
  const soW = (SO_FAR / scaleMax) * barW
  const allW = (MONTH / scaleMax) * barW * bar
  const goalX = (GOAL / scaleMax) * barW
  const line = (i: number, label: string, val: string, strong?: boolean) => {
    const q = row(i)
    return (
      <div
        style={{
          display: "flex",
          alignItems: "baseline",
          fontFamily,
          fontSize: strong ? 40 : 34,
          color: strong ? C.text : C.muted,
          fontWeight: strong ? 600 : 400,
          opacity: q,
          transform: `translateY(${(1 - q) * 24}px)`,
          height: strong ? 70 : 58,
        }}
      >
        <span style={{ flex: 1 }}>{label}</span>
        <span style={{ fontVariantNumeric: "tabular-nums", color: strong ? C.greenBright : C.text, fontSize: strong ? 56 : 36, textShadow: strong ? "0 0 30px rgba(61,220,132,0.45)" : "none" }}>{val}</span>
      </div>
    )
  }
  return (
    <div style={{ position: "absolute", left: GRID.x, width: barW, top }}>
      {line(0, "So far", whole(SO_FAR * count))}
      {line(1, "Rest of month (est.)", whole(REST * count))}
      {line(2, "Month total (est.)", whole(MONTH * count), true)}
      {/* the month on a bar, with the goal marked */}
      <div style={{ position: "relative", height: 26, marginTop: 30, borderRadius: 13, background: "rgba(236,235,230,0.08)", opacity: row(3) }}>
        <div
          style={{
            position: "absolute",
            left: 0,
            top: 0,
            bottom: 0,
            width: allW,
            borderRadius: 13,
            background: "repeating-linear-gradient(135deg, rgba(61,220,132,0.45) 0 10px, rgba(61,220,132,0.22) 10px 20px)",
          }}
        />
        <div style={{ position: "absolute", left: 0, top: 0, bottom: 0, width: Math.min(soW, allW), borderRadius: 13, background: "linear-gradient(90deg, #2FA866, #3DDC84)", boxShadow: "0 0 24px rgba(61,220,132,0.5)" }} />
        <div style={{ position: "absolute", left: goalX - 2, top: -14, width: 4, height: 54, borderRadius: 2, background: C.text }} />
        <div style={{ position: "absolute", left: goalX, top: 50, transform: "translateX(-50%)", fontFamily, fontSize: 24, color: C.muted, whiteSpace: "nowrap" }}>
          Goal {whole(GOAL)}
        </div>
      </div>
      <div
        style={{
          marginTop: 84,
          display: "flex",
          alignItems: "center",
          gap: 18,
          fontFamily,
          fontSize: 36,
          color: C.text,
          opacity: check,
          transform: `translateY(${(1 - check) * 20}px) scale(${0.94 + 0.06 * check})`,
          transformOrigin: "left center",
        }}
      >
        <div style={{ width: 52, height: 52, borderRadius: 26, background: C.green, display: "flex", alignItems: "center", justifyContent: "center", boxShadow: "0 0 30px rgba(61,220,132,0.5)", flexShrink: 0 }}>
          <svg width={28} height={28} viewBox="0 0 24 24">
            <path d="M5 12.5 L10 17 L19 7" stroke="#fff" strokeWidth={3.2} fill="none" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </div>
        <span>
          On track for your goal, about <b style={{ fontWeight: 600, color: C.greenBright }}>{whole(MONTH - GOAL)}</b> over.
        </span>
      </div>
    </div>
  )
}

// ---- 5. end card ---------------------------------------------------------------------------
const EndCard: React.FC<{ frame: number }> = ({ frame }) => {
  if (frame < END) return null
  const f = frame - END
  const p = sp(f - 6, 18, 100)
  const cta = sp(f - 30, 18, 110)
  return (
    <AbsoluteFill style={{ alignItems: "center" }}>
      <div style={{ position: "absolute", top: 520, transform: `scale(${0.75 + 0.25 * p})`, opacity: p, filter: `blur(${(1 - p) * 18}px)` }}>
        <Img
          src={staticFile("brand-logo.png")}
          style={{ width: 300, height: 300, borderRadius: 68, boxShadow: "0 30px 90px rgba(0,0,0,0.6), 0 0 80px rgba(47,168,102,0.35), inset 0 0 0 2px rgba(255,255,255,0.1)" }}
        />
      </div>
      <div style={{ position: "absolute", top: 930, width: 1000 }}>
        <Words text="Clock out." delay={END + 12} size={92} weight={500} />
      </div>
      <div style={{ position: "absolute", top: 1048, width: 1000 }}>
        <Words text="**We'll do the math.**" delay={END + 20} size={64} weight={400} />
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
        <div style={{ background: C.text, color: C.charcoal, fontFamily, fontWeight: 700, fontSize: 38, padding: "24px 56px", borderRadius: 999, boxShadow: "0 20px 60px rgba(0,0,0,0.5)" }}>
          Download free
        </div>
        <div style={{ fontFamily, fontSize: 30, color: C.muted, letterSpacing: 0.6 }}>On iPhone and the web</div>
      </div>
    </AbsoluteFill>
  )
}

// Captions sit on a soft shade so they stay readable over whatever is behind.
const Caption: React.FC<{ frame: number; from: number; to: number; top: number; children: React.ReactNode }> = ({ frame, from, to, top, children }) => {
  if (frame < from || frame > to) return null
  const out = lerp(frame, to - 10, to, 0, 1, Easing.linear)
  return (
    <div style={{ position: "absolute", left: 0, right: 0, top, opacity: 1 - out, filter: `blur(${out * 8}px)` }}>
      <div style={{ position: "absolute", left: 0, right: 0, top: -90, height: 300, background: "radial-gradient(ellipse 60% 50% at 50% 50%, rgba(8,11,12,0.8), rgba(8,11,12,0))" }} />
      <div style={{ position: "relative", padding: "0 70px" }}>{children}</div>
    </div>
  )
}

export const NapkinMath: React.FC = () => {
  const frame = useCurrentFrame()
  const glow = 0.12 + lerp(frame, NAPKIN_OUT[0], NAPKIN_OUT[1] + 20, 0, 0.22) + lerp(frame, TOTALS, TOTALS + 50, 0, 0.12)
  return (
    <AbsoluteFill style={{ backgroundColor: C.bg, overflow: "hidden" }}>
      <Aurora glow={glow} streaks={false} />
      <BarTop frame={frame} />
      <Napkin frame={frame} />
      <TipSheet frame={frame} />
      <ShiftCard frame={frame} />
      <SavedBanner frame={frame} />
      <Voice frame={frame} />
      <Month frame={frame} />
      <SheetChips frame={frame} />
      <Chip
        frame={frame}
        text={money(SHIFT.cash)}
        start={CASH_FLY}
        len={CASH_LEN}
        from={{ x: 600, y: SAY_Y }}
        to={(f) => cardPoint(f, "cash")}
        fromSize={56}
        toSize={36}
        bend={120}
      />
      <Chip
        frame={frame}
        text={money(KEPT_WITH_CASH)}
        start={TODAY_FLY}
        len={TODAY_LEN}
        from={cardPoint(TODAY_FLY, "kept")}
        to={() => {
          const c = cellPos(TODAY)
          return { x: c.x + CELL - 10, y: c.y + CELL - 24 }
        }}
        fromSize={76}
        toSize={22}
        bend={40}
      />
      <EndCard frame={frame} />

      <Caption frame={frame} from={0} to={NAPKIN_OUT[0] + 4} top={250}>
        <Words text="Still doing **napkin math** after close?" delay={4} size={74} weight={500} />
      </Caption>
      <Caption frame={frame} from={SHEET_IN + 4} to={CARD_UP[0] + 4} top={150}>
        <Words text="Snap the tip sheet. **Shift logged.**" delay={SHEET_IN + 6} size={62} weight={500} />
      </Caption>
      <Caption frame={frame} from={MIC_IN} to={CARD_OUT[0] + 2} top={260}>
        <Words text="Cash? **Just say it.**" delay={MIC_IN + 2} size={74} weight={500} />
      </Caption>
      <Caption frame={frame} from={CAL_IN + 6} to={CAL_OUT[0] + 4} top={210}>
        <Words text="See your month **before it ends.**" delay={CAL_IN + 8} size={66} weight={500} />
      </Caption>
      <Grain frame={frame} />
    </AbsoluteFill>
  )
}
