import { SettingsType } from "./schemas/settings"
import { EntryType } from "./schemas/entry"
import {
  getIncomeBreakdownTotalForPaymentMethod,
  getNonCustomOtherIncome,
} from "./independentIncome"

/* ------------------------------------------------------------
 * FORM VISIBILITY TYPES — used ONLY for the entry form
 * ------------------------------------------------------------ */
export type W2FormVisibility = {
  mode: "w2"
  showNotes: boolean

  showHoursSection: boolean
  showHoursManual: boolean
  showInOutTimes: boolean
  showRate: boolean

  showTips: boolean
  showReportedCash: boolean
  showUnreportedCash: boolean
  // Tip-outs and tips from others (settings askTipOut / askTipIn).
  showTipOut: boolean
  // The tip-out is worked out from "charge tips you kept" (tipOutRule
  // basis "kept") instead of typed.
  tipOutFromKept: boolean
  showTipIn: boolean
  // Restaurant numbers (settings askSales / askCovers).
  showSales: boolean
  showCovers: boolean

  showBreakDeduction: boolean
  showCustomDeductions: boolean
}

export type IndependentFormVisibility = {
  mode: "independent"
  showNotes: boolean

  showHours: boolean
  showVenmo: boolean
  showAppleCash: boolean
  showZelle: boolean
  showChecks: boolean
  showCashApp: boolean
  showPosSales: boolean
  showCashSales: boolean

  // "Receives Tips" — adds a Tips line to every income source (see
  // resolveIndependentFormVisibility). Replaced the separate Credit Card
  // Tips / Reported Cash fields.
  showSourceTips: boolean
  showIndependentUnreportedCash: boolean

  showCustomIncome: boolean
}

/** Union used ONLY by <EntryForm /> */
export type EntryFormVisibility =
  | W2FormVisibility
  | IndependentFormVisibility

/* ------------------------------------------------------------
 * FORM VISIBILITY RESOLVERS
 * ------------------------------------------------------------ */
export function resolveW2FormVisibility(
  settings: SettingsType["w2"]
): Omit<W2FormVisibility, "mode" | "showNotes"> {
  const usingHours = settings?.useHours ?? true
  const usingInOutMode =
    settings?.workInputMode === "enter_in_out_times"

  const isTipped = settings?.isTippedEmployee ?? false
  const askCardTips = settings?.askCardTips ?? false
  const askReportedCash = settings?.askReportedCash ?? false
  const askUnreportedCash = settings?.askUnreportedCash ?? false

  return {
    showHoursSection: usingHours,
    showHoursManual: usingHours && !usingInOutMode,
    showInOutTimes: usingHours && usingInOutMode,
    showRate: usingHours,

    showTips: isTipped && askCardTips,
    showReportedCash: isTipped && askReportedCash,
    showUnreportedCash: isTipped && askUnreportedCash,
    showTipOut: isTipped && (settings?.askTipOut ?? false),
    tipOutFromKept: isTipped && (settings?.askTipOut ?? false) && settings?.tipOutRule?.basis === "kept",
    showTipIn: isTipped && (settings?.askTipIn ?? false),
    showSales: isTipped && (settings?.askSales ?? false),
    showCovers: isTipped && (settings?.askCovers ?? false),

    showBreakDeduction: usingHours,
    showCustomDeductions:
      Array.isArray(settings?.customDeductions) &&
      (settings.customDeductions?.length ?? 0) > 0,
  }
}

/* ------------------------------------------------------------
 * TIPS AS A CATEGORY OF EVERY SOURCE
 * Card tips now live inside Card / POS sales and cash tips inside Cash
 * (entered on top of sales). The old per-type toggles (askCardTips /
 * askReportedCash) still count as having that source turned on, so nobody
 * who used them loses the field — without rewriting saved settings.
 * ------------------------------------------------------------ */
export function isPosSalesSourceEnabled(settings: SettingsType["independent"]): boolean {
  return (
    settings?.enablePosSales === true ||
    (settings?.isTippedIndependent === true && settings?.askCardTips === true)
  )
}

export function isCashSourceEnabled(settings: SettingsType["independent"]): boolean {
  return (
    settings?.enableCashSales === true ||
    (settings?.isTippedIndependent === true && settings?.askReportedCash === true)
  )
}

export function resolveIndependentFormVisibility(
  settings: SettingsType["independent"]
): Omit<IndependentFormVisibility, "mode" | "showNotes"> {
  const isTipped = settings?.isTippedIndependent === true

  return {
    showHours: settings?.trackHours === true,
    showVenmo: settings?.enableVenmo === true,
    showAppleCash: settings?.enableApplePay === true,
    showZelle: settings?.enableZelle === true,
    showChecks: settings?.enableChecks === true,
    showCashApp: settings?.enableCashApp === true,
    showPosSales: isPosSalesSourceEnabled(settings),
    showCashSales: isCashSourceEnabled(settings),

    showSourceTips: isTipped,
    // Personal Cash isn't a kind of tip — it's its own option now (Built-in
    // income sources), no longer gated by "Receives Tips".
    showIndependentUnreportedCash: settings?.askUnreportedCash === true,

    // Always available: "Other income" lets anyone record money from another
    // payer or platform on the go, naming it as they go (saved names are
    // offered as suggestions — see frontend/lib/incomeNames.ts).
    showCustomIncome: true,
  }
}

export function resolveEntryFormVisibility(
  settings: SettingsType,
  activeWorkspace: "w2" | "independent"
): EntryFormVisibility {
  const common = {
    showNotes: settings.common?.useNotes === true,
  }

  if (activeWorkspace === "w2") {
    return {
      mode: "w2",
      ...common,
      ...resolveW2FormVisibility(settings.w2),
    }
  }

  return {
    mode: "independent",
    ...common,
    ...resolveIndependentFormVisibility(
      settings.independent
    ),
  }
}

/* ------------------------------------------------------------
 * GRID VISIBILITY — used ONLY for the EntriesGrid
 * Based STRICTLY on entry data, not settings.
 * ------------------------------------------------------------ */
export type EntryGridVisibility =
  | {
      mode: "w2"
      showNotes: boolean
      showTips: boolean
      showReportedCash: boolean
      showUnreportedCash: boolean
      // Shifts with a tip-out / tips from others in this period.
      showTipOut: boolean
      showTipIn: boolean
      // Shifts with sales / covers recorded in this period.
      showSales: boolean
      showCovers: boolean
      showHours: boolean
      showRate: boolean
      showDayTotal: true
    }
  | {
      mode: "independent"
      showNotes: boolean
      showHours: boolean
      showTips: boolean
      showReportedCash: boolean
      showUnreportedCash: boolean
      showVenmo: boolean
      showAppleCash: boolean
      showZelle: boolean
      showChecks: boolean
      showCashApp: boolean
      showPosSales: boolean
      showCashSales: boolean
      // "Other" income that isn't custom income — mainly bank deposits
      // confirmed with "Paid via: Other" (getNonCustomOtherIncome).
      showOtherIncome: boolean
      showCustomIncome: boolean
      showDayTotal: true
    }

/* ------------------------------------------------------------
 * GRID VISIBILITY RESOLVER — ENTRY DATA DRIVEN
 * ------------------------------------------------------------ */
export function resolveEntryGridVisibility(
  entries: EntryType[],
  activeWorkspace: "w2" | "independent"
): EntryGridVisibility {
  const notesUsed = entries.some(
    (e) => (e.notes?.trim()?.length ?? 0) > 0
  )

  if (activeWorkspace === "w2") {
    const tipsUsed = entries.some((e) => (e.w2?.tips ?? 0) > 0)
    const reportedUsed = entries.some(
      (e) => (e.w2?.reportedCash ?? 0) > 0
    )
    const unreportedUsed = entries.some(
      (e) => (e.w2?.unreportedCash ?? 0) > 0
    )

    const hoursUsed =
      entries.some((e) => (e.totals?.paidHours ?? 0) > 0) ||
      entries.some((e) => (e.w2?.hours ?? 0) > 0) ||
      entries.some((e) => e.w2?.inTime && e.w2?.outTime)

    const rateUsed = entries.some((e) => (e.w2?.rate ?? 0) > 0)

    return {
      mode: "w2",
      showNotes: notesUsed,
      showTips: tipsUsed,
      showReportedCash: reportedUsed,
      showUnreportedCash: unreportedUsed,
      showTipOut: entries.some((e) => (e.w2?.tipOut ?? 0) > 0),
      showTipIn: entries.some((e) => (e.w2?.tipIn ?? 0) > 0),
      showSales: entries.some((e) => (e.w2?.sales ?? 0) > 0),
      showCovers: entries.some((e) => (e.w2?.covers ?? 0) > 0),
      showHours: hoursUsed,
      showRate: rateUsed,
      showDayTotal: true,
    }
  }

  // Independent
  const hoursUsed = entries.some((e) => (e.independent?.hours ?? 0) > 0)
  // Any card money — old card tips, or a deposit marked "Card" — belongs in
  // the Card / POS column (see getIndependentColumnTotal in entries-grid).
  const cardUsed = entries.some(
    (e) => getIncomeBreakdownTotalForPaymentMethod(e.independent, "card") > 0
  )
  const otherIncomeUsed = entries.some(
    (e) => getNonCustomOtherIncome(e.independent).total > 0.005
  )
  const unreportedUsed = entries.some(
    (e) => (e.independent?.unreportedCashTips ?? e.independent?.unreportedCash ?? 0) > 0
  )
  const venmoUsed = entries.some(
    (e) => getIncomeBreakdownTotalForPaymentMethod(e.independent, "venmo") > 0
  )
  const appleUsed = entries.some(
    (e) => getIncomeBreakdownTotalForPaymentMethod(e.independent, "apple_cash") > 0
  )
  const zelleUsed = entries.some(
    (e) => getIncomeBreakdownTotalForPaymentMethod(e.independent, "zelle") > 0
  )
  const checksUsed = entries.some(
    (e) => getIncomeBreakdownTotalForPaymentMethod(e.independent, "check") > 0
  )
  const cashAppUsed = entries.some(
    (e) => getIncomeBreakdownTotalForPaymentMethod(e.independent, "cash_app") > 0
  )
  // Card tips (legacy "card" + tips) show in the Card / POS column and cash
  // tips in the Cash column — see getIndependentColumnTotal in entries-grid.
  const posUsed = cardUsed || entries.some(
    (e) => getIncomeBreakdownTotalForPaymentMethod(e.independent, "pos") > 0
  )
  const cashUsed = entries.some(
    (e) => getIncomeBreakdownTotalForPaymentMethod(e.independent, "cash") > 0
  )
  const customIncomeUsed = entries.some(
    (e) => (e.independent?.customIncome?.length ?? 0) > 0
  )

  return {
    mode: "independent",
    showNotes: notesUsed,
    showHours: hoursUsed,
    // Folded into the Card / POS and Cash columns.
    showTips: false,
    showReportedCash: false,
    showUnreportedCash: unreportedUsed,
    showVenmo: venmoUsed,
    showAppleCash: appleUsed,
    showZelle: zelleUsed,
    showChecks: checksUsed,
    showCashApp: cashAppUsed,
    showPosSales: posUsed,
    showCashSales: cashUsed,
    showOtherIncome: otherIncomeUsed,
    showCustomIncome: customIncomeUsed,
    showDayTotal: true,
  }
}
