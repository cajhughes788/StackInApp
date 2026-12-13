"use client"

import { useMemo, useState } from "react"

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { useSettingsData } from "@/lib/stores/useSettingsStore"
import { useWorkspaceStore } from "@/lib/stores/useWorkspaceStore"
import { usePeriodSelectionStore, useSelectedPeriod } from "@/lib/stores/usePeriodSelectionStore"
import { listPeriodsBack } from "@shared/payPeriods"

function CurrentBadge() {
  return (
    <span className="ml-2 inline-flex items-center rounded-full bg-primary px-2 py-0.5 text-[11px] font-semibold leading-none text-primary-foreground">
      Current
    </span>
  )
}

// Shared by the Independent income/expense gauges (calendar months) and the
// W2 income gauge (pay periods) so the "which period am I looking at"
// dropdown only exists in one place.
export default function PeriodSelector() {
  const workspaceState = useWorkspaceStore((s) => s.state)
  const activeWorkspace =
    workspaceState.status === "ready" ? workspaceState.activeWorkspace : null
  const activeWorkspaceId =
    workspaceState.status === "ready" ? workspaceState.activeWorkspaceId : null
  const settings = useSettingsData(activeWorkspaceId)
  const selectedPeriod = useSelectedPeriod(activeWorkspaceId)
  const setSelectedPeriod = usePeriodSelectionStore((s) => s.setSelectedPeriod)
  // Room the list leaves at the top of the screen, so a list that opens
  // upward stops below the app's top bar instead of sliding under it.
  const [topClearance, setTopClearance] = useState(8)

  const periods = useMemo(() => {
    if (!settings || !activeWorkspace) return []
    return listPeriodsBack(settings, activeWorkspace.type, activeWorkspace.createdAt ?? null)
  }, [settings, activeWorkspace])

  if (!activeWorkspaceId || !activeWorkspace || !settings || periods.length === 0) {
    return null
  }

  const currentPeriod = periods[0]
  const activePeriodId = selectedPeriod?.periodId ?? currentPeriod.periodId

  return (
    <div className="mb-4">
      <Select
        onOpenChange={(open) => {
          if (!open) return
          const header = document.querySelector(".stackin-safe-header")
          const headerBottom = header ? header.getBoundingClientRect().bottom : 0
          // The bar hides while scrolling; then the status bar is the edge.
          const probe = document.createElement("div")
          probe.style.cssText = "position:fixed;visibility:hidden;padding-top:var(--safe-area-inset-top)"
          document.body.appendChild(probe)
          const safeTop = parseFloat(getComputedStyle(probe).paddingTop) || 0
          probe.remove()
          setTopClearance(Math.max(headerBottom, safeTop, 0) + 8)
        }}
        value={activePeriodId}
        onValueChange={(value) => {
          const period = periods.find((candidate) => candidate.periodId === value)
          if (!period) return
          const isCurrent = period.periodId === currentPeriod.periodId
          setSelectedPeriod(activeWorkspaceId, isCurrent ? null : period)
        }}
      >
        <SelectTrigger className="w-fit gap-1.5 border-none bg-transparent px-0 text-lg font-semibold text-foreground shadow-none hover:bg-transparent focus:ring-0 [&_svg:not([class*='text-'])]:text-foreground">
          <SelectValue />
        </SelectTrigger>
        <SelectContent collisionPadding={{ top: topClearance, bottom: 8 }}>
          {periods.map((period) => (
            <SelectItem key={period.periodId} value={period.periodId}>
              <span className="inline-flex items-center">
                {period.label}
                {period.periodId === currentPeriod.periodId ? <CurrentBadge /> : null}
              </span>
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}
