import { Capacitor, registerPlugin, type PluginListenerHandle } from "@capacitor/core"
import { API_ENDPOINTS, apiFetch } from "@/lib/api"
import { APPLE_PRODUCT_IDS } from "@shared/applePlans"
import type { SubscriptionTier } from "@shared/contracts/subscription"

// App Store subscriptions in the iPhone app (ios/App/App/
// AppStorePurchasesPlugin.swift). Apple's signed purchase records go to the
// server (backend/functions/src/routes/appleSubscription.ts), which checks
// them and turns access on; this file never decides access by itself.

type Period = { unit: "day" | "week" | "month" | "year"; value: number }

export type AppStoreProduct = {
  id: string
  displayName: string
  displayPrice: string
  period?: Period
  isEligibleForIntroOffer?: boolean
  introOffer?: { paymentMode: "freeTrial" | "payAsYouGo" | "payUpFront" | "other"; displayPrice: string; period: Period }
}

interface AppStorePurchasesPlugin {
  getProducts(options: { productIds: string[] }): Promise<{ products: AppStoreProduct[] }>
  purchase(options: { productId: string; accountToken?: string }): Promise<{
    status: "purchased" | "pending" | "cancelled"
    transaction?: string
  }>
  currentEntitlements(): Promise<{ transactions: string[] }>
  restore(): Promise<{ transactions: string[] }>
  presentCodeRedemption(): Promise<void>
  manageSubscriptions(): Promise<void>
  addListener(
    event: "transactionUpdated",
    listener: (event: { transaction: string }) => void
  ): Promise<PluginListenerHandle>
}

const AppStorePurchases = registerPlugin<AppStorePurchasesPlugin>("AppStorePurchases")

export function isAppStoreBillingPlatform(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === "ios"
}

export function appleProductIdForTier(tier: SubscriptionTier): string | undefined {
  return APPLE_PRODUCT_IDS[tier]
}

// The App Store plans by tier. Empty when the App Store has none yet (before
// they are set up in App Store Connect) or can't be reached.
export async function loadAppStorePlans(): Promise<Partial<Record<SubscriptionTier, AppStoreProduct>>> {
  const ids = Object.values(APPLE_PRODUCT_IDS).filter((id): id is string => Boolean(id))
  const { products } = await AppStorePurchases.getProducts({ productIds: ids })
  const byTier: Partial<Record<SubscriptionTier, AppStoreProduct>> = {}
  for (const [tier, id] of Object.entries(APPLE_PRODUCT_IDS)) {
    const product = products.find((p) => p.id === id)
    if (product) byTier[tier as SubscriptionTier] = product
  }
  return byTier
}

export type AppleSyncResult = {
  linked: number
  belongsElsewhere: number
  stripeConflict: boolean
}

export async function syncAppStoreRecords(transactions: string[]): Promise<AppleSyncResult> {
  if (transactions.length === 0) return { linked: 0, belongsElsewhere: 0, stripeConflict: false }
  const result = await apiFetch<AppleSyncResult & { ok: boolean }>(API_ENDPOINTS.subscription.apple, {
    method: "POST",
    timeout: 30_000,
    body: JSON.stringify({ action: "sync", transactions }),
  })
  return { linked: result.linked ?? 0, belongsElsewhere: result.belongsElsewhere ?? 0, stripeConflict: Boolean(result.stripeConflict) }
}

async function getAccountToken(): Promise<string> {
  const result = await apiFetch<{ ok: boolean; accountToken: string }>(API_ENDPOINTS.subscription.apple, {
    method: "POST",
    timeout: 30_000,
    body: JSON.stringify({ action: "accountToken" }),
  })
  return result.accountToken
}

export type AppStorePurchaseOutcome = "subscribed" | "pending" | "cancelled" | "stripe-conflict" | "not-linked"

export async function buyAppStorePlan(tier: SubscriptionTier): Promise<AppStorePurchaseOutcome> {
  const productId = appleProductIdForTier(tier)
  if (!productId) throw new Error("This plan isn't sold in the App Store.")
  const accountToken = await getAccountToken()
  const result = await AppStorePurchases.purchase({ productId, accountToken })
  if (result.status !== "purchased" || !result.transaction) return result.status === "pending" ? "pending" : "cancelled"
  const synced = await syncAppStoreRecords([result.transaction])
  if (synced.stripeConflict) return "stripe-conflict"
  return synced.linked > 0 ? "subscribed" : "not-linked"
}

// "Restore purchases": asks Apple for this Apple ID's subscriptions and links
// them to the signed-in account.
export async function restoreAppStorePurchases(): Promise<AppleSyncResult & { found: number }> {
  const { transactions } = await AppStorePurchases.restore()
  return { ...(await syncAppStoreRecords(transactions)), found: transactions.length }
}

export async function syncCurrentAppStoreEntitlements(): Promise<AppleSyncResult> {
  const { transactions } = await AppStorePurchases.currentEntitlements()
  return syncAppStoreRecords(transactions)
}

export function presentAppStoreCodeRedemption(): Promise<void> {
  return AppStorePurchases.presentCodeRedemption()
}

export function manageAppStoreSubscription(): Promise<void> {
  return AppStorePurchases.manageSubscriptions()
}

// Records that arrive on their own (a code redeemed in Apple's code box, an
// Ask to Buy approval, a renewal) go straight to the server.
export function listenForAppStoreRecords(onSynced: (result: AppleSyncResult) => void): () => void {
  let handle: PluginListenerHandle | undefined
  let removed = false
  void AppStorePurchases.addListener("transactionUpdated", (event) => {
    void syncAppStoreRecords([event.transaction])
      .then(onSynced)
      .catch(() => {
        // The next "Restore purchases" or launch sync picks it up.
      })
  }).then((h) => {
    if (removed) void h.remove()
    else handle = h
  })
  return () => {
    removed = true
    void handle?.remove()
  }
}

export async function startFreeEssential(): Promise<void> {
  await apiFetch(API_ENDPOINTS.subscription.apple, {
    method: "POST",
    timeout: 30_000,
    body: JSON.stringify({ action: "startFree" }),
  })
}

// "Try 30 days free, then $12.99/month", from the App Store's own wording.
export function describeAppStorePlan(product: AppStoreProduct): string {
  const per = product.period ? `/${product.period.value > 1 ? `${product.period.value} ${product.period.unit}s` : product.period.unit}` : ""
  const intro = product.introOffer
  if (intro?.paymentMode === "freeTrial" && product.isEligibleForIntroOffer !== false) {
    const days = intro.period.unit === "day" ? intro.period.value : intro.period.unit === "week" ? intro.period.value * 7 : null
    const length = days
      ? `${days} days`
      : `${intro.period.value} ${intro.period.unit}${intro.period.value > 1 ? "s" : ""}`
    return `${length} free, then ${product.displayPrice}${per}`
  }
  return `${product.displayPrice}${per}`
}
