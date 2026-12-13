// Made-up shift history for the "Which shifts are worth it?" ad.
// 90 days of a server's W-2 shifts (invented, seeded so it's the same every
// run), run through the app's own forecast (shared/monthForecast.ts) so every
// number the ad shows is what 521 would show for this history.
//
// Run: npm run forecast-data  →  src/w2/forecast-data.json
import { writeFileSync } from "node:fs"
import { DateTime } from "luxon"
import { checkGoal, forecastMonth } from "../../../shared/monthForecast"
import type { EntryType } from "../../../shared/schemas/entry"

const ZONE = "America/Los_Angeles"
// Thursday evening, Dec 10 2026: tonight's shift is logged.
const NOW = DateTime.fromISO("2026-12-10T23:30:00", { zone: ZONE })
const GOAL = 4300

// How often this server works each weekday, and what a night there usually brings home.
// Luxon weekday: 1 = Mon … 7 = Sun.
const PATTERN: Record<number, { rate: number; avg: number }> = {
  1: { rate: 0.15, avg: 118 },
  2: { rate: 0.5, avg: 134 },
  3: { rate: 0.75, avg: 158 },
  4: { rate: 0.8, avg: 186 },
  5: { rate: 0.95, avg: 296 },
  6: { rate: 0.9, avg: 324 },
  7: { rate: 0.6, avg: 212 },
}

let seed = 52110
const rand = () => {
  seed = (seed * 16807) % 2147483647
  return seed / 2147483647
}

const entries: EntryType[] = []
const shifts: Array<{ date: string; weekday: number; takeHome: number }> = []
for (let day = NOW.startOf("day").minus({ days: 89 }); day <= NOW.startOf("day"); day = day.plus({ days: 1 })) {
  const p = PATTERN[day.weekday]
  const worked = day.hasSame(NOW, "day") ? true : rand() < p.rate
  if (!worked) continue
  const takeHome = Math.round(p.avg * (0.82 + rand() * 0.36) * 100) / 100
  const date = day.toISODate()!
  shifts.push({ date, weekday: day.weekday, takeHome })
  entries.push({
    workspace: "w2",
    kind: "income",
    date,
    totals: { totalHours: 6, paidHours: 6, breakDeductionAmount: 0, customDeductionsAmount: 0, dayTotal: takeHome, taxableTotal: takeHome },
  } as unknown as EntryType)
}

const forecast = forecastMonth(entries, { includePersonalCash: false, timeZone: ZONE, now: NOW })
const goal = checkGoal(forecast, GOAL)

writeFileSync(
  new URL("../src/w2/forecast-data.json", import.meta.url),
  JSON.stringify({ now: NOW.toISO(), goal: GOAL, shifts, forecast, goalCheck: goal }, null, 2)
)
console.log(
  JSON.stringify(
    {
      shifts: shifts.length,
      soFar: forecast.soFar,
      rest: forecast.rest,
      total: forecast.total,
      confidence: forecast.confidence,
      weeks: forecast.weeksOfHistory,
      goal,
      weekdays: forecast.weekdays.map((w) => [w.weekday, w.daysWorked, w.timesSeen, w.averageTakeHome, w.left, w.expected]),
    },
    null,
    1
  )
)
