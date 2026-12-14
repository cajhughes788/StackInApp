"use client"

import { useEffect, useMemo, useRef, useState } from "react"
import Link from "next/link"
import { Check, Info, Loader2, Upload, X } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  getVisibleExpenseCategoryOptions,
  isExpenseCategorySelectable,
} from "@/lib/expenseCategories"
import { formatCurrency } from "@/lib/helpers"
import { useWorkspaceStore } from "@/lib/stores/useWorkspaceStore"
import { useImportsStore } from "@/lib/stores/useImportsStore"
import { useEntriesStore } from "@/lib/stores/useEntriesStore"
import { useExpensesStore } from "@/lib/stores/useExpensesStore"
import { useExpenseMemoryStore } from "@/lib/stores/useExpenseMemoryStore"
import { useSettingsStore } from "@/lib/stores/useSettingsStore"
import { isProcessingFeeTrackingOn, supportsProcessingFee } from "@shared/processingFees"
import {
  parseImportCsvBySource,
  SUPPORTED_IMPORT_SOURCES,
  type SupportedImportSource,
} from "@/lib/imports/csvImportParsers"
import type { CsvImportSource } from "@shared/importVisibility"
import { API_ENDPOINTS } from "@/lib/api/core/endpoints"
import { wakeServer } from "@/lib/api/core/wake"
import {
  categoryLabels,
  draftSum,
  emptyBreakdownDraft,
  parseMoney,
  paymentCategoryConfig,
  rebalanceBreakdownDraft,
  type BreakdownDraft,
} from "@/lib/incomeBreakdown"
import * as entriesService from "@/lib/domain/entriesService"
import * as expensesService from "@/lib/domain/expenseService"
import { getCalendarMonthBucketFromDate } from "@shared/payPeriods"
import { isVehicleTransportationCategory } from "@shared/vehicleExpenses"
import {
  findDuplicateExpense,
  findDuplicateIncomeEntry,
  getSuggestedExpenseCategoryForImport,
} from "@/lib/imports/reviewUtils"
import { debugError, debugLog, debugRender } from "@/lib/debugLoop"
import type { ImportBatch, ImportItem } from "@shared/schemas/import"
import { normalizeAppPayerKey } from "@shared/plaidClassification"
import { updateAppPayerMemory } from "@/lib/api/plaidApi"
import type { PayerSuggestion } from "@/lib/api/importsApi"
import type { EntryType, IncomeCategory, PaymentMethod } from "@shared/schemas/entry"

type ComparableExpense = {
  date?: string
  amount?: number
  vendor?: string
  description?: string
}

const EMPTY_ENTRIES: EntryType[] = []
const EMPTY_EXPENSES: ComparableExpense[] = []
const EMPTY_BATCHES: ImportBatch[] = []
const EMPTY_ITEMS: ImportItem[] = []
const IMPORT_SOURCE_NAMES: Record<CsvImportSource, string> = {
  venmo_csv: "Venmo",
  square_csv: "Square",
  stripe_csv: "Stripe",
}

// Each step of an import runs on its own server, which sleeps after ~15 idle
// minutes, and the first tap after that waited ~15 s (Dec 2026). Wake every
// server the import uses as soon as the panel opens or Upload is tapped, so
// they're up by the time a file is read and its rows are sorted.
const IMPORT_SERVERS = [
  API_ENDPOINTS.imports.batch.get,
  API_ENDPOINTS.imports.batch.post,
  API_ENDPOINTS.imports.items.get,
  API_ENDPOINTS.imports.items.patch,
  API_ENDPOINTS.entries.post,
  API_ENDPOINTS.expenses.post,
]

function wakeImportServers(): void {
  IMPORT_SERVERS.forEach((url) => wakeServer(url))
}

// The "i" next to the panel's description: where each file comes from.
const IMPORT_HOW_TO: Record<CsvImportSource, { steps: string[]; note?: string }> = {
  venmo_csv: {
    steps: [
      "Sign in at venmo.com (on a computer or your phone's browser).",
      "Open Statements in the menu.",
      "Pick a month, then tap Download CSV.",
      "Come back here and upload that file.",
    ],
    note: "Venmo gives one month per file, so upload each month you need. Payments you've already imported are skipped.",
  },
  square_csv: {
    steps: [
      "Sign in to your Square Dashboard.",
      "Open Transactions and pick the dates you want.",
      "Choose Export, then Transactions CSV.",
      "Come back here and upload that file.",
    ],
  },
  stripe_csv: {
    steps: [
      "Sign in to your Stripe Dashboard.",
      "Open Payments and filter to the dates you want.",
      "Choose Export and download the CSV.",
      "Come back here and upload that file.",
    ],
  },
}

// "Bring in a Venmo, Square or Stripe CSV"
function describeImportSources(sources: CsvImportSource[]): string {
  const names = sources.map((source) => IMPORT_SOURCE_NAMES[source])
  const list =
    names.length <= 1
      ? names.join("")
      : `${names.slice(0, -1).join(", ")} or ${names[names.length - 1]}`
  const article = /^[aeiou]/i.test(list) ? "an" : "a"
  return `Bring in ${article} ${list} CSV`
}

function statusVariant(
  status: ImportItem["status"]
): "default" | "secondary" | "outline" | "destructive" {
  if (status === "committed") return "default"
  if (status === "rejected") return "destructive"
  if (status === "accepted") return "secondary"
  return "outline"
}

function formatOccurredAt(value: string | null | undefined): string {
  if (!value) return "Unknown date"
  const parsed = new Date(`${value}T12:00:00`)
  if (Number.isNaN(parsed.getTime())) return value
  return parsed.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  })
}

function formatSourceLabel(source: SupportedImportSource): string {
  return SUPPORTED_IMPORT_SOURCES.find((option) => option.source === source)?.label ?? source
}

function getIncomeBreakdownConfig(item: ImportItem): {
  paymentMethod: PaymentMethod
  categories: IncomeCategory[]
  defaultCategory: IncomeCategory
  label: string
} {
  if (item.source === "stripe_csv" || item.source === "square_csv") {
    return paymentCategoryConfig.posSales
  }

  if (item.source === "venmo_csv") {
    return paymentCategoryConfig.venmo
  }

  return {
    paymentMethod: "other",
    categories: ["services", "tips", "products", "other"],
    defaultCategory: "services",
    label: "Imported income",
  }
}

function createInitialIncomeBreakdown(item: ImportItem): BreakdownDraft {
  const amount = Math.max(0, Number(item.amount ?? 0))
  const config = getIncomeBreakdownConfig(item)

  if (amount <= 0) {
    return emptyBreakdownDraft()
  }

  // An "always business" payer starts on their usual category.
  const remembered = item.payerMemory?.applied === "always_business"
    ? item.payerMemory.incomeCategory
    : null
  const category =
    remembered && config.categories.includes(remembered) ? remembered : config.defaultCategory

  return {
    ...emptyBreakdownDraft(),
    selected: [category],
    [category]: amount.toFixed(2),
  }
}

// What payer memory tells us about this payment, as a short chip — or null.
function payerHintLabel(item: ImportItem): string | null {
  const memory = item.payerMemory
  if (!memory || item.kind === "expense") return null
  const category = memory.incomeCategory ? ` · ${categoryLabels[memory.incomeCategory]}` : ""
  if (memory.applied === "always_business") return `Usually business${category}`
  if (memory.lastOutcome === "business") return `Last time: business${category}`
  if (memory.lastOutcome === "personal") return "Last time: personal"
  return null
}

function isSortedAsPersonal(item: ImportItem): boolean {
  return item.status === "rejected" && item.payerMemory?.applied === "always_personal"
}

type ImportSalesPanelProps = {
  // Sources this person can import, in display order (availableImportSources).
  sources: CsvImportSource[]
  // Bumped by the "Import a CSV" link: open the panel and scroll to it.
  openRequest?: number
}

export default function ImportSalesPanel({ sources, openRequest }: ImportSalesPanelProps) {
  const workspaceState = useWorkspaceStore((state) => state.state)
  const activeWorkspace =
    workspaceState.status === "ready" ? workspaceState.activeWorkspace : null
  const activeWorkspaceId =
    workspaceState.status === "ready" ? workspaceState.activeWorkspaceId : null
  const settingsEntry = useSettingsStore((state) =>
    activeWorkspaceId ? state.byWorkspaceId[activeWorkspaceId] : undefined
  )
  const expenseCategoryOptions = useMemo(
    () =>
      getVisibleExpenseCategoryOptions(
        settingsEntry?.data?.independent?.customExpenseCategories ?? [],
        {
          workspaceType: activeWorkspace?.type ?? null,
          independentSettings: settingsEntry?.data?.independent ?? null,
        }
      ),
    [activeWorkspace?.type, settingsEntry?.data?.independent]
  )

  const importsEntry = useImportsStore((state) =>
    activeWorkspaceId ? state.byWorkspaceId[activeWorkspaceId] : undefined
  )
  const entries = useEntriesStore((state) =>
    activeWorkspaceId
      ? state.byWorkspaceId[activeWorkspaceId]?.entries ?? EMPTY_ENTRIES
      : EMPTY_ENTRIES
  )
  const expenses = useExpensesStore((state) =>
    activeWorkspaceId
      ? state.byWorkspaceId[activeWorkspaceId]?.expenses ?? EMPTY_EXPENSES
      : EMPTY_EXPENSES
  )
  const createBatch = useImportsStore((state) => state.createBatch)
  const refreshBatches = useImportsStore((state) => state.refreshBatches)
  const refreshItems = useImportsStore((state) => state.refreshItems)
  const updateItem = useImportsStore((state) => state.updateItem)
  const hydrateExpenseMemoryStore = useExpenseMemoryStore(
    (state) => state.hydrateFromStorageOnce
  )
  const updateExpenseMemory = useExpenseMemoryStore(
    (state) => state.updateFromExpense
  )
  const getAccountForVendor = useExpenseMemoryStore(
    (state) => state.getAccountForVendor
  )

  const [selectedBatchId, setSelectedBatchId] = useState<string | null>(null)
  const [selectedSource, setSelectedSource] =
    useState<SupportedImportSource>(sources[0] ?? "venmo_csv")
  const [uploading, setUploading] = useState(false)
  const [workingItemId, setWorkingItemId] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [bulkExpenseCategory, setBulkExpenseCategory] = useState<string>("")
  const [expenseCategoriesByItemId, setExpenseCategoriesByItemId] = useState<
    Record<string, string>
  >({})
  const [incomeBreakdownsByItemId, setIncomeBreakdownsByItemId] = useState<
    Record<string, BreakdownDraft>
  >({})
  const [editingIncomeItemId, setEditingIncomeItemId] = useState<string | null>(
    null
  )
  const [expanded, setExpanded] = useState(false)
  // "Always treat <name> as personal?" — offered once per payer, after their
  // second one-by-one personal decision (shared/payerMemory.ts).
  const [payerPrompt, setPayerPrompt] = useState<PayerSuggestion | null>(null)
  const [showSortedPersonal, setShowSortedPersonal] = useState(false)
  const panelRef = useRef<HTMLDivElement | null>(null)
  const visibleImportSources = useMemo(
    () =>
      sources
        .map((source) => SUPPORTED_IMPORT_SOURCES.find((option) => option.source === source))
        .filter((option): option is (typeof SUPPORTED_IMPORT_SOURCES)[number] => option != null),
    [sources]
  )
  // Keep the picker on a source this person can still use.
  useEffect(() => {
    if (sources.length > 0 && !sources.includes(selectedSource as CsvImportSource)) {
      setSelectedSource(sources[0])
    }
  }, [sources, selectedSource])
  // Open first, then scroll once the expanded panel has laid out — scrolling
  // while it grows lets the browser's scroll anchoring stop short.
  const pendingScrollRef = useRef(false)
  useEffect(() => {
    if (!openRequest) return
    pendingScrollRef.current = true
    setExpanded(true)
  }, [openRequest])
  useEffect(() => {
    if (!expanded || !pendingScrollRef.current) return
    pendingScrollRef.current = false
    const frame = requestAnimationFrame(() => {
      panelRef.current?.scrollIntoView({ behavior: "smooth", block: "start" })
    })
    return () => cancelAnimationFrame(frame)
  }, [expanded, openRequest])
  useEffect(() => {
    if (expanded) wakeImportServers()
  }, [expanded])
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const stateSummaryRef = useRef<string | null>(null)

  const batches = importsEntry?.batches ?? EMPTY_BATCHES
  const reviewableBatches = useMemo(
    () => batches.filter((batch) => batch.pendingCount > 0),
    [batches]
  )
  const reviewableBatchIds = useMemo(
    () => reviewableBatches.map((batch) => batch.id).join("|"),
    [reviewableBatches]
  )

  useEffect(() => {
    debugLog("venmo-import-panel", "refresh_batches_effect", {
      summary: `workspace=${activeWorkspaceId ?? "none"} type=${activeWorkspace?.type ?? "none"}`,
      workspaceId: activeWorkspaceId,
      workspaceType: activeWorkspace?.type ?? null,
    })
    if (!activeWorkspaceId || activeWorkspace?.type !== "independent") return
    void refreshBatches(activeWorkspaceId)
  }, [activeWorkspaceId, activeWorkspace?.type, refreshBatches])

  useEffect(() => {
    debugLog("venmo-import-panel", "hydrate_expense_memory_effect", {
      summary: "hydrate_expense_memory",
    })
    hydrateExpenseMemoryStore()
  }, [hydrateExpenseMemoryStore])

  useEffect(() => {
    debugLog("venmo-import-panel", "selected_batch_effect", {
      summary: `reviewable=${reviewableBatches.map((batch) => batch.id).join(",") || "none"} current=${selectedBatchId ?? "none"}`,
      reviewableBatchIds,
      currentSelectedBatchId: selectedBatchId,
    })
    if (!reviewableBatches.length) {
      setSelectedBatchId((current) => {
        const next = current === null ? current : null
        debugLog("venmo-import-panel", "selected_batch_effect_apply", {
          summary: `reason=empty_reviewable previous=${current ?? "none"} next=${next ?? "none"}`,
          previousSelectedBatchId: current,
          nextSelectedBatchId: next,
        })
        return next
      })
      return
    }
    setSelectedBatchId((current) => {
      if (current && reviewableBatches.some((batch) => batch.id === current)) {
        debugLog("venmo-import-panel", "selected_batch_effect_apply", {
          summary: `reason=keep_existing previous=${current} next=${current}`,
          previousSelectedBatchId: current,
          nextSelectedBatchId: current,
        })
        return current
      }
      const next = reviewableBatches[0].id
      debugLog("venmo-import-panel", "selected_batch_effect_apply", {
        summary: `reason=select_first previous=${current ?? "none"} next=${next}`,
        previousSelectedBatchId: current,
        nextSelectedBatchId: next,
      })
      return next
    })
  }, [reviewableBatchIds, reviewableBatches, selectedBatchId])

  const hasSelectedBatchItems = selectedBatchId
    ? Boolean(importsEntry?.itemsByBatchId?.[selectedBatchId])
    : false

  useEffect(() => {
    debugLog("venmo-import-panel", "refresh_items_effect", {
      summary: `workspace=${activeWorkspaceId ?? "none"} batch=${selectedBatchId ?? "none"} hasItems=${hasSelectedBatchItems}`,
      workspaceId: activeWorkspaceId,
      selectedBatchId,
      hasSelectedBatchItems,
    })
    if (!activeWorkspaceId || !selectedBatchId || hasSelectedBatchItems) return
    void refreshItems(activeWorkspaceId, selectedBatchId)
  }, [activeWorkspaceId, selectedBatchId, hasSelectedBatchItems, refreshItems])

  const selectedBatch: ImportBatch | null = useMemo(
    () => reviewableBatches.find((batch) => batch.id === selectedBatchId) ?? null,
    [reviewableBatches, selectedBatchId]
  )

  const selectedItems = selectedBatchId
    ? importsEntry?.itemsByBatchId?.[selectedBatchId] ?? EMPTY_ITEMS
    : EMPTY_ITEMS

  const pendingItems = selectedItems.filter(
    (item) => item.status === "pending" || item.status === "needs_review"
  )
  const pendingIncomeItems = pendingItems.filter((item) => item.kind !== "expense")
  const sortedPersonalItems = selectedItems.filter(isSortedAsPersonal)
  const pendingExpenseItems = pendingItems.filter((item) => item.kind === "expense")
  const renderSummary = [
    `workspace=${activeWorkspaceId ?? "none"}`,
    `status=${importsEntry?.status ?? "idle"}`,
    `batches=${batches.length}`,
    `reviewable=${reviewableBatches.length}`,
    `selectedBatch=${selectedBatchId ?? "none"}`,
    `selectedItems=${selectedItems.length}`,
    `pending=${pendingItems.length}`,
    `expanded=${expanded}`,
    `editingIncome=${editingIncomeItemId ?? "none"}`,
  ].join(" | ")

  debugRender("venmo-import-panel", {
    summary: renderSummary,
    workspaceId: activeWorkspaceId,
    workspaceType: activeWorkspace?.type ?? null,
    importsStatus: importsEntry?.status ?? "idle",
    batchesCount: batches.length,
    reviewableBatchCount: reviewableBatches.length,
    selectedBatchId,
    selectedItemsCount: selectedItems.length,
    pendingItemsCount: pendingItems.length,
    expanded,
  })

  useEffect(() => {
    if (stateSummaryRef.current === renderSummary) return
    debugLog("venmo-import-panel", "render_summary_changed", {
      previousSummary: stateSummaryRef.current,
      nextSummary: renderSummary,
    })
    stateSummaryRef.current = renderSummary
  }, [renderSummary])

  useEffect(() => {
    debugLog("venmo-import-panel", "auto_expand_effect", {
      summary: `pending=${pendingItems.length} expanded=${expanded}`,
      pendingItemsCount: pendingItems.length,
      expanded,
    })
    if (pendingItems.length > 0 && !expanded) {
      debugLog("venmo-import-panel", "auto_expand_pending_items", {
        pendingItemsCount: pendingItems.length,
      })
      setExpanded(true)
    }
  }, [pendingItems.length, expanded])

  useEffect(() => {
    debugLog("venmo-import-panel", "editing_income_cleanup_effect", {
      summary: `editingIncome=${editingIncomeItemId ?? "none"} pendingIds=${pendingItems.map((item) => item.id).join(",") || "none"}`,
      editingIncomeItemId,
      pendingItemIds: pendingItems.map((item) => item.id),
    })
    if (
      editingIncomeItemId &&
      !pendingItems.some((item) => item.id === editingIncomeItemId)
    ) {
      debugLog("venmo-import-panel", "editing_income_cleanup_apply", {
        summary: `clearing=${editingIncomeItemId}`,
        editingIncomeItemId,
      })
      setEditingIncomeItemId(null)
    }
  }, [editingIncomeItemId, pendingItems])

  useEffect(() => {
    debugLog("venmo-import-panel", "local_state_changed", {
      summary: `selectedBatch=${selectedBatchId ?? "none"} expanded=${expanded} editingIncome=${editingIncomeItemId ?? "none"} message=${message ? "set" : "empty"} error=${error ? "set" : "empty"} working=${workingItemId ?? "none"}`,
      selectedBatchId,
      expanded,
      editingIncomeItemId,
      hasMessage: Boolean(message),
      hasError: Boolean(error),
      workingItemId,
    })
  }, [
    editingIncomeItemId,
    error,
    expanded,
    message,
    selectedBatchId,
    workingItemId,
  ])

  async function handleUpload(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    if (!file || !activeWorkspaceId) return

    setUploading(true)
    setError(null)
    setMessage(null)

    try {
      const text = await file.text()
      const payload = parseImportCsvBySource(selectedSource, file.name, text, {
        trackFees: isProcessingFeeTrackingOn(settingsEntry?.data?.independent),
      })
      debugLog("venmo-import-panel", "import_payload_preflight", {
        workspaceId: activeWorkspaceId,
        selectedSource,
        batchSource: payload.batch.source,
        itemCount: payload.items.length,
        distinctItemSources: Array.from(
          new Set(payload.items.map((item) => item.source))
        ),
        firstItemSources: payload.items.slice(0, 10).map((item) => item.source),
      })
      const batch = await createBatch(activeWorkspaceId, payload)
      setExpanded(true)
      setSelectedBatchId(batch.id)
      const createdItems =
        useImportsStore.getState().byWorkspaceId[activeWorkspaceId]?.itemsByBatchId?.[batch.id] ?? []
      const sortedCount = createdItems.filter(isSortedAsPersonal).length
      const importedCount = batch.itemCount ?? payload.items.length
      const skippedCount = batch.skippedAlreadyImported ?? 0
      setMessage(
        [
          `Imported ${importedCount} ${importedCount === 1 ? "transaction" : "transactions"} for review.`,
          skippedCount > 0
            ? `Skipped ${skippedCount} you already imported.`
            : null,
          sortedCount > 0
            ? `${sortedCount} from people you always treat as personal ${sortedCount === 1 ? "was" : "were"} sorted as personal.`
            : null,
        ]
          .filter(Boolean)
          .join(" ")
      )
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to import this CSV.")
    } finally {
      setUploading(false)
      event.target.value = ""
    }
  }

  async function markPersonal(item: ImportItem) {
    if (!activeWorkspaceId || !selectedBatchId) return
    setWorkingItemId(item.id)
    setError(null)
    setMessage(null)
    try {
      const suggestion = await updateItem(activeWorkspaceId, selectedBatchId, item.id, {
        status: "rejected",
        userDecision: {
          isBusiness: false,
          finalKind: item.kind === "expense" ? "expense" : "income",
        },
        completion: {
          missingFields: [],
          readyToCommit: false,
        },
        // Remember this payer (one-by-one only; "Mark all personal" doesn't).
        rememberPayer: true,
      })
      if (suggestion) setPayerPrompt(suggestion)
      setMessage("Transaction marked as personal.")
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update import item.")
    } finally {
      setWorkingItemId(null)
    }
  }

  async function markAllPendingPersonal() {
    if (!activeWorkspaceId || !selectedBatchId || pendingItems.length === 0) return
    setWorkingItemId("bulk-personal")
    setError(null)
    setMessage(null)
    try {
      for (const item of pendingItems) {
        await updateItem(activeWorkspaceId, selectedBatchId, item.id, {
          status: "rejected",
          userDecision: {
            isBusiness: false,
            finalKind: item.kind === "expense" ? "expense" : "income",
          },
          completion: {
            missingFields: [],
            readyToCommit: false,
          },
        })
      }
      setMessage(`Marked ${pendingItems.length} pending transactions as personal.`)
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update pending items.")
    } finally {
      setWorkingItemId(null)
    }
  }

  // "Yes" to "Always treat X as personal?": remember it, and sort this
  // statement's other pending payments from them the same way.
  async function acceptAlwaysPersonal(prompt: PayerSuggestion) {
    if (!activeWorkspaceId) return
    setPayerPrompt(null)
    setWorkingItemId("payer-prompt")
    setError(null)
    try {
      await updateAppPayerMemory(activeWorkspaceId, prompt.payerKey, { mode: "always_personal" })
      const samePayer = selectedBatchId
        ? pendingIncomeItems.filter(
            (item) =>
              (item.payerKey ?? normalizeAppPayerKey(item.source, item.counterparty)) === prompt.payerKey
          )
        : []
      for (const item of samePayer) {
        await updateItem(activeWorkspaceId, selectedBatchId as string, item.id, {
          status: "rejected",
          userDecision: { isBusiness: false, finalKind: "income" },
          completion: { missingFields: [], readyToCommit: false },
          notes: "Sorted as personal (you asked us to)",
          payerMemory: { applied: "always_personal", lastOutcome: "personal", incomeCategory: null },
        })
      }
      setMessage(
        samePayer.length > 0
          ? `${prompt.displayName} will be sorted as personal from now on. Sorted ${samePayer.length} more in this statement.`
          : `${prompt.displayName} will be sorted as personal from now on.`
      )
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't save that choice.")
    } finally {
      setWorkingItemId(null)
    }
  }

  // Undo an automatic "sorted as personal": back to review. The payer's
  // "always personal" setting stays until changed in People who pay you.
  async function undoSortedPersonal(item: ImportItem) {
    if (!activeWorkspaceId || !selectedBatchId) return
    setWorkingItemId(item.id)
    setError(null)
    setMessage(null)
    try {
      await updateItem(activeWorkspaceId, selectedBatchId, item.id, {
        status: "pending",
        userDecision: { isBusiness: null, finalKind: null },
        completion: { missingFields: [], readyToCommit: false },
        notes: "",
        payerMemory: { applied: null, lastOutcome: "personal", incomeCategory: null },
      })
      setMessage("Moved back for review.")
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to undo.")
    } finally {
      setWorkingItemId(null)
    }
  }

  function openIncomeEditor(item: ImportItem) {
    setIncomeBreakdownsByItemId((current) => ({
      ...current,
      [item.id]: current[item.id] ?? createInitialIncomeBreakdown(item),
    }))
    setEditingIncomeItemId(item.id)
    setError(null)
    setMessage(null)
  }

  function toggleIncomeBreakdownCategory(
    item: ImportItem,
    category: IncomeCategory,
    checked: boolean
  ) {
    const config = getIncomeBreakdownConfig(item)
    setIncomeBreakdownsByItemId((current) => {
      const draft = current[item.id] ?? createInitialIncomeBreakdown(item)
      const selected = checked
        ? [...draft.selected, category]
        : draft.selected.filter((value) => value !== category)

      return {
        ...current,
        [item.id]: rebalanceBreakdownDraft(
          {
            ...draft,
            selected,
            [category]: checked ? draft[category] : "",
          },
          Math.max(0, Number(item.amount ?? 0)),
          config.categories,
          checked ? category : undefined
        ),
      }
    })
  }

  function updateIncomeBreakdownAmount(
    item: ImportItem,
    category: IncomeCategory,
    value: string
  ) {
    const config = getIncomeBreakdownConfig(item)
    setIncomeBreakdownsByItemId((current) => {
      const draft = current[item.id] ?? createInitialIncomeBreakdown(item)
      return {
        ...current,
        [item.id]: rebalanceBreakdownDraft(
          {
            ...draft,
            [category]: value,
          },
          Math.max(0, Number(item.amount ?? 0)),
          config.categories,
          category
        ),
      }
    })
  }

  async function commitIncomeItem(item: ImportItem) {
    if (!activeWorkspaceId || !selectedBatchId) return

    setWorkingItemId(item.id)
    setError(null)
    setMessage(null)

    try {
      const amount = Number(item.amount ?? 0)
      const occurredAt = item.occurredAt
      if (!occurredAt || !Number.isFinite(amount) || amount <= 0) {
        throw new Error("This income item is missing a usable date or amount.")
      }

      const draft =
        incomeBreakdownsByItemId[item.id] ?? createInitialIncomeBreakdown(item)
      const config = getIncomeBreakdownConfig(item)
      const selectedCategories = draft.selected.filter((category) =>
        config.categories.includes(category)
      )

      if (selectedCategories.length === 0) {
        throw new Error("Select the relevant categories before saving.")
      }

      if (Math.abs(draftSum(draft) - amount) > 0.009) {
        throw new Error(
          `${config.label} category amounts must add up to ${formatCurrency(amount)}.`
        )
      }

      const incomeBreakdown = {
        paymentMethod: config.paymentMethod,
        services: selectedCategories.includes("services")
          ? parseMoney(draft.services)
          : undefined,
        tips: selectedCategories.includes("tips") ? parseMoney(draft.tips) : undefined,
        products: selectedCategories.includes("products")
          ? parseMoney(draft.products)
          : undefined,
        other: selectedCategories.includes("other")
          ? parseMoney(draft.other)
          : undefined,
        // Amount is the full sale; the file's fee goes on the line
        // (shared/processingFees.ts).
        fee:
          supportsProcessingFee(config.paymentMethod) && Number(item.fee ?? 0) > 0
            ? Number(item.fee)
            : undefined,
      }

      const entry = await entriesService.createEntry(activeWorkspaceId, {
        workspace: "independent",
        date: occurredAt,
        notes: [
          item.description,
          item.counterparty ? `Counterparty: ${item.counterparty}` : null,
          `Imported from ${formatSourceLabel(item.source as SupportedImportSource)}`,
        ]
          .filter(Boolean)
          .join(" | "),
        // Who paid — counts this toward a client with that name (shared/clients.ts).
        payerName: item.counterparty ?? null,
        independent: {
          hours: 0,
          incomeBreakdowns: [incomeBreakdown],
          unreportedCash: 0,
          unreportedCashTips: 0,
          customIncome: [],
        },
      })

      await updateItem(activeWorkspaceId, selectedBatchId, item.id, {
        status: "committed",
        suggestedIncomeCategory: selectedCategories[0],
        userDecision: {
          isBusiness: true,
          finalKind: "income",
        },
        completion: {
          missingFields: [],
          readyToCommit: true,
        },
        committedEntryId: entry.id,
        rememberPayer: true,
      })

      setIncomeBreakdownsByItemId((current) => {
        const next = { ...current }
        delete next[item.id]
        return next
      })
      setEditingIncomeItemId((current) =>
        current === item.id ? null : current
      )
      setMessage("Saved imported income entry.")
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save imported income.")
    } finally {
      setWorkingItemId(null)
    }
  }

  function getSelectedExpenseCategory(item: ImportItem): string {
    const category =
      expenseCategoriesByItemId[item.id] || item.suggestedExpenseAccount || ""

    return isExpenseCategorySelectable(
      category,
      settingsEntry?.data?.independent?.customExpenseCategories ?? [],
      {
        workspaceType: activeWorkspace?.type ?? null,
        independentSettings: settingsEntry?.data?.independent ?? null,
      }
    )
      ? category
      : ""
  }

  async function commitExpenseItem(item: ImportItem) {
    if (!activeWorkspaceId || !selectedBatchId) return

    const expenseCategory = getSelectedExpenseCategory(item)
    if (!expenseCategory) {
      setError("Choose an expense category before saving this transaction.")
      return
    }

    setWorkingItemId(item.id)
    setError(null)
    setMessage(null)

    try {
      const amount = Number(item.amount ?? 0)
      const occurredAt = item.occurredAt
      if (!occurredAt || !Number.isFinite(amount) || amount <= 0) {
        throw new Error("This expense item is missing a usable date or amount.")
      }

      const expense = await expensesService.createExpense(activeWorkspaceId, {
        date: occurredAt,
        amount,
        vendor: item.counterparty || item.description || "Imported expense",
        description:
          item.description ||
          item.counterparty ||
          `Imported from ${formatSourceLabel(item.source as SupportedImportSource)}`,
        account: expenseCategory,
        periodId: getCalendarMonthBucketFromDate(occurredAt),
        calculationMethod: "manual",
        vehicleExpenseMode: isVehicleTransportationCategory(expenseCategory)
          ? "direct_expense"
          : undefined,
      })

      await updateItem(activeWorkspaceId, selectedBatchId, item.id, {
        status: "committed",
        suggestedExpenseAccount: expenseCategory,
        userDecision: {
          isBusiness: true,
          finalKind: "expense",
        },
        completion: {
          missingFields: [],
          readyToCommit: true,
        },
        committedExpenseId: expense.id,
      })

      updateExpenseMemory({
        vendor: item.counterparty || item.description || "",
        description: item.description || item.counterparty || "",
        account: expenseCategory,
      })

      setMessage("Saved imported transaction as a business expense.")
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save imported expense.")
    } finally {
      setWorkingItemId(null)
    }
  }

  async function saveAllPendingExpensesAs(category: string) {
    if (!pendingExpenseItems.length) return
    setWorkingItemId("bulk-expense")
    setError(null)
    setMessage(null)
    try {
      setExpenseCategoriesByItemId((current) => {
        const next = { ...current }
        for (const item of pendingExpenseItems) {
          next[item.id] = category
        }
        return next
      })
      for (const item of pendingExpenseItems) {
        if (findDuplicateExpense(item, expenses)) {
          continue
        }
        const expenseCategory = category
        const amount = Number(item.amount ?? 0)
        const occurredAt = item.occurredAt
        if (!occurredAt || !Number.isFinite(amount) || amount <= 0) {
          continue
        }
        const expense = await expensesService.createExpense(activeWorkspaceId!, {
          date: occurredAt,
          amount,
          vendor: item.counterparty || item.description || "Imported expense",
          description:
            item.description ||
            item.counterparty ||
            `Imported from ${formatSourceLabel(item.source as SupportedImportSource)}`,
          account: expenseCategory,
          periodId: getCalendarMonthBucketFromDate(occurredAt),
          calculationMethod: "manual",
          vehicleExpenseMode: isVehicleTransportationCategory(expenseCategory)
            ? "direct_expense"
            : undefined,
        })
        await updateItem(activeWorkspaceId!, selectedBatchId!, item.id, {
          status: "committed",
          suggestedExpenseAccount: expenseCategory,
          userDecision: {
            isBusiness: true,
            finalKind: "expense",
          },
          completion: {
            missingFields: [],
            readyToCommit: true,
          },
          committedExpenseId: expense.id,
        })
        updateExpenseMemory({
          vendor: item.counterparty || item.description || "",
          description: item.description || item.counterparty || "",
          account: expenseCategory,
        })
      }
      setMessage("Processed pending expense items.")
    } finally {
      setWorkingItemId(null)
    }
  }

  if (activeWorkspace?.type !== "independent" || !activeWorkspaceId) {
    return null
  }

  return (
    <div
      ref={panelRef}
      id="import-sales"
      className="rounded-xl border border-border/80 px-5 py-4"
      // Clear the fixed app header when the "Import a CSV" link scrolls here.
      style={{ scrollMarginTop: "calc(var(--stackin-header-total-height, 56px) + 12px)" }}
    >
      <button
        type="button"
        className="text-left text-base font-semibold text-emerald-600 transition hover:text-emerald-500 dark:text-emerald-300 dark:hover:text-emerald-200"
        onClick={() => setExpanded((current) => !current)}
      >
        Import sales
      </button>
      {expanded ? (
      <div className="mt-3 space-y-4">
        <div className="flex items-start gap-1.5">
          <p className="text-sm text-muted-foreground">
            {describeImportSources(sources)}. You review everything before it&apos;s saved.
          </p>
          <Popover>
            <PopoverTrigger asChild>
              <button
                type="button"
                className="-mt-0.5 shrink-0 rounded-full p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
                aria-label={`How to get your ${IMPORT_SOURCE_NAMES[selectedSource as CsvImportSource]} CSV`}
              >
                <Info className="h-4 w-4" aria-hidden="true" />
              </button>
            </PopoverTrigger>
            <PopoverContent align="end" className="w-72 space-y-2 text-sm">
              <p className="font-medium">
                Getting your {IMPORT_SOURCE_NAMES[selectedSource as CsvImportSource]} CSV
              </p>
              <ol className="list-decimal space-y-1 pl-4 text-muted-foreground">
                {IMPORT_HOW_TO[selectedSource as CsvImportSource].steps.map((step) => (
                  <li key={step}>{step}</li>
                ))}
              </ol>
              {IMPORT_HOW_TO[selectedSource as CsvImportSource].note ? (
                <p className="text-xs text-muted-foreground">{IMPORT_HOW_TO[selectedSource as CsvImportSource].note}</p>
              ) : null}
            </PopoverContent>
          </Popover>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <input
            ref={fileInputRef}
            type="file"
            accept=".csv,text/csv"
            className="hidden"
            onChange={handleUpload}
          />
          <Select
            value={selectedSource}
            onValueChange={(value) =>
              setSelectedSource(value as SupportedImportSource)
            }
          >
            <SelectTrigger className="w-[190px]">
              <SelectValue placeholder="Choose import source" />
            </SelectTrigger>
            <SelectContent>
              {visibleImportSources.map((option) => (
                <SelectItem key={option.source} value={option.source}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button
            type="button"
            onClick={() => {
              wakeImportServers()
              fileInputRef.current?.click()
            }}
            disabled={uploading}
          >
            <Upload className="h-4 w-4" />
            {uploading ? "Importing..." : "Upload CSV"}
          </Button>
          {selectedBatch ? (
            <Badge variant="outline">{selectedBatch.pendingCount} pending</Badge>
          ) : null}
          {selectedBatch ? (
            <Badge variant="secondary">{selectedBatch.committedCount} saved</Badge>
          ) : null}
        </div>

        {message ? <p className="text-sm text-emerald-700 dark:text-emerald-400">{message}</p> : null}
        {error ? <p className="text-sm text-destructive">{error}</p> : null}
        {payerPrompt ? (
          <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-muted/20 px-3 py-2 text-sm">
            <span className="flex-1 min-w-[12rem]">
              Always treat <span className="font-medium">{payerPrompt.displayName}</span> as personal?
            </span>
            <Button
              type="button"
              size="sm"
              onClick={() => void acceptAlwaysPersonal(payerPrompt)}
              disabled={workingItemId === "payer-prompt"}
            >
              Yes
            </Button>
            <Button type="button" variant="outline" size="sm" onClick={() => setPayerPrompt(null)}>
              Not now
            </Button>
          </div>
        ) : null}

        {selectedBatch?.bankCashoutOverlap && selectedBatch.bankCashoutOverlap.count > 0 ? (
          // Bank Venmo cash-outs already confirmed as income in this
          // statement's period — see reconcileVenmoCashoutsWithImport.
          <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-100">
            <p className="font-medium">
              {selectedBatch.bankCashoutOverlap.count === 1
                ? "1 Venmo cash-out from your bank"
                : `${selectedBatch.bankCashoutOverlap.count} Venmo cash-outs from your bank`}{" "}
              ({formatCurrency(selectedBatch.bankCashoutOverlap.total)}) were already added as income for this period.
            </p>
            <p className="mt-1">
              That&apos;s the same money as the Venmo payments below. Saving both counts it twice, so either skip the
              matching payments here or delete those bank income entries:{" "}
              {selectedBatch.bankCashoutOverlap.deposits
                .map((deposit) => `${deposit.date} ${formatCurrency(deposit.amount)}`)
                .join(", ")}
              .
            </p>
          </div>
        ) : null}

        {selectedBatch && pendingItems.length > 0 ? (
          <div className="rounded-lg border p-3 space-y-3">
            <p className="text-sm font-medium">Batch Actions</p>
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void markAllPendingPersonal()}
                disabled={workingItemId !== null}
              >
                Mark All Pending Personal
              </Button>
              {pendingExpenseItems.length > 0 ? (
                <>
                  <Select
                    value={bulkExpenseCategory}
                    onValueChange={setBulkExpenseCategory}
                  >
                    <SelectTrigger className="w-[220px]">
                      <SelectValue placeholder="Expense category" />
                    </SelectTrigger>
                    <SelectContent>
                      {expenseCategoryOptions.map((option) => (
                        <SelectItem key={option} value={option}>
                          {option}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => void saveAllPendingExpensesAs(bulkExpenseCategory)}
                    disabled={workingItemId !== null || !bulkExpenseCategory}
                  >
                    Save All Expenses
                  </Button>
                </>
              ) : null}
            </div>
          </div>
        ) : null}

        {reviewableBatches.length > 1 ? (
          <div className="flex flex-wrap gap-2">
            {reviewableBatches.map((batch) => (
              <Button
                key={batch.id}
                type="button"
                variant={batch.id === selectedBatchId ? "default" : "outline"}
                size="sm"
                onClick={() => setSelectedBatchId(batch.id)}
              >
                {batch.label}
              </Button>
            ))}
          </div>
        ) : null}

        {!selectedBatch ? (
          <div className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">
            No pending imports. Upload a CSV to start reviewing transactions.
          </div>
        ) : (
          <div className="space-y-4">
            <div className="rounded-lg border bg-muted/20 p-3 text-sm">
              Reviewing <span className="font-medium">{selectedBatch.label}</span> with{" "}
              <span className="font-medium">{selectedBatch.itemCount}</span> imported transactions.
            </div>

            {pendingItems.length === 0 ? (
              <div className="rounded-lg border p-4 text-sm text-muted-foreground">
                No pending items in this batch. Upload another file or switch batches above.
              </div>
            ) : (
              <div className="space-y-3">
                {pendingItems.map((item) => {
                  const duplicateIncome =
                    item.kind !== "expense"
                      ? findDuplicateIncomeEntry(item, entries)
                      : null
                  const duplicateExpense =
                    item.kind === "expense"
                      ? findDuplicateExpense(item, expenses)
                      : null
                  const duplicate = duplicateIncome || duplicateExpense
                  const suggestedExpenseCategory =
                    item.kind === "expense"
                      ? getSuggestedExpenseCategoryForImport(
                          item,
                          getAccountForVendor
                        )
                      : ""
                  const incomeDraft =
                    incomeBreakdownsByItemId[item.id] ??
                    createInitialIncomeBreakdown(item)
                  const incomeConfig = getIncomeBreakdownConfig(item)
                  const isEditingIncome = editingIncomeItemId === item.id

                  return (
                  <div key={item.id} className="rounded-xl border p-4">
                    {duplicate ? (
                      <div className="mb-3 flex flex-wrap items-center gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-300">
                        <Badge variant="outline">Possible duplicate</Badge>
                        <span>
                          A matching {item.kind === "expense" ? "expense" : "entry"} already exists for this date and amount.
                        </span>
                      </div>
                    ) : null}
                    {item.bankMatch ? (
                      <div className="mb-3 flex flex-wrap items-center gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-300">
                        <Badge variant="outline">Also in your bank</Badge>
                        <span>
                          {item.bankMatch.status === "saved"
                            ? `Your bank's ${formatCurrency(item.bankMatch.amount)} Venmo payment on ${formatOccurredAt(item.bankMatch.date)} is already saved as an expense. Saving this too counts it twice, so mark this one Personal.`
                            : `Your bank shows this ${formatCurrency(item.bankMatch.amount)} Venmo payment on ${formatOccurredAt(item.bankMatch.date)}, waiting in bank review. Save it in only one place.`}
                        </span>
                      </div>
                    ) : null}
                    {workingItemId === item.id ? (
                      <p className="mb-2 flex items-center gap-2 text-xs text-muted-foreground" role="status">
                        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                        Saving…
                      </p>
                    ) : null}
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="font-medium">
                            {item.description || "Imported transaction"}
                          </p>
                          <Badge variant={statusVariant(item.status)}>
                            {item.status}
                          </Badge>
                          <Badge variant="outline">
                            {formatSourceLabel(item.source as SupportedImportSource)}
                          </Badge>
                          <Badge variant="outline">{item.kind}</Badge>
                          {payerHintLabel(item) ? (
                            <Badge variant="secondary">{payerHintLabel(item)}</Badge>
                          ) : null}
                        </div>
                        <p className="text-sm text-muted-foreground">
                          {formatOccurredAt(item.occurredAt)}
                          {item.counterparty ? ` • ${item.counterparty}` : ""}
                        </p>
                        {item.parseWarnings.length > 0 ? (
                          <p className="text-xs text-amber-700 dark:text-amber-300">
                            {item.parseWarnings.join(" • ")}
                          </p>
                        ) : null}
                      </div>
                      <div className="text-right">
                        <p className="text-base font-semibold">
                          {formatCurrency(item.amount ?? 0)}
                        </p>
                        {Number(item.fee ?? 0) > 0 ? (
                          <p className="text-xs text-muted-foreground tabular-nums">
                            {formatCurrency(Number(item.fee))} fee · you received{" "}
                            {formatCurrency(Number(item.amount ?? 0) - Number(item.fee))}
                          </p>
                        ) : null}
                      </div>
                    </div>

                    <div className="mt-4 flex flex-wrap gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => markPersonal(item)}
                        disabled={workingItemId === item.id}
                      >
                        <X className="h-4 w-4" />
                        Personal
                      </Button>

                      {item.kind === "expense" ? (
                        <>
                          <Select
                            value={
                              getSelectedExpenseCategory(item) ||
                              suggestedExpenseCategory
                            }
                            onValueChange={(value) =>
                              setExpenseCategoriesByItemId((current) => ({
                                ...current,
                                [item.id]: value,
                              }))
                            }
                          >
                            <SelectTrigger className="w-[220px]">
                              <SelectValue placeholder="Choose expense category" />
                            </SelectTrigger>
                            <SelectContent>
                              {expenseCategoryOptions.map((option) => (
                                <SelectItem key={option} value={option}>
                                  {option}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                          <Button
                            type="button"
                            size="sm"
                            onClick={() => commitExpenseItem(item)}
                            disabled={
                              workingItemId === item.id ||
                              findDuplicateExpense(item, expenses) != null
                            }
                          >
                            <Check className="h-4 w-4" />
                            Save as Expense
                          </Button>
                        </>
                      ) : (
                        <Button
                          type="button"
                          size="sm"
                          onClick={() => openIncomeEditor(item)}
                          disabled={
                            workingItemId === item.id ||
                            findDuplicateIncomeEntry(item, entries) != null
                          }
                        >
                          <Check className="h-4 w-4" />
                          {isEditingIncome ? "Editing Split" : "Save as Business"}
                        </Button>
                      )}
                    </div>

                    {item.kind !== "expense" && isEditingIncome ? (
                      <div className="mt-4 space-y-3 rounded-lg border bg-muted/20 p-3">
                        <div className="space-y-1">
                          <p className="text-sm font-medium">
                            Select the relevant categories
                          </p>
                          <p className="text-xs text-muted-foreground">
                            Choose one or more categories, then adjust the
                            amounts. The remaining selected category will
                            auto-balance to match the imported total.
                          </p>
                        </div>

                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                          {incomeConfig.categories.map((category) => (
                            <label
                              key={`${item.id}-${category}`}
                              className="flex items-center gap-2 text-sm"
                            >
                              <Checkbox
                                checked={incomeDraft.selected.includes(category)}
                                onCheckedChange={(checked) =>
                                  toggleIncomeBreakdownCategory(
                                    item,
                                    category,
                                    checked === true
                                  )
                                }
                              />
                              <span>{categoryLabels[category]}</span>
                            </label>
                          ))}
                        </div>

                        {incomeDraft.selected.length > 0 ? (
                          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                            {incomeConfig.categories
                              .filter((category) =>
                                incomeDraft.selected.includes(category)
                              )
                              .map((category) => (
                                <div key={`${item.id}-${category}-amount`}>
                                  <Label htmlFor={`${item.id}-${category}`}>
                                    {categoryLabels[category]} Amount
                                  </Label>
                                  <Input
                                    id={`${item.id}-${category}`}
                                    type="number"
                                    step="0.01"
                                    value={incomeDraft[category]}
                                    onChange={(event) =>
                                      updateIncomeBreakdownAmount(
                                        item,
                                        category,
                                        event.target.value
                                      )
                                    }
                                  />
                                </div>
                              ))}
                          </div>
                        ) : null}

                        <p className="text-xs text-muted-foreground">
                          Category split: {formatCurrency(draftSum(incomeDraft))} of{" "}
                          {formatCurrency(Number(item.amount ?? 0))}
                        </p>

                        <div className="flex flex-wrap gap-2">
                          <Button
                            type="button"
                            size="sm"
                            onClick={() => commitIncomeItem(item)}
                            disabled={
                              workingItemId === item.id ||
                              findDuplicateIncomeEntry(item, entries) != null
                            }
                          >
                            <Check className="h-4 w-4" />
                            Save Entry
                          </Button>
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => setEditingIncomeItemId(null)}
                            disabled={workingItemId === item.id}
                          >
                            Cancel
                          </Button>
                        </div>
                      </div>
                    ) : null}
                  </div>
                )})}
              </div>
            )}

            {sortedPersonalItems.length > 0 ? (
              <div className="rounded-lg border border-dashed p-3 text-sm">
                <button
                  type="button"
                  className="flex w-full items-center justify-between gap-2 text-left font-medium"
                  aria-expanded={showSortedPersonal}
                  onClick={() => setShowSortedPersonal((current) => !current)}
                >
                  <span>Sorted as personal ({sortedPersonalItems.length})</span>
                  <span className="text-xs font-normal text-muted-foreground">
                    {showSortedPersonal ? "Hide" : "Show"}
                  </span>
                </button>
                {showSortedPersonal ? (
                  <div className="mt-3 space-y-2">
                    <p className="text-xs text-muted-foreground">
                      From people you always treat as personal. Change that in{" "}
                      <Link href="/app/learned-merchants#people-who-pay-you" className="text-primary underline-offset-2 hover:underline">
                        People who pay you
                      </Link>
                      .
                    </p>
                    {sortedPersonalItems.map((item) => (
                      <div key={item.id} className="flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <p className="truncate">{item.counterparty || item.description || "Imported payment"}</p>
                          <p className="text-xs text-muted-foreground">
                            {formatOccurredAt(item.occurredAt)} · {formatCurrency(item.amount ?? 0)}
                          </p>
                        </div>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => void undoSortedPersonal(item)}
                          disabled={workingItemId === item.id}
                        >
                          Undo
                        </Button>
                      </div>
                    ))}
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>
        )}
      </div>
      ) : null}
    </div>
  )
}
