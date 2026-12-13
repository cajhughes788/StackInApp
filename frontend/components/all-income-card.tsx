"use client"

import { useEffect, useId, useMemo, useState } from "react"
import { ChevronDown, ChevronLeft, ChevronRight, X } from "lucide-react"

import Expand from "@/components/expand"
import { Skeleton } from "@/components/ui/skeleton"
import { WorkspaceAvatar } from "@/components/workspace-switcher"
import { useAllIncomeSummary } from "@/hooks/useAllIncomeSummary"
import { useSwitchWorkspace } from "@/hooks/useSwitchWorkspace"
import { formatCurrency } from "@/lib/helpers"
import { useEntriesData } from "@/lib/stores/useEntriesStore"
import { useExpensesData } from "@/lib/stores/useExpensesStore"
import { useWorkspaceStore } from "@/lib/stores/useWorkspaceStore"
import { useSelectedPeriod } from "@/lib/stores/usePeriodSelectionStore"
import { useSettingsData, useSettingsStore } from "@/lib/stores/useSettingsStore"
import { selectExpenseMonth } from "@/lib/stores/useExpenseFocusStore"
import { nextMonthKey, previousMonthKey, workspacesWithActivity } from "@shared/allIncome"
import { getCalendarMonthBucketAt, getCalendarMonthBucketFromDate } from "@shared/payPeriods"

// Home's "All income": this month's income across every workspace, for
// people with more than one job or business. Shown only with 2+ active
// workspaces. Each row switches to that workspace. The figures come from
// getAllIncomeSummary (see shared/allIncome.ts for how each is counted).
//
// On a self-employed workspace the month is linked both ways with the
// workspace's own month picker: moving either moves the other, and a row
// opens that workspace on the same month. W-2 workspaces use pay periods,
// so on one of those this card keeps its own month. Only workspaces with
// money recorded that month are listed.
//
// The card starts folded into a small "All income" pill. Tapping it shows the
// month total; tapping "N workspaces" lists them. Both start closed on every
// visit, and the open card has its own close button.

function currentMonthKey(): string {
  const now = new Date()
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`
}

function monthKeyFromTimestamp(ms: number): string {
  const date = new Date(ms)
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`
}

function monthName(month: string, withYear: boolean): string {
  const [year, monthNumber] = month.split("-").map(Number)
  return new Intl.DateTimeFormat(undefined, {
    month: "long",
    ...(withYear ? { year: "numeric" } : {}),
  }).format(new Date(year, monthNumber - 1, 1))
}

export default function AllIncomeCard({ className = "" }: { className?: string }) {
  const workspaceState = useWorkspaceStore((s) => s.state)
  const ownerUid = useWorkspaceStore((s) => s.ownerUid)
  const switchWorkspace = useSwitchWorkspace()
  const panelId = useId()

  const activeWorkspaces = useMemo(
    () => (workspaceState.status === "ready" ? workspaceState.workspaces.filter((w) => w.status !== "archived") : []),
    [workspaceState]
  )
  const activeWorkspaceId = workspaceState.status === "ready" ? workspaceState.activeWorkspaceId : null
  const enabled = activeWorkspaces.length >= 2

  const thisMonth = currentMonthKey()
  const activeWorkspace = activeWorkspaces.find((w) => w.id === activeWorkspaceId) ?? null
  const activeSettings = useSettingsData(activeWorkspaceId)
  const selectedPeriod = useSelectedPeriod(activeWorkspaceId)
  // The month the page below shows, when it's a self-employed workspace
  // (null = not linked: W-2, or settings not loaded yet).
  const linkedMonth = useMemo(() => {
    if (activeWorkspace?.type !== "independent" || !activeSettings) return null
    return selectedPeriod
      ? getCalendarMonthBucketFromDate(selectedPeriod.start, activeSettings)
      : getCalendarMonthBucketAt(activeSettings)
  }, [activeWorkspace?.type, activeSettings, selectedPeriod])

  const [month, setMonth] = useState(() => linkedMonth ?? thisMonth)
  // The page's month changed (its own picker, or a workspace switch): follow it.
  useEffect(() => {
    if (linkedMonth) setMonth(linkedMonth)
  }, [linkedMonth, activeWorkspaceId])
  // shown: the card instead of the pill. open: the workspace list.
  const [shown, setShown] = useState(false)
  const [open, setOpen] = useState(false)

  // This card's arrows: move the page below too (if that workspace has the
  // month — before it existed, the page stays on its first month).
  function goToMonth(target: string) {
    setMonth(target)
    if (activeWorkspace?.type === "independent" && activeSettings && activeWorkspaceId) {
      selectExpenseMonth(activeWorkspaceId, "independent", activeWorkspace.createdAt ?? null, activeSettings, target)
    }
  }

  // A row: open that workspace on this card's month (self-employed only).
  function openWorkspace(workspaceId: string) {
    const target = activeWorkspaces.find((w) => w.id === workspaceId)
    const targetSettings = useSettingsStore.getState().byWorkspaceId[workspaceId]?.data ?? null
    if (target?.type === "independent" && targetSettings) {
      selectExpenseMonth(workspaceId, "independent", target.createdAt ?? null, targetSettings, month)
    }
    void switchWorkspace(workspaceId)
  }

  const earliestMonth = useMemo(() => {
    const created = activeWorkspaces.map((w) => w.createdAt).filter((ms) => Number.isFinite(ms) && ms > 0)
    return created.length > 0 ? monthKeyFromTimestamp(Math.min(...created)) : thisMonth
  }, [activeWorkspaces, thisMonth])

  // Refetch when the active workspace's records change, so a new entry or
  // expense shows up here right after it's saved.
  const entries = useEntriesData(activeWorkspaceId)
  const expenses = useExpensesData(activeWorkspaceId)
  const refreshKey = useMemo(() => {
    const entryTotal = entries.reduce((sum, e) => sum + Number(e.totals?.dayTotal ?? 0), 0)
    const expenseTotal = expenses.reduce((sum, e) => sum + Number(e.amount ?? 0), 0)
    return `${activeWorkspaceId}:${entries.length}:${entryTotal.toFixed(2)}:${expenses.length}:${expenseTotal.toFixed(2)}`
  }, [activeWorkspaceId, entries, expenses])

  const { summary, failed } = useAllIncomeSummary(ownerUid, month, enabled, refreshKey)

  if (!enabled || failed) return null
  if (!shown) {
    return (
      <div className={className}>
        <button
          type="button"
          onClick={() => setShown(true)}
          aria-expanded={false}
          className="inline-flex items-center gap-1.5 rounded-full border border-card-border bg-card px-4 py-2 text-sm font-medium text-foreground"
        >
          All income
          <ChevronDown className="size-4 text-muted-foreground" aria-hidden="true" />
        </button>
      </div>
    )
  }
  if (!summary || summary.month !== month) {
    return (
      <div className={`space-y-3 rounded-[22px] border border-card-border bg-card p-5 ${className}`} role="status" aria-live="polite">
        <span className="sr-only">Loading all income…</span>
        <Skeleton className="h-4 w-24 bg-muted" />
        <Skeleton className="h-9 w-40 bg-muted" />
        <Skeleton className="h-4 w-48 bg-muted" />
      </div>
    )
  }

  const sameYear = month.slice(0, 4) === thisMonth.slice(0, 4)
  const previousName = monthName(summary.previousMonth, summary.previousMonth.slice(0, 4) !== month.slice(0, 4))
  const canGoBack = month > earliestMonth
  const canGoForward = month < thisMonth

  let changeLine: string | null = null
  if (summary.total !== 0 || summary.previousTotal !== 0) {
    if (summary.change > 0) changeLine = `+${formatCurrency(summary.change)} vs. ${previousName}`
    else if (summary.change < 0) changeLine = `−${formatCurrency(Math.abs(summary.change))} vs. ${previousName}`
    else changeLine = `Same as ${previousName}`
  }

  const rows = workspacesWithActivity(summary.workspaces)
  const countLabel =
    rows.length === 0 ? "No activity" : `${rows.length} workspace${rows.length === 1 ? "" : "s"}`

  function toggleOpen() {
    setOpen((current) => !current)
  }

  function hideCard() {
    setOpen(false)
    setShown(false)
  }

  return (
    <section className={`rounded-[22px] bg-card border border-card-border p-5 ${className}`} aria-labelledby={`${panelId}-title`}>
      <div className="mb-2 flex items-center justify-between gap-3">
        <h2 id={`${panelId}-title`} className="text-sm font-medium text-muted-foreground">
          All income
        </h2>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => goToMonth(previousMonthKey(month))}
            disabled={!canGoBack}
            aria-label="Previous month"
            className="rounded-full p-1 text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-30 disabled:hover:bg-transparent"
          >
            <ChevronLeft className="size-4" aria-hidden="true" />
          </button>
          <span className="min-w-[6.5rem] text-center text-sm font-medium tabular-nums text-foreground">
            {monthName(month, !sameYear)}
          </span>
          <button
            type="button"
            onClick={() => goToMonth(nextMonthKey(month))}
            disabled={!canGoForward}
            aria-label="Next month"
            className="rounded-full p-1 text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-30 disabled:hover:bg-transparent"
          >
            <ChevronRight className="size-4" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={hideCard}
            aria-label="Close all income"
            className="ml-1 rounded-full bg-muted p-1.5 text-muted-foreground hover:text-foreground"
          >
            <X className="size-4" aria-hidden="true" />
          </button>
        </div>
      </div>

      <button
        type="button"
        onClick={toggleOpen}
        aria-expanded={open}
        aria-controls={panelId}
        className="flex w-full items-end justify-between gap-3 text-left"
      >
        <span>
          <span className="block text-3xl font-semibold tracking-tight tabular-nums text-foreground">
            {formatCurrency(summary.total)}
          </span>
          {changeLine ? (
            <span
              className={`mt-1 block text-sm tabular-nums ${summary.change > 0 ? "text-primary" : "text-muted-foreground"}`}
            >
              {changeLine}
            </span>
          ) : null}
        </span>
        <span className="flex shrink-0 items-center gap-1 pb-1 text-sm font-medium text-primary">
          {countLabel}
          <ChevronDown className={`size-4 transition-transform ${open ? "rotate-180" : ""}`} aria-hidden="true" />
        </span>
      </button>

      <Expand open={open} id={panelId} className="mt-4">
        {rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No income or expenses recorded in {monthName(month, !sameYear)}.
          </p>
        ) : null}
        <ul className="divide-y divide-border/70">
          {rows.map((row) => {
            const isActive = row.workspaceId === activeWorkspaceId
            return (
              <li key={row.workspaceId}>
                <button
                  type="button"
                  onClick={() => openWorkspace(row.workspaceId)}
                  disabled={isActive}
                  className="flex w-full items-center gap-3 py-2.5 text-left disabled:cursor-default"
                >
                  <WorkspaceAvatar name={row.name} type={row.type} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium text-foreground">{row.name}</span>
                    <span className="block text-xs text-muted-foreground">
                      {row.type === "w2" ? "W-2 · gross pay" : "Self-employed"}
                      {isActive ? " · Viewing" : ""}
                    </span>
                  </span>
                  <span className="shrink-0 text-right">
                    <span className="block text-sm font-medium tabular-nums text-foreground">
                      {formatCurrency(row.income)}
                    </span>
                    {row.net !== null ? (
                      <span className="block text-xs tabular-nums text-muted-foreground">
                        {formatCurrency(row.net)} after expenses
                      </span>
                    ) : null}
                  </span>
                </button>
              </li>
            )
          })}
        </ul>
      </Expand>
    </section>
  )
}
