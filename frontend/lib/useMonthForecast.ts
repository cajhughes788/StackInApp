// The month forecast for Home (shared/monthForecast.ts), from the last 90
// days of shifts plus this month.
//
// Home's entries store only holds the period on screen (a month, or a W-2 pay
// period), so the rest of the history is fetched once per workspace per day
// and kept here. The entries store wins for the dates it covers, so a shift
// just added, edited or deleted on Home shows up in the forecast at once.

"use client"

import { useEffect, useMemo, useState } from "react"
import { DateTime } from "luxon"
import { getEntriesForPeriod } from "@/lib/api/entriesApi"
import { useEntriesData, useEntriesStore } from "@/lib/stores/useEntriesStore"
import { EntrySchema, type EntryType } from "@shared/schemas/entry"
import { forecastMonth, FORECAST_LOOKBACK_DAYS, type MonthForecast } from "@shared/monthForecast"

const DEFAULT_ZONE = "America/Los_Angeles"

// "workspaceId|start_end" → the fetched entries (or the fetch in flight).
const historyCache = new Map<string, Promise<EntryType[]>>()

function loadHistory(workspaceId: string, start: string, end: string): Promise<EntryType[]> {
  const key = `${workspaceId}|${start}_${end}`
  let pending = historyCache.get(key)
  if (!pending) {
    pending = getEntriesForPeriod(workspaceId, `${start}_${end}`)
      .then((raw) =>
        (raw ?? []).flatMap((entry: unknown) => {
          const parsed = EntrySchema.safeParse(entry)
          return parsed.success ? [parsed.data] : []
        })
      )
      .catch((err) => {
        // Try again next time instead of keeping the failure.
        historyCache.delete(key)
        throw err
      })
    historyCache.set(key, pending)
  }
  return pending
}

export type MonthForecastState = {
  forecast: MonthForecast | null
  /** True until the history has loaded (or failed). */
  loading: boolean
}

/** `enabled` false (a past period on screen) skips the fetch. */
export function useMonthForecast(
  workspaceId: string | null,
  options: { includePersonalCash: boolean; timeZone?: string | null; enabled?: boolean }
): MonthForecastState {
  const enabled = options.enabled ?? true
  const zone = options.timeZone || DEFAULT_ZONE
  const today = DateTime.now().setZone(zone).startOf("day")
  const monthStart = today.startOf("month")
  const lookbackStart = today.minus({ days: FORECAST_LOOKBACK_DAYS - 1 })
  const start = (lookbackStart < monthStart ? lookbackStart : monthStart).toISODate()!
  const end = today.endOf("month").toISODate()!

  const liveEntries = useEntriesData(workspaceId)
  const livePeriodId = useEntriesStore((s) => (workspaceId ? s.byWorkspaceId[workspaceId]?.periodId ?? null : null))

  const [history, setHistory] = useState<{ key: string; entries: EntryType[] } | null>(null)
  const [failedKey, setFailedKey] = useState<string | null>(null)
  const key = workspaceId ? `${workspaceId}|${start}_${end}` : null

  useEffect(() => {
    if (!enabled || !workspaceId || !key) return
    let cancelled = false
    loadHistory(workspaceId, start, end)
      .then((entries) => {
        if (!cancelled) setHistory({ key, entries })
      })
      .catch(() => {
        if (!cancelled) setFailedKey(key)
      })
    return () => {
      cancelled = true
    }
  }, [enabled, workspaceId, key, start, end])

  const forecast = useMemo(() => {
    if (!enabled || !key || history?.key !== key) return null
    // The store's period, if it's a "start_end" range: those dates come from the store.
    const [liveStart, liveEnd] = livePeriodId && livePeriodId.includes("_") ? livePeriodId.split("_") : [null, null]
    const covered = (date: string | undefined) => Boolean(liveStart && liveEnd && date && date >= liveStart && date <= liveEnd)
    const merged = liveStart
      ? [...history.entries.filter((entry) => !covered(entry.date)), ...liveEntries.filter((entry) => covered(entry.date))]
      : history.entries
    return forecastMonth(merged, { includePersonalCash: options.includePersonalCash, timeZone: zone })
  }, [enabled, key, history, livePeriodId, liveEntries, options.includePersonalCash, zone])

  return { forecast, loading: enabled && forecast === null && failedKey !== key }
}
