// /shared/tipOuts.ts
// ------------------------------------------------------------
// Tips a W-2 worker keeps after tip-outs.
//
//   kept = card tips + reported cash tips − tipped out + tips from others
//
// Most servers get nothing from others, so it is tips minus tip-out. Never
// below $0: a tip-out paid from unreported cash can be larger than the
// reported tips, and a shift's pay can't go negative because of it.
// Unreported cash is personal-only and stays outside this figure.
//
// Every screen, the shift totals (computeEntry) and the tax estimate count
// tips through these helpers so they agree. No imports: computeEntry and
// entryPay both use this file.
// ------------------------------------------------------------

type AnyEntry = Record<string, any> | null | undefined

function num(value: unknown): number {
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? n : 0
}

// Cents, rounding half up even when binary floats land just under the half
// (1234.5 × 3% = 37.035 is stored as 37.03499…).
function round2(n: number): number {
  return Math.round(Number((n * 100).toFixed(6))) / 100
}

/** Kept tips from a W-2 entry's `w2` block. */
export function keptTipsFrom(w2: Record<string, any> | null | undefined): number {
  const kept = num(w2?.tips) + num(w2?.reportedCash) - num(w2?.tipOut) + num(w2?.tipIn)
  return round2(Math.max(kept, 0))
}

/** Kept tips for an entry; 0 for anything that isn't a W-2 entry. Accepts
 * the flattened row shape older pay stub snapshots use. */
export function getKeptTips(entry: AnyEntry): number {
  if (entry?.workspace === "independent") return 0
  return keptTipsFrom(entry?.w2 ?? entry)
}

export type TipOutRuleType = { basis: "tips" | "sales" | "kept"; percent: number }

/** "Tipped out" from the total charge tips and the charge tips the person
 * kept: total − kept. null until both are typed; "tooMuch" when kept is
 * more than the total. Used when the tip-out rule's basis is "kept". */
export function tipOutFromKept(total: unknown, kept: unknown): number | null | "tooMuch" {
  const hasTotal = String(total ?? "").trim() !== "" && Number.isFinite(Number(total))
  const hasKept = String(kept ?? "").trim() !== "" && Number.isFinite(Number(kept))
  if (!hasTotal || !hasKept) return null
  const t = Math.max(Number(total), 0)
  const k = Math.max(Number(kept), 0)
  if (round2(k) > round2(t)) return "tooMuch"
  return round2(t - k)
}

/** The "Tipped out" amount a shift's rule suggests, or null when the rule
 * can't apply (no rule, 0%, or a sales rule on a shift without sales). */
export function suggestTipOut(
  rule: TipOutRuleType | null | undefined,
  amounts: { tips?: unknown; reportedCash?: unknown; sales?: unknown }
): number | null {
  const percent = num(rule?.percent)
  if (!rule || rule.basis === "kept" || percent <= 0) return null
  const base =
    rule.basis === "sales" ? num(amounts.sales) : num(amounts.tips) + num(amounts.reportedCash)
  if (base <= 0) return null
  return round2((base * Math.min(percent, 100)) / 100)
}
