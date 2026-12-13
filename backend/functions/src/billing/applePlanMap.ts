import type { SubscriptionTier } from "@shared/contracts/subscription"
import { APPLE_PRODUCT_IDS } from "@shared/applePlans"

// App Store product id -> plan. Essential is free, so it has no App Store
// product: on iPhone it starts without a purchase (routes/appleSubscription.ts).
const PRODUCT_ID_TO_TIER = Object.fromEntries(
  Object.entries(APPLE_PRODUCT_IDS).map(([tier, productId]) => [productId, tier])
) as Record<string, SubscriptionTier>

export function getTierFromAppleProductId(productId: string | undefined): SubscriptionTier | null {
  return productId ? PRODUCT_ID_TO_TIER[productId] ?? null : null
}
