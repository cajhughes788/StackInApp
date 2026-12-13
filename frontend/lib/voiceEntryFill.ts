// Turns a voice entry reply (shared/voiceEntry.ts) into what the Add entry
// form should fill in, using only the fields this workspace's form shows.
// Anything that could go in more than one place becomes a question with
// buttons instead of a guess. No money is added up or worked out here except
// putting two amounts said for the same field together.

import type { EntryFormVisibility } from "@shared/entryVisibility"
import type { IncomeCategory } from "@shared/schemas/entry"
import { isShiftNumberTarget, type VoiceAmountTarget, type VoiceEntryCurrent, type VoiceEntryResult } from "@shared/voiceEntry"
import { getSplitCategories, paymentCategoryConfig } from "@/lib/incomeBreakdown"

export const VOICE_SOURCE_FIELDS = ["venmo", "appleCash", "zelle", "checks", "cashApp", "posSales", "cashSales"] as const
export type VoiceSourceField = (typeof VOICE_SOURCE_FIELDS)[number]
// The form's own keys: payment sources, POS/cash tips on top of sales,
// W-2 card tips ("tips") and reported cash, and personal cash (both).
// tipOut / tipIn: W-2 tip-outs and tips from others (shared/tipOuts.ts).
// sales / covers: W-2 shift numbers for tip % (shared/restaurantNumbers.ts);
// covers is a count, not money.
export type VoiceAmountField = VoiceSourceField | "posTips" | "cashTips" | "tips" | "reportedCash" | "unreportedCash" | "tipOut" | "keptCharge" | "tipIn" | "sales" | "covers"

export type VoiceAmountPlacement = {
  field: VoiceAmountField
  // Only for split sources (Venmo, Apple Pay, Zelle, Checks, Cash App);
  // null = the source's usual category.
  category: IncomeCategory | null
}

export type VoiceAmountOption = VoiceAmountPlacement & { label: string }

export type VoiceQuestion = {
  id: string
  amount: number
  isTips: boolean
  options: VoiceAmountOption[]
}

export type VoiceFillPlan = {
  date: string | null
  // Hours for the form's hours box (W-2 "Hours worked" or independent "Hours").
  hours: string | null
  inOut: { inTime: string; inPeriod: "AM" | "PM"; outTime: string; outPeriod: "AM" | "PM" } | null
  positionId: string | null
  amounts: Array<VoiceAmountPlacement & { amount: number }>
  questions: VoiceQuestion[]
  notes: string | null
  // Fields to empty (a fix like "no cash").
  cleared: VoiceAmountField[]
  // Short notes for the person about what was left out and why.
  skipped: string[]
}

export type VoiceFillContext = {
  visibility: EntryFormVisibility
  tipsEnabled: boolean
  dateBounds: { start: string; end: string } | null
}

const money = (amount: number) =>
  `$${amount.toLocaleString("en-US", { minimumFractionDigits: amount % 1 === 0 ? 0 : 2, maximumFractionDigits: 2 })}`

/** "17:00" → { time: "5:00", period: "PM" }. */
export function toTwelveHour(time24: string): { time: string; period: "AM" | "PM" } | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(time24)
  if (!match) return null
  const hour = Number(match[1])
  const minute = match[2]
  if (hour > 23 || Number(minute) > 59) return null
  const period = hour >= 12 ? "PM" : "AM"
  const hour12 = hour % 12 === 0 ? 12 : hour % 12
  return { time: `${hour12}:${minute}`, period }
}

/** "2:47" + "PM" → "14:47"; null when the box isn't a full time. */
export function toTwentyFourHour(time: string, period: string): string | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(time.trim())
  if (!match) return null
  const hour = Number(match[1])
  if (hour < 1 || hour > 12 || Number(match[2]) > 59) return null
  const hour24 = (hour % 12) + (period === "PM" ? 12 : 0)
  return `${String(hour24).padStart(2, "0")}:${match[2]}`
}

/** Hours between two 24-hour times; past midnight counts into the next day. */
export function hoursBetween(inTime: string, outTime: string): number | null {
  const toMinutes = (t: string) => {
    const match = /^(\d{1,2}):(\d{2})$/.exec(t)
    return match ? Number(match[1]) * 60 + Number(match[2]) : null
  }
  const start = toMinutes(inTime)
  const end = toMinutes(outTime)
  if (start === null || end === null) return null
  const minutes = end > start ? end - start : end + 24 * 60 - start
  return Math.round((minutes / 60) * 100) / 100
}

function sourceShown(visibility: EntryFormVisibility, field: VoiceSourceField): boolean {
  if (visibility.mode !== "independent") return false
  switch (field) {
    case "venmo": return visibility.showVenmo
    case "appleCash": return visibility.showAppleCash
    case "zelle": return visibility.showZelle
    case "checks": return visibility.showChecks
    case "cashApp": return visibility.showCashApp
    case "posSales": return visibility.showPosSales
    case "cashSales": return visibility.showCashSales
  }
}

const isSourceField = (field: string): field is VoiceSourceField =>
  (VOICE_SOURCE_FIELDS as readonly string[]).includes(field)

const isSplitSource = (field: VoiceSourceField) => paymentCategoryConfig[field].entryStyle === "split"

/** The amount fields this form shows, as the server's target names. */
export function voiceFieldsFor(visibility: EntryFormVisibility, tipsEnabled: boolean): VoiceAmountTarget[] {
  if (visibility.mode === "w2") {
    const fields: VoiceAmountTarget[] = []
    if (visibility.showTips) fields.push("cardTips")
    if (visibility.showReportedCash) fields.push("reportedCash")
    if (visibility.showUnreportedCash) fields.push("personalCash")
    if (visibility.showTipOut) fields.push("tipOut")
    if (visibility.showTipOut && visibility.tipOutFromKept) fields.push("keptCardTips")
    if (visibility.showTipIn) fields.push("tipIn")
    if (visibility.showSales) fields.push("sales")
    if (visibility.showCovers) fields.push("covers")
    return fields
  }
  const fields: VoiceAmountTarget[] = VOICE_SOURCE_FIELDS.filter((field) => sourceShown(visibility, field))
  if (tipsEnabled && visibility.showPosSales) fields.push("posTips")
  if (tipsEnabled && visibility.showCashSales) fields.push("cashTips")
  if (visibility.showIndependentUnreportedCash) fields.push("personalCash")
  return fields
}

function optionLabel(placement: VoiceAmountPlacement, visibility: EntryFormVisibility): string {
  const { field, category } = placement
  if (field === "tips") return "Total charge tips"
  if (field === "reportedCash") return "Reported cash"
  if (field === "unreportedCash") return "Personal cash"
  if (field === "tipOut") return "Tipped out"
  if (field === "keptCharge") return "Charge tips you kept"
  if (field === "tipIn") return "Tips from others"
  if (field === "sales") return "Sales"
  if (field === "covers") return "Covers"
  if (field === "posTips") return "Card tips"
  if (field === "cashTips") return "Cash tips"
  const label = field === "posSales" ? "Card / POS" : paymentCategoryConfig[field].label
  if (category === "tips") return `${label} tips`
  return visibility.mode === "independent" && field === "cashSales" ? "Cash" : label
}

// Where an amount said with no kind could go, and where tips could go.
function optionsFor(isTips: boolean, ctx: VoiceFillContext): VoiceAmountPlacement[] {
  const { visibility, tipsEnabled } = ctx
  if (visibility.mode === "w2") {
    const options: VoiceAmountPlacement[] = []
    if (visibility.showTips) options.push({ field: "tips", category: null })
    if (visibility.showReportedCash) options.push({ field: "reportedCash", category: null })
    if (!isTips && visibility.showUnreportedCash) options.push({ field: "unreportedCash", category: null })
    return options
  }
  if (isTips && tipsEnabled) {
    const options: VoiceAmountPlacement[] = []
    if (visibility.showPosSales) options.push({ field: "posTips", category: null })
    if (visibility.showCashSales) options.push({ field: "cashTips", category: null })
    for (const field of VOICE_SOURCE_FIELDS) {
      if (sourceShown(visibility, field) && isSplitSource(field)) options.push({ field, category: "tips" })
    }
    return options
  }
  const options: VoiceAmountPlacement[] = VOICE_SOURCE_FIELDS
    .filter((field) => sourceShown(visibility, field))
    .map((field) => ({ field, category: null }))
  if (!isTips && visibility.showIndependentUnreportedCash) options.push({ field: "unreportedCash", category: null })
  return options
}

// A target the server sent, as a form field — or null when it isn't on this form.
function placementFor(target: VoiceAmountTarget, category: IncomeCategory | null, ctx: VoiceFillContext): VoiceAmountPlacement | null {
  const { visibility, tipsEnabled } = ctx
  const fields = voiceFieldsFor(visibility, tipsEnabled)
  if (!fields.includes(target)) return null
  if (target === "cardTips") return { field: "tips", category: null }
  if (target === "personalCash") return { field: "unreportedCash", category: null }
  if (target === "keptCardTips") return { field: "keptCharge", category: null }
  if (target === "reportedCash" || target === "posTips" || target === "cashTips" || target === "tipOut" || target === "tipIn" || target === "sales" || target === "covers") {
    return { field: target, category: null }
  }
  if (isSourceField(target)) {
    if (!isSplitSource(target) || !category) return { field: target, category: null }
    const allowed = getSplitCategories(target, tipsEnabled)
    return { field: target, category: allowed.includes(category) ? category : null }
  }
  return null
}

export function planVoiceFill(result: VoiceEntryResult, ctx: VoiceFillContext): VoiceFillPlan {
  const { visibility, dateBounds } = ctx
  const skipped: string[] = []

  let date: string | null = null
  if (result.date) {
    if (!dateBounds || (result.date >= dateBounds.start && result.date <= dateBounds.end)) {
      date = result.date
    } else {
      skipped.push("That day is outside the period you're looking at, so the date wasn't changed.")
    }
  }

  // Hours box vs in/out times, whichever this form has.
  const hasInOut = visibility.mode === "w2" && visibility.showInOutTimes
  const hasHoursBox =
    (visibility.mode === "w2" && visibility.showHoursManual) || (visibility.mode === "independent" && visibility.showHours)
  let hours: string | null = null
  let inOut: VoiceFillPlan["inOut"] = null
  if (hasInOut && result.inTime && result.outTime) {
    const start = toTwelveHour(result.inTime)
    const end = toTwelveHour(result.outTime)
    if (start && end) inOut = { inTime: start.time, inPeriod: start.period, outTime: end.time, outPeriod: end.period }
  }
  if (hasHoursBox) {
    if (result.hours) {
      hours = String(result.hours)
    } else if (result.inTime && result.outTime) {
      const worked = hoursBetween(result.inTime, result.outTime)
      if (worked) hours = String(worked)
    }
  }

  // Times were said but couldn't be made out, or only one came through: say so
  // rather than leave the boxes quietly empty.
  const oneTimeOnly = Boolean(result.inTime) !== Boolean(result.outTime)
  if ((hasInOut || hasHoursBox) && !inOut && !hours && (result.timesUnclear || oneTimeOnly)) {
    skipped.push("Didn't catch the times. Tap Fix by voice and say them again, or type them in.")
  }

  const positionId = visibility.mode === "w2" && visibility.showRate ? result.positionId : null

  // Amounts: placed ones are put together per field (and category); the rest become questions.
  const placed = new Map<string, VoiceAmountPlacement & { amount: number }>()
  const questions: VoiceQuestion[] = []
  result.amounts.forEach((item, index) => {
    const isTips = item.target === "tipsUnsure" || item.target === "cardTips" || item.target === "posTips" ||
      item.target === "cashTips" || item.category === "tips"
    let placement = item.target === "unsure" || item.target === "tipsUnsure"
      ? null
      : placementFor(item.target, item.category, ctx)
    // Sales or covers with no box on this form: not money to place elsewhere.
    if (!placement && isShiftNumberTarget(item.target)) return
    if (!placement) {
      const options = optionsFor(item.target === "tipsUnsure", ctx)
      if (options.length === 1) {
        placement = options[0]
      } else if (options.length === 0) {
        skipped.push(
          visibility.mode === "w2"
            ? `${money(item.amount)} wasn't added: your pay is worked out from your hours and rate.`
            : `${money(item.amount)} wasn't added: there's no field for it on this form.`
        )
        return
      } else {
        questions.push({
          id: `q${index}`,
          amount: item.amount,
          isTips,
          options: options.map((option) => ({ ...option, label: optionLabel(option, visibility) })),
        })
        return
      }
    }
    const key = `${placement.field}:${placement.category ?? ""}`
    const existing = placed.get(key)
    const total = (existing?.amount ?? 0) + item.amount
    placed.set(key, { ...placement, amount: placement.field === "covers" ? Math.round(total) : Math.round(total * 100) / 100 })
  })

  const notes = visibility.showNotes && result.notes ? result.notes : null

  const cleared: VoiceAmountField[] = []
  for (const target of result.remove ?? []) {
    const placement = placementFor(target, null, ctx)
    if (placement && !cleared.includes(placement.field)) cleared.push(placement.field)
  }

  return { date, hours, inOut, positionId, amounts: [...placed.values()], questions, notes, cleared, skipped }
}

/** A form box's key as the server's target name. */
function targetFor(field: VoiceAmountField): VoiceAmountTarget {
  if (field === "tips") return "cardTips"
  if (field === "unreportedCash") return "personalCash"
  if (field === "keptCharge") return "keptCardTips"
  return field
}

export type VoiceFormSnapshot = {
  date: string
  today: string
  inTime: string
  inPeriod: string
  outTime: string
  outPeriod: string
  hours: string
  positionId: string | null
  amounts: Partial<Record<VoiceAmountField, string>>
}

/** What's on the form now, for a "Fix by voice" request: only boxes this form
 * shows and that have something in them, plus amounts still waiting on a
 * "where does it go?" answer. */
export function voiceCurrentFor(
  form: VoiceFormSnapshot,
  openQuestions: VoiceQuestion[],
  ctx: Pick<VoiceFillContext, "visibility" | "tipsEnabled">
): VoiceEntryCurrent {
  const { visibility } = ctx
  const shown = new Set(voiceFieldsFor(visibility, ctx.tipsEnabled))
  const hasInOut = visibility.mode === "w2" && visibility.showInOutTimes
  const inTime = hasInOut ? toTwentyFourHour(form.inTime, form.inPeriod) : null
  const outTime = hasInOut ? toTwentyFourHour(form.outTime, form.outPeriod) : null
  const hours = Number(form.hours)
  const amounts: VoiceEntryCurrent["amounts"] = []
  for (const [field, value] of Object.entries(form.amounts) as Array<[VoiceAmountField, string | undefined]>) {
    const amount = Math.round(Number(value ?? "") * 100) / 100
    const target = targetFor(field)
    if (shown.has(target) && Number.isFinite(amount) && amount > 0) amounts.push({ target, category: null, amount })
  }
  for (const question of openQuestions) {
    amounts.push({ target: question.isTips ? "tipsUnsure" : "unsure", category: null, amount: question.amount })
  }
  return {
    date: form.date && form.date !== form.today ? form.date : null,
    inTime: inTime && outTime ? inTime : null,
    outTime: inTime && outTime ? outTime : null,
    hours: Number.isFinite(hours) && hours > 0 && hours <= 24 ? hours : null,
    positionId: visibility.mode === "w2" && visibility.showRate ? form.positionId : null,
    amounts: amounts.slice(0, 20),
  }
}

/** Words for the phone's speech recognition to listen for on this form, so
 * payment names and the person's own position titles are heard right. */
export function voiceHintsFor(visibility: EntryFormVisibility, tipsEnabled: boolean, positionTitles: string[] = []): string[] {
  const hints = new Set<string>(["tips", "hours", "today", "yesterday"])
  if (visibility.mode === "w2") {
    if (visibility.showTips) hints.add("card tips").add("credit card tips").add("charge tips")
    if (visibility.showReportedCash) hints.add("reported cash").add("cash tips")
    if (visibility.showUnreportedCash) hints.add("personal cash")
    if (visibility.showInOutTimes) hints.add("clocked in").add("clocked out")
    if (visibility.showTipOut) hints.add("tipped out").add("tip out").add("busser")
    if (visibility.showTipOut && visibility.tipOutFromKept) hints.add("kept")
    if (visibility.showTipIn) hints.add("tipped in").add("tip pool")
    if (visibility.showSales) hints.add("sales").add("sold").add("rang up")
    if (visibility.showCovers) hints.add("covers").add("guests")
  } else {
    const names: Record<VoiceSourceField, string[]> = {
      venmo: ["Venmo"],
      appleCash: ["Apple Pay", "Apple Cash"],
      zelle: ["Zelle"],
      checks: ["check", "checks"],
      cashApp: ["Cash App"],
      posSales: ["card", "Square", "Clover", "POS"],
      cashSales: ["cash"],
    }
    for (const field of VOICE_SOURCE_FIELDS) {
      if (sourceShown(visibility, field)) names[field].forEach((name) => hints.add(name))
    }
    if (tipsEnabled) hints.add("card tips").add("cash tips")
    if (visibility.showIndependentUnreportedCash) hints.add("personal cash")
  }
  for (const title of positionTitles) {
    if (title.trim()) hints.add(title.trim())
  }
  return [...hints].slice(0, 100)
}
