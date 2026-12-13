import React from "react"
import { AbsoluteFill, Easing, Img, interpolate, spring, staticFile, useCurrentFrame } from "remotion"
import { Aurora } from "../components/backdrop"
import { Words, clamp } from "../components/motion"
import { C, fontFamily } from "../theme"
import DATA from "./forecast-data.json"

// "Which shifts are worth it?" A ~24 s vertical ad for the W-2 month forecast.
// The point: every number comes from the server's own shifts, nobody else's.
//  1. hook: this week's shifts fanned out like a hand of cards
//  2. pull back: they're the newest of 58 shifts, the last 12 weeks
//  3. the wall sorts into weekdays; each column becomes that weekday's average
//  4. × the weekdays left this month = the rest of the month, which lands in
//     the real 521 "This month" card (public/w2/forecast-card.png)
//  5. the card's goal check and "From your last 12 weeks of shifts" line
//  6. end card
// The history is made up (scripts/forecast-data.ts) and run through the app's
// own shared/monthForecast.ts; the card was captured in the iPhone 17 Pro
// Simulator from that same history. Change the history: rerun
// `npm run forecast-data` and recapture the card.

type Shift = { date: string; weekday: number; takeHome: number }
type Weekday = { weekday: number; daysWorked: number; averageTakeHome: number; left: number; expected: number; workRate: number }
const SHIFTS = DATA.shifts as Shift[]
const WEEKDAYS = DATA.forecast.weekdays as Weekday[]
const REST = DATA.forecast.rest

const ease = Easing.bezier(0.22, 1, 0.36, 1)
const inOut = Easing.bezier(0.65, 0, 0.35, 1)
const lerp = (f: number, a: number, b: number, from: number, to: number, e = inOut) =>
  interpolate(f, [a, b], [from, to], { ...clamp, easing: e })
const sp = (f: number, d = 18, s = 120) => spring({ frame: f, fps: 30, config: { damping: d, stiffness: s, mass: 0.9 } })
const money = (n: number) => "$" + n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const whole = (n: number) => "$" + Math.round(n).toLocaleString("en-US")
const DAY = ["", "MON", "TUE", "WED", "THU", "FRI", "SAT", "SUN"]
const DAY_SHORT = ["", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
const PLURAL = ["", "Mondays", "Tuesdays", "Wednesdays", "Thursdays", "Fridays", "Saturdays", "Sundays"]
const md = (iso: string) => `${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))}`

// ---- timing (frames at 30 fps) -------------------------------------------------
const HAND_IN = 6
const PULL = [86, 114] as const // hand cards shrink into the wall
const WALL_IN = 96
const SORT = [196, 238] as const
const BARS = [246, 274] as const
const LEFT = 330 // "× 3 left"
const MORPH = [344, 376] as const
const COLLAPSE = [404, 428] as const
const CARD_IN = [424, 456] as const
const SLOT = [456, 482] as const
const HL1 = 496
const HL2 = 560
const CARD_OUT = [620, 636] as const
const END = 626
export const WORTH_DURATION = END + 104

// ---- 1. the hand: this week, Fri Dec 4 – Thu Dec 10 ---------------------------------
const WEEK = ["2026-12-04", "2026-12-05", "2026-12-06", "2026-12-07", "2026-12-08", "2026-12-09", "2026-12-10"].map((date, i) => {
  const shift = SHIFTS.find((s) => s.date === date)
  return { date, weekday: ((5 + i - 1) % 7) + 1, shift }
})
const HAND = { w: 164, h: 260, y: 1010 }
function handPose(i: number) {
  const c = i - 3
  return { x: 540 + c * 130, y: HAND.y + Math.abs(c) * Math.abs(c) * 8, r: c * 4 }
}

// ---- 2. the wall: all 58 shifts, oldest first -------------------------------------
const WALL = { cols: 8, w: 112, h: 66, gap: 10, top: 560 }
const WALL_LEFT = (1080 - (WALL.cols * WALL.w + (WALL.cols - 1) * WALL.gap)) / 2
function wallPos(i: number) {
  return {
    x: WALL_LEFT + (i % WALL.cols) * (WALL.w + WALL.gap) + WALL.w / 2,
    y: WALL.top + Math.floor(i / WALL.cols) * (WALL.h + WALL.gap) + WALL.h / 2,
  }
}

// ---- 3. weekday columns, Monday first -------------------------------------------------
const COL = { w: 124, gap: 18, base: 1400, tileH: 40, tileGap: 6 }
const COL_LEFT = (1080 - (7 * COL.w + 6 * COL.gap)) / 2
const colX = (weekday: number) => COL_LEFT + (weekday - 1) * (COL.w + COL.gap) + COL.w / 2
// Each shift's place in its weekday's stack, oldest at the bottom.
const STACK: number[] = (() => {
  const seen: Record<number, number> = {}
  return SHIFTS.map((s) => {
    seen[s.weekday] = (seen[s.weekday] ?? 0) + 1
    return seen[s.weekday] - 1
  })
})()
const stackPos = (i: number) => ({
  x: colX(SHIFTS[i].weekday),
  y: COL.base - (STACK[i] + 0.5) * (COL.tileH + COL.tileGap),
})
const MAX_AVG = Math.max(...WEEKDAYS.map((w) => w.averageTakeHome))
const MAX_EXP = Math.max(...WEEKDAYS.map((w) => w.expected))
function barHeight(w: Weekday, f: number) {
  const avgH = (w.averageTakeHome / MAX_AVG) * 520
  const expH = (w.expected / MAX_EXP) * 600
  const grow = lerp(f, BARS[0] + (w.weekday - 1) * 2, BARS[1] + (w.weekday - 1) * 2, 0, 1, ease)
  const morph = lerp(f, MORPH[0] + (w.weekday - 1) * 2, MORPH[1] + (w.weekday - 1) * 2, 0, 1)
  const sink = lerp(f, COLLAPSE[0], COLLAPSE[1], 0, 1, Easing.in(Easing.cubic))
  return (avgH * grow * (1 - morph) + expH * morph) * (1 - sink)
}

// ---- 4. the real app card -------------------------------------------------------------
// public/w2/forecast-card.png is 1110x788, cropped from the Simulator capture.
const CARD = { w: 960, top: 620 }
const CS = CARD.w / 1110
const CARD_LEFT = (1080 - CARD.w) / 2
// The card springs up from below; points on it move with it.
const cardRise = (f: number) => (f < CARD_IN[0] ? 700 : (1 - sp(f - CARD_IN[0], 18, 90)) * 700)
const cardPt = (x: number, y: number, f = 9999) => ({ x: CARD_LEFT + x * CS, y: CARD.top + y * CS + cardRise(f) })
const REST_SLOT = { x0: 760, x1: 1000, y0: 252, y1: 306, right: 996, cy: 278 } // "Rest of month (est.)" value
const MARKS = {
  // Text bounds measured from the capture (cap tops to baselines), with the
  // same room on every side: 22 px, and 12 px for the one-line source.
  shortBy: { x0: 90, x1: 1010, y0: 444, y1: 640 }, // Short by …, Your best days (text 112–988 × 466–618)
  source: { x0: 102, x1: 906, y0: 640, y1: 697 }, // From your last 12 weeks of shifts, by weekday. (114–894 × 652–685)
}

// ---- pieces -----------------------------------------------------------------------------
const Grain: React.FC<{ frame: number }> = ({ frame }) => (
  <svg width={1080} height={1920} style={{ position: "absolute", inset: 0, opacity: 0.07, mixBlendMode: "overlay", pointerEvents: "none" }}>
    <filter id="wi-grain">
      <feTurbulence type="fractalNoise" baseFrequency="0.85" numOctaves={2} seed={Math.floor(frame / 2) % 50} />
      <feColorMatrix type="saturate" values="0" />
    </filter>
    <rect width="100%" height="100%" filter="url(#wi-grain)" />
  </svg>
)

const tileBg = (amount: number) => {
  const a = 0.14 + 0.5 * (amount / 380)
  return `linear-gradient(160deg, rgba(61,220,132,${a}), rgba(14,91,70,${a * 0.85}))`
}

// The hand of this week's cards. Worked ones shrink into their wall tile; days off fade away.
const Hand: React.FC<{ frame: number }> = ({ frame }) => {
  if (frame > PULL[1] + 2) return null
  return (
    <>
      {WEEK.map((d, i) => {
        const pose = handPose(i)
        const q = sp(frame - HAND_IN - i * 4, 17, 110)
        const t = lerp(frame, PULL[0] + (6 - i) * 1.5, PULL[1], 0, 1, inOut)
        const idx = d.shift ? SHIFTS.indexOf(d.shift) : -1
        const end = idx >= 0 ? wallPos(idx) : { x: pose.x, y: pose.y + 200 }
        const x = interpolate(t, [0, 1], [pose.x, end.x])
        const y = interpolate(t, [0, 1], [pose.y + (1 - q) * 700, end.y])
        const w = interpolate(t, [0, 1], [HAND.w, WALL.w])
        const h = interpolate(t, [0, 1], [HAND.h, WALL.h])
        const r = pose.r * (1 - t)
        const off = !d.shift
        const fade = off ? 1 - t : 1
        const k = w / HAND.w
        return (
          <div
            key={d.date}
            style={{
              position: "absolute",
              left: x - w / 2,
              top: y - h / 2,
              width: w,
              height: h,
              transform: `rotate(${r}deg)`,
              transformOrigin: "50% 120%",
              opacity: Math.min(1, q * 1.4) * fade,
              borderRadius: interpolate(t, [0, 1], [34, 14]),
              background: off ? "linear-gradient(165deg, rgba(40,48,53,0.95), rgba(24,30,33,0.95))" : `linear-gradient(165deg, rgba(40,48,53,${0.96 * (1 - t)}), rgba(24,30,33,${0.96 * (1 - t)})), ${tileBg(d.shift!.takeHome)}`,
              border: `2px solid ${off ? "rgba(236,235,230,0.08)" : `rgba(61,220,132,${0.25 + 0.2 * t})`}`,
              boxShadow: `0 ${30 * (1 - t)}px ${70 * (1 - t)}px rgba(0,0,0,0.55)`,
              fontFamily,
              color: C.text,
              overflow: "hidden",
            }}
          >
            {/* the big card face, fading as it becomes a tile */}
            <div style={{ position: "absolute", inset: 0, opacity: 1 - lerp(t, 0.2, 0.6, 0, 1, Easing.linear), padding: 26 * k }}>
              <div style={{ fontSize: 30 * k, fontWeight: 600, letterSpacing: 4 * k, color: off ? C.muted : "#9FE8BD" }}>{DAY[d.weekday]}</div>
              <div style={{ fontSize: 26 * k, color: C.muted, marginTop: 4 * k }}>Dec {Number(d.date.slice(8))}</div>
              <div
                style={{
                  position: "absolute",
                  left: 26 * k,
                  right: 26 * k,
                  bottom: 30 * k,
                  fontSize: (off ? 38 : 44) * k,
                  fontWeight: off ? 400 : 650,
                  letterSpacing: -1.5 * k,
                  color: off ? "rgba(236,235,230,0.35)" : C.text,
                  fontVariantNumeric: "tabular-nums",
                }}
              >
                {off ? "Off" : whole(d.shift!.takeHome)}
              </div>
            </div>
            {!off ? <TileFace shift={d.shift!} opacity={lerp(t, 0.5, 0.9, 0, 1, Easing.linear)} /> : null}
          </div>
        )
      })}
    </>
  )
}

const TileFace: React.FC<{ shift: Shift; opacity: number; compact?: number }> = ({ shift, opacity, compact = 0 }) => (
  <div
    style={{
      position: "absolute",
      inset: 0,
      opacity,
      display: "flex",
      flexDirection: "column",
      justifyContent: "center",
      alignItems: "center",
      fontFamily,
      lineHeight: 1.05,
    }}
  >
    <div style={{ fontSize: 17, color: "rgba(236,235,230,0.7)", height: 20 * (1 - compact), opacity: 1 - compact, overflow: "hidden" }}>
      {DAY_SHORT[shift.weekday]} {md(shift.date)}
    </div>
    <div style={{ fontSize: 25 - 3 * compact, fontWeight: 600, color: C.text, fontVariantNumeric: "tabular-nums" }}>{whole(shift.takeHome)}</div>
  </div>
)

// The wall of every shift, then the sort into weekday stacks.
const Tiles: React.FC<{ frame: number }> = ({ frame }) => {
  if (frame < WALL_IN || frame > BARS[1] + 20) return null
  const handIdx = new Set(WEEK.filter((d) => d.shift).map((d) => SHIFTS.indexOf(d.shift!)))
  const n = SHIFTS.length
  return (
    <>
      {SHIFTS.map((s, i) => {
        if (handIdx.has(i) && frame < PULL[1] + 1) return null
        // the history fills in backwards from this week
        const q = handIdx.has(i) ? 1 : sp(frame - WALL_IN - (n - 1 - i) * 0.6, 18, 140)
        const t = lerp(frame, SORT[0] + (s.weekday - 1) * 2 + STACK[i] * 0.4, SORT[1] + (s.weekday - 1) * 2, 0, 1, inOut)
        const a = wallPos(i)
        const b = stackPos(i)
        const x = interpolate(t, [0, 1], [a.x, b.x])
        const y = interpolate(t, [0, 1], [a.y, b.y]) - Math.sin(t * Math.PI) * 60
        const w = interpolate(t, [0, 1], [WALL.w, COL.w])
        const h = interpolate(t, [0, 1], [WALL.h, COL.tileH])
        const fade = lerp(frame, BARS[0] + 4 + STACK[i] * 0.8, BARS[0] + 14 + STACK[i] * 0.8, 1, 0, Easing.linear)
        return (
          <div
            key={s.date}
            style={{
              position: "absolute",
              left: x - w / 2,
              top: y - h / 2,
              width: w,
              height: h,
              borderRadius: interpolate(t, [0, 1], [14, 10]),
              background: tileBg(s.takeHome),
              border: "1.5px solid rgba(61,220,132,0.35)",
              opacity: Math.min(1, q * 1.3) * fade,
              transform: `scale(${0.8 + 0.2 * q})`,
              filter: `blur(${(1 - Math.min(1, q)) * 6}px)`,
              overflow: "hidden",
            }}
          >
            <TileFace shift={s} opacity={1} compact={t} />
          </div>
        )
      })}
    </>
  )
}

// What the wall is: a line under it.
const WallLabel: React.FC<{ frame: number }> = ({ frame }) => {
  const q = sp(frame - 128, 18, 120)
  const out = lerp(frame, SORT[0] - 6, SORT[0] + 6, 0, 1, Easing.linear)
  if (frame < 128 || out >= 1) return null
  const bottom = WALL.top + Math.ceil(SHIFTS.length / WALL.cols) * (WALL.h + WALL.gap) + 40
  return (
    <div
      style={{
        position: "absolute",
        left: 0,
        right: 0,
        top: bottom,
        textAlign: "center",
        fontFamily,
        fontSize: 34,
        color: C.muted,
        opacity: q * (1 - out),
        transform: `translateY(${(1 - q) * 20}px)`,
      }}
    >
      <b style={{ color: C.text, fontWeight: 600 }}>{SHIFTS.length} of your shifts</b> · Sep 12 – Dec 10
    </div>
  )
}

// Weekday columns: tiles become bars, bars become the rest of the month.
const Bars: React.FC<{ frame: number }> = ({ frame }) => {
  if (frame < SORT[0] + 10 || frame > COLLAPSE[1] + 4) return null
  const labelsIn = sp(frame - SORT[0] - 14, 18, 120)
  const leftIn = sp(frame - LEFT, 16, 140)
  const sink = lerp(frame, COLLAPSE[0], COLLAPSE[1], 0, 1, Easing.in(Easing.cubic))
  return (
    <>
      {WEEKDAYS.map((w) => {
        const h = barHeight(w, frame)
        const x = colX(w.weekday)
        const best = w.weekday === 5 || w.weekday === 6
        const morph = lerp(frame, MORPH[0] + (w.weekday - 1) * 2, MORPH[1] + (w.weekday - 1) * 2, 0, 1)
        const avgLabel = lerp(frame, BARS[0] + 10, BARS[1] + 6, 0, 1, ease)
        const value = w.averageTakeHome * (1 - morph) + w.expected * morph
        const valueOpacity = avgLabel * (1 - lerp(frame, COLLAPSE[0] - 4, COLLAPSE[0] + 2, 0, 1, Easing.linear))
        return (
          <React.Fragment key={w.weekday}>
            <div
              style={{
                position: "absolute",
                left: x - COL.w / 2,
                top: COL.base - h,
                width: COL.w,
                height: h,
                borderRadius: "18px 18px 6px 6px",
                background: best
                  ? "linear-gradient(180deg, #4BE89A 0%, #2FA866 60%, #1b7d4a 100%)"
                  : "linear-gradient(180deg, rgba(61,220,132,0.65) 0%, rgba(47,168,102,0.45) 60%, rgba(14,91,70,0.5) 100%)",
                boxShadow: best ? "0 0 50px rgba(61,220,132,0.4)" : "none",
                opacity: h > 1 ? 1 : 0,
              }}
            />
            {/* value on top */}
            <div
              style={{
                position: "absolute",
                left: x - 90,
                width: 180,
                top: COL.base - h - 54,
                textAlign: "center",
                fontFamily,
                fontSize: 30,
                fontWeight: 650,
                color: w.daysWorked ? C.text : C.muted,
                fontVariantNumeric: "tabular-nums",
                opacity: valueOpacity,
                letterSpacing: -0.5,
              }}
            >
              {w.daysWorked ? whole(value) : "—"}
            </div>
            {/* weekday + how many of your shifts it rests on, then how many are left */}
            <div style={{ position: "absolute", left: x - 90, width: 180, top: COL.base + 18, textAlign: "center", fontFamily, opacity: labelsIn * (1 - sink) }}>
              <div style={{ fontSize: 28, fontWeight: 600, letterSpacing: 3, color: best ? C.greenBright : C.text }}>{DAY[w.weekday]}</div>
              <div style={{ position: "relative", height: 34, marginTop: 6 }}>
                <div style={{ position: "absolute", inset: 0, fontSize: 22, color: C.muted, opacity: 1 - leftIn }}>{w.daysWorked} shifts</div>
                <div style={{ position: "absolute", inset: 0, fontSize: 24, fontWeight: 600, color: "#9FE8BD", opacity: leftIn, transform: `translateY(${(1 - leftIn) * 14}px)` }}>
                  × {w.left} left
                </div>
              </div>
            </div>
          </React.Fragment>
        )
      })}
      {/* the baseline */}
      <div style={{ position: "absolute", left: COL_LEFT - 10, right: COL_LEFT - 10, top: COL.base, height: 2, background: "rgba(236,235,230,0.18)", opacity: labelsIn * (1 - sink) }} />
      {/* what the bars mean */}
      <BarLegend frame={frame} />
    </>
  )
}

const BarLegend: React.FC<{ frame: number }> = ({ frame }) => {
  const a = sp(frame - BARS[0] - 8, 18, 120)
  const b = sp(frame - MORPH[0], 18, 120)
  const out = lerp(frame, COLLAPSE[0] - 6, COLLAPSE[0] + 4, 0, 1, Easing.linear)
  const line = (o: number, text: React.ReactNode) => (
    <div style={{ position: "absolute", inset: 0, opacity: o, transform: `translateY(${(1 - o) * 16}px)` }}>{text}</div>
  )
  return (
    <div style={{ position: "absolute", left: 0, right: 0, top: COL.base + 120, height: 50, textAlign: "center", fontFamily, fontSize: 32, color: C.muted, opacity: 1 - out }}>
      {line(a * (1 - b), <>Your average night, <b style={{ color: C.text, fontWeight: 600 }}>by weekday</b></>)}
      {line(b, <>Average × how often you work it × <b style={{ color: C.text, fontWeight: 600 }}>days left</b></>)}
    </div>
  )
}

// The bars' values gather into one number, which drops into the app card.
const GATHER = { x: 540, y: 530 }
const RestChip: React.FC<{ frame: number }> = ({ frame }) => {
  if (frame < COLLAPSE[0] - 2 || frame >= SLOT[1]) return null
  const g = lerp(frame, COLLAPSE[0], COLLAPSE[1] + 4, 0, 1, inOut)
  const count = lerp(frame, COLLAPSE[0] + 4, COLLAPSE[1] + 8, 0, 1, Easing.out(Easing.cubic))
  const t = lerp(frame, SLOT[0], SLOT[1], 0, 1, inOut)
  const end = cardPt(REST_SLOT.right, REST_SLOT.cy, frame)
  const pieces = WEEKDAYS.filter((w) => w.expected > 0)
  return (
    <>
      {/* each weekday's share flies to the middle */}
      {g < 1
        ? pieces.map((w) => {
            const sx = colX(w.weekday)
            const sy = COL.base - (w.expected / MAX_EXP) * 600 - 34
            const x = interpolate(g, [0, 1], [sx, GATHER.x])
            const y = interpolate(g, [0, 1], [sy, GATHER.y]) - Math.sin(g * Math.PI) * 120
            return (
              <div
                key={w.weekday}
                style={{
                  position: "absolute",
                  left: x,
                  top: y,
                  transform: `translate(-50%, -50%) scale(${1 - g * 0.5})`,
                  fontFamily,
                  fontSize: 30,
                  fontWeight: 650,
                  color: C.text,
                  opacity: 1 - lerp(g, 0.7, 1, 0, 1, Easing.linear),
                  fontVariantNumeric: "tabular-nums",
                }}
              >
                {whole(w.expected)}
              </div>
            )
          })
        : null}
      {/* the total */}
      {g > 0.6
        ? (() => {
            const x = interpolate(t, [0, 1], [GATHER.x, end.x])
            const y = interpolate(t, [0, 1], [GATHER.y, end.y]) - Math.sin(t * Math.PI) * 80
            const size = interpolate(t, [0, 1], [96, 40 * CS])
            const glass = 1 - interpolate(t, [0.6, 0.97], [0, 1], clamp)
            const pop = sp(frame - (COLLAPSE[1] - 4), 14, 160)
            const anchor = interpolate(t, [0, 1], [-50, -100])
            return (
              <div style={{ position: "absolute", left: x, top: y, transform: `translate(${anchor}%, -50%) scale(${0.7 + 0.3 * pop})` }}>
                <div
                  style={{
                    position: "absolute",
                    left: "50%",
                    bottom: "100%",
                    transform: "translate(-50%, -14px)",
                    whiteSpace: "nowrap",
                    fontFamily,
                    fontSize: 32,
                    letterSpacing: 3,
                    fontWeight: 500,
                    color: "#9FE8BD",
                    // one label at a time: gone before the card's own shows
                    opacity: 1 - lerp(frame, CARD_IN[0] - 4, CARD_IN[0] + 8, 0, 1, Easing.linear),
                  }}
                >
                  REST OF MONTH (EST.)
                </div>
                <div
                  style={{
                    padding: `${size * 0.22 * glass}px ${size * 0.42 * glass}px`,
                    borderRadius: 999,
                    background: `rgba(18,24,22,${0.88 * glass})`,
                    border: `${2 * glass}px solid rgba(61,220,132,${0.7 * glass})`,
                    boxShadow: `0 0 ${60 * glass}px rgba(61,220,132,${0.4 * glass}), 0 30px 80px rgba(0,0,0,${0.5 * glass})`,
                    fontFamily,
                    fontSize: size,
                    fontWeight: interpolate(t, [0, 1], [650, 400]),
                    letterSpacing: -0.03 * size,
                    color: C.text,
                    whiteSpace: "nowrap",
                    fontVariantNumeric: "tabular-nums",
                  }}
                >
                  {money(REST * count)}
                </div>
              </div>
            )
          })()
        : null}
    </>
  )
}

const AppCard: React.FC<{ frame: number }> = ({ frame }) => {
  if (frame < CARD_IN[0]) return null
  const p = sp(frame - CARD_IN[0], 18, 90)
  const out = lerp(frame, CARD_OUT[0], CARD_OUT[1], 0, 1)
  if (out >= 1) return null
  const landed = frame >= SLOT[1]
  const pulse = lerp(frame, SLOT[1] - 2, SLOT[1] + 20, 0, 1, Easing.out(Easing.quad))
  const mark = (at: number, box: { x0: number; x1: number; y0: number; y1: number }) => {
    const q = lerp(frame, at, at + 14, 0, 1, ease)
    const fade = at === HL1 ? 1 - lerp(frame, HL2 - 8, HL2 + 2, 0, 1, Easing.linear) : 1
    if (q <= 0) return null
    return (
      <div
        style={{
          position: "absolute",
          left: box.x0 * CS,
          top: box.y0 * CS,
          width: (box.x1 - box.x0) * CS * q,
          height: (box.y1 - box.y0) * CS,
          borderRadius: 18,
          background: "linear-gradient(90deg, rgba(61,220,132,0.22), rgba(61,220,132,0.12))",
          boxShadow: `inset 0 0 0 2px rgba(61,220,132,${0.6 * fade})`,
          opacity: fade,
        }}
      />
    )
  }
  return (
    <div
      style={{
        position: "absolute",
        left: CARD_LEFT,
        top: CARD.top,
        width: CARD.w,
        height: 788 * CS,
        transform: `translateY(${(1 - p) * 700}px) scale(${1 - out * 0.08})`,
        opacity: Math.min(1, p * 1.4) * (1 - out),
        filter: `blur(${(1 - Math.min(1, p)) * 10 + out * 12}px)`,
        borderRadius: 66 * CS,
        overflow: "hidden",
        boxShadow: "0 60px 140px rgba(0,0,0,0.6), 0 0 90px rgba(47,168,102,0.16)",
      }}
    >
      <Img src={staticFile("w2/forecast-card.png")} style={{ width: CARD.w, display: "block" }} />
      {/* the rest of the month's value isn't there until it lands */}
      {!landed ? (
        <div
          style={{
            position: "absolute",
            left: REST_SLOT.x0 * CS,
            top: REST_SLOT.y0 * CS,
            width: (REST_SLOT.x1 - REST_SLOT.x0) * CS,
            height: (REST_SLOT.y1 - REST_SLOT.y0) * CS,
            background: "#353e44",
          }}
        />
      ) : null}
      {pulse > 0 && pulse < 1 ? (
        <div
          style={{
            position: "absolute",
            left: 96 * CS,
            top: (REST_SLOT.y0 - 6) * CS,
            width: (1014 - 96) * CS,
            height: (REST_SLOT.y1 - REST_SLOT.y0 + 12) * CS,
            borderRadius: 16,
            boxShadow: `0 0 0 ${2 + pulse * 5}px rgba(61,220,132,${0.85 * (1 - pulse)}), 0 0 ${30 * (1 - pulse)}px rgba(61,220,132,${0.6 * (1 - pulse)})`,
          }}
        />
      ) : null}
      {mark(HL1, MARKS.shortBy)}
      {mark(HL2, MARKS.source)}
    </div>
  )
}

// ---- end card ------------------------------------------------------------------------------
const EndCard: React.FC<{ frame: number }> = ({ frame }) => {
  if (frame < END) return null
  const f = frame - END
  const p = sp(f - 6, 18, 100)
  const sub = sp(f - 28, 18, 110)
  const cta = sp(f - 38, 18, 110)
  return (
    <AbsoluteFill style={{ alignItems: "center" }}>
      <div style={{ position: "absolute", top: 480, transform: `scale(${0.75 + 0.25 * p})`, opacity: p, filter: `blur(${(1 - p) * 18}px)` }}>
        <Img
          src={staticFile("brand-logo.png")}
          style={{ width: 300, height: 300, borderRadius: 68, boxShadow: "0 30px 90px rgba(0,0,0,0.6), 0 0 80px rgba(47,168,102,0.35), inset 0 0 0 2px rgba(255,255,255,0.1)" }}
        />
      </div>
      <div style={{ position: "absolute", top: 890, width: 1000 }}>
        <Words text="Pick up the shifts" delay={END + 12} size={84} weight={500} />
      </div>
      <div style={{ position: "absolute", top: 990, width: 1000 }}>
        <Words text="**that pay.**" delay={END + 20} size={84} weight={500} />
      </div>
      <div
        style={{
          position: "absolute",
          top: 1130,
          fontFamily,
          fontSize: 36,
          color: C.muted,
          opacity: sub,
          transform: `translateY(${(1 - sub) * 16}px)`,
        }}
      >
        Forecasts from <span style={{ color: C.text }}>your own</span> shift history.
      </div>
      <div
        style={{
          position: "absolute",
          top: 1290,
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
      <div style={{ position: "absolute", left: 0, right: 0, top: -90, height: 320, background: "radial-gradient(ellipse 62% 50% at 50% 50%, rgba(8,11,12,0.82), rgba(8,11,12,0))" }} />
      <div style={{ position: "relative", padding: "0 70px" }}>{children}</div>
    </div>
  )
}

const Sub: React.FC<{ frame: number; at: number; to: number; top: number; children: React.ReactNode }> = ({ frame, at, to, top, children }) => {
  if (frame < at || frame > to) return null
  const q = sp(frame - at, 18, 120)
  const out = lerp(frame, to - 10, to, 0, 1, Easing.linear)
  return (
    <div style={{ position: "absolute", left: 0, right: 0, top, textAlign: "center", fontFamily, fontSize: 38, fontWeight: 300, color: C.text, opacity: q * (1 - out), transform: `translateY(${(1 - q) * 16}px)` }}>
      {children}
    </div>
  )
}

export const WorthIt: React.FC = () => {
  const frame = useCurrentFrame()
  const glow = 0.18 + lerp(frame, BARS[0], BARS[1], 0, 0.2) + lerp(frame, CARD_IN[0], CARD_IN[1], 0, 0.06)
  return (
    <AbsoluteFill style={{ backgroundColor: C.bg, overflow: "hidden" }}>
      <Aurora glow={glow} streaks={false} />
      <Tiles frame={frame} />
      <Hand frame={frame} />
      <WallLabel frame={frame} />
      <Bars frame={frame} />
      <AppCard frame={frame} />
      <RestChip frame={frame} />
      <EndCard frame={frame} />

      <Caption frame={frame} from={0} to={PULL[0] + 6} top={300}>
        <Words text="Which shifts are **actually worth it?**" delay={4} size={80} weight={500} />
      </Caption>
      <Caption frame={frame} from={PULL[0] + 10} to={SORT[0] + 4} top={250}>
        <Words text="521 only looks at **your shifts.**" delay={PULL[0] + 12} size={70} weight={500} />
      </Caption>
      <Sub frame={frame} at={PULL[0] + 34} to={SORT[0] + 4} top={420}>
        Your tables. Your last 12 weeks.
      </Sub>
      <Caption frame={frame} from={SORT[0] + 12} to={LEFT - 2} top={250}>
        <Words text="Your **Fridays.**" delay={SORT[0] + 14} size={70} weight={500} />
      </Caption>
      <Caption frame={frame} from={LEFT + 2} to={CARD_IN[0] + 8} top={250}>
        <Words text="Then it maps **the rest of your month.**" delay={LEFT + 4} size={70} weight={500} />
      </Caption>
      <Caption frame={frame} from={CARD_IN[0] + 14} to={HL1 - 2} top={300}>
        <Words text="Right in **your 521.**" delay={CARD_IN[0] + 16} size={70} weight={500} />
      </Caption>
      <Caption frame={frame} from={HL1} to={HL2 - 2} top={300}>
        <Words text="Short of your goal? **It shows how close.**" delay={HL1 + 2} size={62} weight={500} />
      </Caption>
      <Caption frame={frame} from={HL2} to={CARD_OUT[0] + 4} top={300}>
        <Words text="Built on **your shifts. Only yours.**" delay={HL2 + 2} size={66} weight={500} />
      </Caption>
      <Grain frame={frame} />
    </AbsoluteFill>
  )
}
