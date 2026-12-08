// /shared/monthForecast.ts
// ------------------------------------------------------------
// The month's forecast, weekday by weekday (ServerLife's method):
//
//   for each weekday, from the last 90 days of shifts:
//     average take-home on the days you worked it
//     × how often you work it  (days worked ÷ times that weekday came up)
//     × how many of that weekday are left this month
//
//   month total = so far + the rest of the month
//
// Example: Fridays average $180, you worked 4 of the last 5 (80%), and 3
// Fridays are left: $180 × 0.8 × 3 = $432 still to come from Fridays.
//
// Rules:
// - Take-home is the same day total Home shows (computeIncomeGauge.ts),
//   personal cash included only when the workspace's setting says so.
// - History leaves refunds out: a refund isn't a day worked. "So far" keeps
//   them, the same as Home's month total.
// - History starts at the first shift in the last 90 days, so someone who
//   started using 521 three weeks ago isn't treated as having skipped the
//   weeks before.
// - Today counts as still to come until something is logged for it (a
//   server working tonight hasn't logged yet). Once it's logged it's in
//   "so far" and in the history.
// - Nothing here is a promise: confidence says how much history it rests on.
// ------------------------------------------------------------
import { DateTime } from "luxon"
import { computeIncomeGaugeForEntry } from "./computeIncomeGauge"
import type { EntryType } from "./schemas/entry"

export const FORECAST_LOOKBACK_DAYS = 90
/** Below either of these the forecast is "low" confidence. */
export const FORECAST_MIN_SHIFTS = 8
export const FORECAST_MIN_DAYS = 6
/** "high" needs this many weeks of history, with shifts in most of them. */
export const FORECAST_HIGH_WEEKS = 6
export const FORECAST_HIGH_WEEK_COVERAGE = 0.75

export type ForecastConfidence = "low" | "medium" | "high"

export type WeekdayForecast = {
  /** Luxon weekday: 1 = Monday … 7 = Sunday. */
  weekday: number
  /** Times this weekday came up in the history. */
  timesSeen: number
  /** Of those, days with a shift logged. */
  daysWorked: number
  /** daysWorked ÷ timesSeen, 0–1. */
  workRate: number
  /** Average take-home on the days worked; 0 when never worked. */
  averageTakeHome: number
  /** How many of this weekday are still to come this month. */
  left: number
  /** averageTakeHome × workRate × left. */
  expected: number
}

export type MonthForecast = {
  /** This month's take-home logged so far (refunds included, like Home). */
  soFar: number
  /** Expected take-home for the rest of the month. */
  rest: number
  /** soFar + rest. */
  total: number
  confidence: ForecastConfidence
  /** Monday first. */
  weekdays: WeekdayForecast[]
  /** Shifts (non-refund entries) in the history. */
  shifts: number
  /** Different days with a shift in the history. */
  daysWorked: number
  /** Whole weeks the history covers. */
  weeksOfHistory: number
  /** First and last day of the history, or null with no shifts in it. */
  historyFrom: string | null
  historyTo: string | null
}

export type MonthForecastOptions = {
  /** Count personal (unreported) cash, the way Home does for this workspace. */
  includePersonalCash: boolean
  /** The workspace's time zone, so "today" is the person's day. */
  timeZone?: string
  now?: DateTime
}

const DEFAULT_ZONE = "America/Los_Angeles"

const cents = (n: number) => Math.round(Number((n * 100).toFixed(6))) / 100

/** Forecast for the month that `now` falls in. `entries` should cover this
 * month and the 90 days before it; anything else is ignored. */
export function forecastMonth(entries: readonly EntryType[], options: MonthForecastOptions): MonthForecast {
  const zone = options.timeZone || DEFAULT_ZONE
  const now = (options.now ?? DateTime.now()).setZone(zone)
  const today = now.startOf("day")
  const todayKey = today.toISODate()!
  const monthStartKey = today.startOf("month").toISODate()!
  const monthEnd = today.endOf("month").startOf("day")
  const monthEndKey = monthEnd.toISODate()!
  const lookbackStartKey = today.minus({ days: FORECAST_LOOKBACK_DAYS - 1 }).toISODate()!
  const gauge = { includeUnreportedInUI: options.includePersonalCash }

  // So far: everything dated this month, refunds included (Home's total).
  // Shifts by day: non-refund entries in the last 90 days.
  let soFar = 0
  const dayTotals = new Map<string, number>()
  let shifts = 0
  for (const entry of entries) {
    const date = entry.date
    if (!date) continue
    const amount = computeIncomeGaugeForEntry(entry, gauge)
    if (date >= monthStartKey && date <= monthEndKey) soFar += amount
    if (entry.kind === "refund" || date < lookbackStartKey || date > todayKey) continue
    dayTotals.set(date, (dayTotals.get(date) ?? 0) + amount)
    shifts += 1
  }

  const loggedToday = dayTotals.has(todayKey)
  const workedDays = [...dayTotals.keys()].sort()
  const historyFrom = workedDays[0] ?? null
  // Today is history once it's logged; until then it's still to come.
  const historyTo = loggedToday ? todayKey : today.minus({ days: 1 }).toISODate()!

  const weekdays: WeekdayForecast[] = []
  for (let weekday = 1; weekday <= 7; weekday++) {
    weekdays.push({ weekday, timesSeen: 0, daysWorked: 0, workRate: 0, averageTakeHome: 0, left: 0, expected: 0 })
  }

  // Times each weekday came up between the first shift and the history's end.
  let weeksOfHistory = 0
  if (historyFrom && historyFrom <= historyTo) {
    const from = DateTime.fromISO(historyFrom, { zone })
    const to = DateTime.fromISO(historyTo, { zone })
    for (let day = from; day <= to; day = day.plus({ days: 1 })) {
      weekdays[day.weekday - 1].timesSeen += 1
    }
    weeksOfHistory = Math.floor((to.diff(from, "days").days + 1) / 7)
  }
  const takeHomeByWeekday = new Array<number>(7).fill(0)
  for (const [date, total] of dayTotals) {
    const weekday = DateTime.fromISO(date, { zone }).weekday
    weekdays[weekday - 1].daysWorked += 1
    takeHomeByWeekday[weekday - 1] += total
  }

  // Days still to come: today (unless logged) through the month's last day.
  const firstLeft = loggedToday ? today.plus({ days: 1 }) : today
  for (let day = firstLeft; day <= monthEnd; day = day.plus({ days: 1 })) {
    weekdays[day.weekday - 1].left += 1
  }

  let rest = 0
  for (const w of weekdays) {
    w.averageTakeHome = w.daysWorked > 0 ? cents(takeHomeByWeekday[w.weekday - 1] / w.daysWorked) : 0
    w.workRate = w.timesSeen > 0 ? Math.min(1, w.daysWorked / w.timesSeen) : 0
    w.expected = cents(w.averageTakeHome * w.workRate * w.left)
    rest += w.expected
  }
  rest = cents(rest)
  soFar = cents(soFar)

  return {
    soFar,
    rest,
    total: cents(soFar + rest),
    confidence: confidenceFor(workedDays, shifts, weeksOfHistory, historyFrom, zone),
    weekdays,
    shifts,
    daysWorked: workedDays.length,
    weeksOfHistory,
    historyFrom,
    historyTo: historyFrom ? historyTo : null,
  }
}

// Low: too few shifts or days to say much. High: at least 6 weeks of
// history with shifts in at least 3 of every 4 of those weeks (an even
// spread, not one busy stretch). Medium: in between.
function confidenceFor(
  workedDays: string[],
  shifts: number,
  weeksOfHistory: number,
  historyFrom: string | null,
  zone: string
): ForecastConfidence {
  if (shifts < FORECAST_MIN_SHIFTS || workedDays.length < FORECAST_MIN_DAYS || !historyFrom) return "low"
  if (weeksOfHistory < FORECAST_HIGH_WEEKS) return "medium"
  const from = DateTime.fromISO(historyFrom, { zone })
  const weeksWithShifts = new Set<number>()
  for (const date of workedDays) {
    const index = Math.floor(DateTime.fromISO(date, { zone }).diff(from, "days").days / 7)
    if (index < weeksOfHistory) weeksWithShifts.add(index)
  }
  return weeksWithShifts.size / weeksOfHistory >= FORECAST_HIGH_WEEK_COVERAGE ? "high" : "medium"
}

export type GoalCheck =
  | {
      /** The estimated month total reaches the goal. */
      onTrack: true
      /** How far past the goal the estimate lands. */
      over: number
    }
  | {
      onTrack: false
      /** Goal − estimated month total. */
      shortBy: number
      /** Extra shifts at your average day's take-home that would close the gap. */
      moreShifts: number
      /** Your average take-home per day worked, which moreShifts uses. */
      averageDay: number
      /** Up to two weekdays with the best average that are still to come
       * this month and that you've worked at least twice. */
      bestDays: number[]
    }

/** How the month's estimate compares with a monthly goal. Null with no goal,
 * or while the forecast is "low" confidence (no estimate to compare). */
export function checkGoal(forecast: MonthForecast, goal: number | null | undefined, soFar = forecast.soFar): GoalCheck | null {
  if (!goal || !(goal > 0) || forecast.confidence === "low") return null
  const total = cents(soFar + forecast.rest)
  if (total >= goal) return { onTrack: true, over: cents(total - goal) }
  const shortBy = cents(goal - total)
  let worked = 0
  let takeHome = 0
  for (const w of forecast.weekdays) {
    worked += w.daysWorked
    takeHome += w.averageTakeHome * w.daysWorked
  }
  const averageDay = worked > 0 ? cents(takeHome / worked) : 0
  const bestDays = forecast.weekdays
    .filter((w) => w.left > 0 && w.daysWorked >= 2 && w.averageTakeHome > 0)
    .sort((a, b) => b.averageTakeHome - a.averageTakeHome || a.weekday - b.weekday)
    .slice(0, 2)
    .map((w) => w.weekday)
  return {
    onTrack: false,
    shortBy,
    moreShifts: averageDay > 0 ? Math.ceil(Number((shortBy / averageDay).toFixed(6))) : 0,
    averageDay,
    bestDays,
  }
}

/** Short weekday name for a luxon weekday (1 = Mon). */
export function weekdayName(weekday: number): string {
  return ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"][weekday - 1] ?? ""
}
