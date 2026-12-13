import { z } from "zod"

// Tip sheet: a restaurant's nightly tip-out summary (sales, the night's tips,
// and one line per person tipped out, the server's own line included).
// Read from a screenshot (server: tipSheetService.ts) or straight off the
// page by the Safari Shortcut (docs/tip-sheet-shortcut.md), then turned into
// one W-2 shift here. One rule for both, so they always agree:
//
//   card tips   = the sheet's charge tips
//   tipped out  = the charge (and cash) tips that went to everyone else
//   kept        = the person's own line
//
// The AI only copies numbers off the picture; all the math is here.

const MONEY = z.number().min(0).max(1_000_000)
const DATE_KEY = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)

export const TipSheetLineSchema = z.object({
  name: z.string().trim().min(1).max(120),
  // The employee number some sheets print next to the name ("HHC12391").
  employeeId: z.string().trim().max(40).nullable(),
  chargeTips: MONEY,
  cashTips: MONEY,
})
export type TipSheetLine = z.infer<typeof TipSheetLineSchema>

export const TipSheetSchema = z.object({
  date: DATE_KEY.nullable(),
  sales: MONEY.nullable(),
  chargeTips: MONEY.nullable(),
  cashTips: MONEY.nullable(),
  lines: z.array(TipSheetLineSchema).max(60),
})
export type TipSheet = z.infer<typeof TipSheetSchema>

// What the app sends: up to 3 screenshots (a long list can take two), as
// downscaled JPEG/PNG/WebP base64. Nothing is kept on the server.
export const TIP_SHEET_MAX_IMAGES = 3
export const TIP_SHEET_MAX_IMAGE_CHARS = 2_800_000 // ~2 MB of picture
export const TipSheetImageSchema = z.object({
  mediaType: z.enum(["image/jpeg", "image/png", "image/webp"]),
  data: z.string().min(100).max(TIP_SHEET_MAX_IMAGE_CHARS).regex(/^[A-Za-z0-9+/=]+$/),
})
export const TipSheetRequestSchema = z.object({
  kind: z.literal("tipSheet"),
  images: z.array(TipSheetImageSchema).min(1).max(TIP_SHEET_MAX_IMAGES),
})
export type TipSheetRequest = z.infer<typeof TipSheetRequestSchema>

// The server's answer: the sheet, or isTipSheet false for a picture that isn't one.
export const TipSheetResultSchema = z.object({
  isTipSheet: z.boolean(),
  sheet: TipSheetSchema.nullable(),
})
export type TipSheetResult = z.infer<typeof TipSheetResultSchema>

function money(n: unknown): number {
  const v = Number(n)
  return Number.isFinite(v) && v > 0 ? v : 0
}

// Cents, rounding half up even when floats land just under the half.
function round2(n: number): number {
  return Math.round(Number((n * 100).toFixed(6))) / 100
}

function normalizeName(value: string): string {
  return value
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/\([^)]*\)/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
}

/** "Cajetan Hughes (HHC12391)" → name and number, for pages that print them together. */
export function splitNameAndId(text: string): { name: string; employeeId: string | null } {
  const match = text.trim().match(/^(.*?)\s*\(([^)]+)\)\s*$/)
  if (!match) return { name: text.trim(), employeeId: null }
  return { name: match[1].trim() || text.trim(), employeeId: match[2].trim() || null }
}

/** How the person's line is remembered (Settings → Tip income): the
 * employee number when the sheet prints one, since names can repeat. */
export function lineKey(line: TipSheetLine): string {
  return line.employeeId ? `${line.name} (${line.employeeId})` : line.name
}

/** The person's own line, by their saved name or number. null = not on this
 * sheet (or more than one line fits, so it isn't safe to guess). */
export function findMyLine(sheet: TipSheet, saved: string | null | undefined): TipSheetLine | null {
  const want = (saved ?? "").trim()
  if (!want) return null
  const { name, employeeId } = splitNameAndId(want)
  if (employeeId) {
    const byId = sheet.lines.filter((l) => l.employeeId && l.employeeId.toLowerCase() === employeeId.toLowerCase())
    if (byId.length === 1) return byId[0]
  }
  // A bare number typed in Settings.
  const bare = sheet.lines.filter((l) => l.employeeId && l.employeeId.toLowerCase() === want.toLowerCase())
  if (bare.length === 1) return bare[0]
  const wantName = normalizeName(name)
  if (!wantName) return null
  const byName = sheet.lines.filter((l) => normalizeName(l.name) === wantName)
  return byName.length === 1 ? byName[0] : null
}

/** The shift's date: the sheet's, else today, or yesterday before 4 am
 * (a shift that ended after midnight). `now` is the phone's local time. */
export function tipSheetDate(sheet: TipSheet, now: Date): string {
  if (sheet.date) return sheet.date
  const d = new Date(now)
  if (d.getHours() < 4) d.setDate(d.getDate() - 1)
  const pad = (n: number) => String(n).padStart(2, "0")
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

export type TipSheetShift = {
  date: string
  sales: number | null
  /** The shift's card tips box. */
  tips: number
  /** Reported cash box. */
  reportedCash: number
  /** Tipped out box (0 when tip-outs are off: the boxes then hold only what was kept). */
  tipOut: number
  /** What the person keeps: their own line (cash as given, if they changed it). */
  kept: number
}

export type TipSheetProblem =
  | "noSales"
  | "noTips"
  | "lineMissing"
  | "lineTooBig"

/**
 * Turns a sheet and the person's line into the shift's boxes.
 * - `useTipOuts`: the workspace has the Tipped out box on. Without it, the
 *   card tips box gets only the person's own line, so what they keep is
 *   still right.
 * - `cashKept`: cash tips the person says they kept, when the cash question
 *   was asked; otherwise their line's cash.
 */
export function tipSheetToShift(
  sheet: TipSheet,
  line: TipSheetLine,
  options: { useTipOuts: boolean; cashKept?: number | null; now: Date }
): { ok: true; shift: TipSheetShift } | { ok: false; problem: TipSheetProblem } {
  const chargeTotal = money(sheet.chargeTips)
  const cashTotal = money(sheet.cashTips)
  const myCharge = money(line.chargeTips)
  const myCash = money(line.cashTips)
  if (chargeTotal <= 0 && myCharge <= 0 && cashTotal <= 0 && myCash <= 0) return { ok: false, problem: "noTips" }
  // A line bigger than the night's total means a misread: never save a guess.
  if (chargeTotal > 0 && myCharge > chargeTotal + 0.005) return { ok: false, problem: "lineTooBig" }
  if (cashTotal > 0 && myCash > cashTotal + 0.005) return { ok: false, problem: "lineTooBig" }

  const keptCash = options.cashKept == null ? myCash : money(options.cashKept)
  const date = tipSheetDate(sheet, options.now)
  const sales = sheet.sales != null && sheet.sales > 0 ? round2(sheet.sales) : null

  if (!options.useTipOuts) {
    return {
      ok: true,
      shift: { date, sales, tips: round2(myCharge), reportedCash: round2(keptCash), tipOut: 0, kept: round2(myCharge + keptCash) },
    }
  }
  // Totals missing from the sheet: the person's own line is all that's known.
  const charge = Math.max(chargeTotal, myCharge)
  const cash = Math.max(cashTotal, myCash)
  const tipOut = round2(charge - myCharge + (cash - myCash))
  const reportedCash = round2(cash - myCash + keptCash)
  return {
    ok: true,
    shift: {
      date,
      sales,
      tips: round2(charge),
      reportedCash,
      tipOut,
      kept: round2(charge + reportedCash - tipOut),
    },
  }
}

/** Do the lines add up to the night's charge tips? A screenshot cut off
 * partway down the list won't; that's fine as long as the person's line is
 * on it, so this is only a hint, never a reason to refuse. */
export function linesAddUp(sheet: TipSheet): boolean {
  if (sheet.chargeTips == null) return true
  const sum = sheet.lines.reduce((total, l) => total + money(l.chargeTips), 0)
  return Math.abs(sum - money(sheet.chargeTips)) < 0.02
}

// ---- The Safari Shortcut's link ------------------------------------------
// stackin://tip-sheet?d=<base64url JSON of a TipSheet>. The link opens the
// 521 app straight from the phone; it never goes over the internet.

export const TIP_SHEET_LINK_PREFIX = "stackin://tip-sheet"

function fromBase64Url(text: string): string {
  const b64 = text.replace(/-/g, "+").replace(/_/g, "/")
  const padded = b64 + "=".repeat((4 - (b64.length % 4)) % 4)
  if (typeof atob === "function") {
    const bin = atob(padded)
    const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0))
    return new TextDecoder().decode(bytes)
  }
  return Buffer.from(padded, "base64").toString("utf8")
}

/** The sheet in a Shortcut link, or null when the link isn't one or doesn't read. */
export function parseTipSheetLink(url: string): TipSheet | null {
  if (!url.startsWith(TIP_SHEET_LINK_PREFIX)) return null
  const query = url.slice(url.indexOf("?") + 1)
  if (!query || query === url) return null
  const d = new URLSearchParams(query).get("d")
  if (!d) return null
  try {
    const parsed = TipSheetSchema.safeParse(JSON.parse(fromBase64Url(d)))
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}
