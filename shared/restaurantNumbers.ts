// /shared/restaurantNumbers.ts
// ------------------------------------------------------------
// Restaurant numbers for W-2 shifts: sales, tip %, covers.
//
//   tip %          = tips made ÷ sales × 100   (card + reported cash tips)
//   share kept     = tips kept ÷ tips made × 100   (after tip-outs, plus tips
//                    from others: shared/tipOuts.ts; needs no sales)
//   tips per cover = tips made ÷ covers
//   sales per cover = sales ÷ covers
//
// A shift without sales (or covers) recorded is left out of that number,
// never counted as 0: a shift where sales weren't written down would
// otherwise drag the tip % toward 0. Over several shifts each number is a
// total over a total (all tips ÷ all sales), so a big night weighs more than
// a slow one, the way the shifts actually added up.
//
// None of this changes pay, totals or taxes.
// ------------------------------------------------------------
import { getKeptTips } from "./tipOuts"

type AnyEntry = Record<string, any> | null | undefined

function positive(value: unknown): number | null {
  if (value == null || value === "") return null
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? n : null
}

function num(value: unknown): number {
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? n : 0
}

// Cents (or a tenth of a percent), rounding half up even when binary floats
// land just under the half.
function roundTo(n: number, places: number): number {
  const f = 10 ** places
  return Math.round(Number((n * f).toFixed(6))) / f
}

function isW2(entry: AnyEntry): boolean {
  return entry?.workspace !== "independent" && entry?.kind !== "refund"
}

/** Card + reported cash tips made on the shift, before any tip-out. */
export function getTipsMade(entry: AnyEntry): number {
  if (!isW2(entry)) return 0
  const w2 = entry?.w2 ?? entry
  return num(w2?.tips) + num(w2?.reportedCash)
}

/** Sales recorded on the shift, or null when none were recorded. */
export function getShiftSales(entry: AnyEntry): number | null {
  if (!isW2(entry)) return null
  return positive((entry?.w2 ?? entry)?.sales)
}

/** Covers / guests recorded on the shift, or null when none were recorded. */
export function getShiftCovers(entry: AnyEntry): number | null {
  if (!isW2(entry)) return null
  const covers = positive((entry?.w2 ?? entry)?.covers)
  return covers == null ? null : Math.round(covers)
}

export type ShiftRestaurantNumbers = {
  sales: number | null
  covers: number | null
  /** Tips made ÷ sales, as a percent with one decimal. */
  tipPercent: number | null
  tipsPerCover: number | null
  salesPerCover: number | null
}

/** Tip % and per-cover numbers for one shift. */
export function getShiftRestaurantNumbers(entry: AnyEntry): ShiftRestaurantNumbers {
  const sales = getShiftSales(entry)
  const covers = getShiftCovers(entry)
  const made = getTipsMade(entry)
  return {
    sales,
    covers,
    tipPercent: sales != null ? roundTo((made / sales) * 100, 1) : null,
    tipsPerCover: covers != null ? roundTo(made / covers, 2) : null,
    salesPerCover: covers != null && sales != null ? roundTo(sales / covers, 2) : null,
  }
}

export type RestaurantNumbersSummary = {
  /** Total sales over the shifts that recorded sales. */
  sales: number
  /** Total covers over the shifts that recorded covers. */
  covers: number
  shiftsWithSales: number
  shiftsWithCovers: number
  tipPercent: number | null
  tipsPerCover: number | null
  salesPerCover: number | null
  /** Tips made (card + reported cash) over every shift, sales or not. */
  tipsMade: number
  /** Tips kept after tip-outs and tips from others, over every shift. */
  tipsKept: number
  /** Shifts with a tip-out or tips from others. */
  shiftsWithTipOuts: number
  /** tipsKept ÷ tipsMade as a whole percent; null with no tips made. */
  keptShare: number | null
}

/** The same numbers over many shifts (a pay period, a month). */
export function summarizeRestaurantNumbers(entries: readonly AnyEntry[]): RestaurantNumbersSummary {
  let sales = 0
  let tipsOnSales = 0
  let tipsMade = 0
  let tipsKept = 0
  let shiftsWithTipOuts = 0
  let shiftsWithSales = 0
  let covers = 0
  let tipsOnCovers = 0
  let shiftsWithCovers = 0
  // Sales per cover needs both on the same shift.
  let salesWithCovers = 0
  let coversWithSales = 0

  for (const entry of entries) {
    const shiftSales = getShiftSales(entry)
    const shiftCovers = getShiftCovers(entry)
    const made = getTipsMade(entry)
    if (isW2(entry)) {
      tipsMade += made
      tipsKept += getKeptTips(entry)
      if (hasTipOut(entry)) shiftsWithTipOuts += 1
    }
    if (shiftSales != null) {
      sales += shiftSales
      tipsOnSales += made
      shiftsWithSales += 1
    }
    if (shiftCovers != null) {
      covers += shiftCovers
      tipsOnCovers += made
      shiftsWithCovers += 1
      if (shiftSales != null) {
        salesWithCovers += shiftSales
        coversWithSales += shiftCovers
      }
    }
  }

  return {
    sales: roundTo(sales, 2),
    covers,
    shiftsWithSales,
    shiftsWithCovers,
    tipPercent: sales > 0 ? roundTo((tipsOnSales / sales) * 100, 1) : null,
    tipsPerCover: covers > 0 ? roundTo(tipsOnCovers / covers, 2) : null,
    salesPerCover: coversWithSales > 0 ? roundTo(salesWithCovers / coversWithSales, 2) : null,
    tipsMade: roundTo(tipsMade, 2),
    tipsKept: roundTo(tipsKept, 2),
    shiftsWithTipOuts,
    keptShare: keptShare(tipsMade, tipsKept),
  }
}

/** Tips kept ÷ tips made as a whole percent ($144 of $180 is 80); null with
 * no tips made. Over 100 when tips from others outweigh the tip-out. */
export function keptShare(made: number, kept: number): number | null {
  return made > 0 ? roundTo((kept / made) * 100, 0) : null
}

function hasTipOut(entry: AnyEntry): boolean {
  const w2 = entry?.w2 ?? entry
  return num(w2?.tipOut) > 0 || num(w2?.tipIn) > 0
}
