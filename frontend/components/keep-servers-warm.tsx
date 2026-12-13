"use client"

import { useEffect } from "react"

import { API_ENDPOINTS } from "@/lib/api/core/endpoints"
import { wakeServer } from "@/lib/api/core/wake"
import { useWorkspaceStore } from "@/lib/stores/useWorkspaceStore"

// Each server sleeps after ~15 idle minutes and takes 3–4 s to start again,
// and the logs showed people waiting that out on the first visit to a page
// (Invoices, Profit & Loss, Home's expense parts). So while the app is open,
// the servers behind the pages this person can reach are woken: when the app
// opens, when it comes back on screen, and every 10 minutes in use. Waking is
// one OPTIONS request each (lib/api/core/wake), with no always-on servers.

const REFRESH_MS = 10 * 60 * 1000

const base = (url: string) => url.split("?")[0]

// Every workspace: Home, its settings, and the Ask 521 bar.
const EVERYONE = [
  base(API_ENDPOINTS.bootstrap.get("")),
  base(API_ENDPOINTS.settings.get("")),
  API_ENDPOINTS.entries.get,
  API_ENDPOINTS.allIncome.get,
  API_ENDPOINTS.recurringRules.get,
  API_ENDPOINTS.voiceEntry.parse,
]

// W-2: Earnings and pay stubs.
const W2 = [API_ENDPOINTS.paystubs.get]

// Self-employed: Home's expenses and bank review, Profit & Loss, Invoices,
// Clients, Booking and Receipts.
const INDEPENDENT = [
  API_ENDPOINTS.expenses.get,
  API_ENDPOINTS.receiptDrafts.get,
  API_ENDPOINTS.plaid.items,
  API_ENDPOINTS.plaid.pendingTransactions,
  API_ENDPOINTS.imports.batch.get,
  API_ENDPOINTS.profitLoss.get,
  API_ENDPOINTS.invoices.get,
  API_ENDPOINTS.quotes.get,
  API_ENDPOINTS.clients.get,
  API_ENDPOINTS.appointments.get,
]

function wakeAll(types: Set<string>): void {
  const urls = [...EVERYONE, ...(types.has("w2") ? W2 : []), ...(types.has("independent") ? INDEPENDENT : [])]
  urls.forEach((url) => wakeServer(url))
}

export default function KeepServersWarm() {
  const types = useWorkspaceStore((store) =>
    store.state.status === "ready" ? store.state.workspaces.map((workspace) => workspace.type).sort().join(",") : ""
  )

  useEffect(() => {
    if (!types) return
    const kinds = new Set(types.split(","))
    wakeAll(kinds)
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") wakeAll(kinds)
    }, REFRESH_MS)
    const onVisible = () => {
      if (document.visibilityState === "visible") wakeAll(kinds)
    }
    document.addEventListener("visibilitychange", onVisible)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener("visibilitychange", onVisible)
    }
  }, [types])

  return null
}
