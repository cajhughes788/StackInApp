import {
  OfferDiscountType,
  type JWSRenewalInfoDecodedPayload,
  type JWSTransactionDecodedPayload,
} from "@apple/app-store-server-library"
import type { SubscriptionDoc } from "@shared/contracts/subscription"

// Apple's record of a subscription -> our status for it (tested in
// scripts/test-apple-billing.cjs).

export type AppleState = {
  status: SubscriptionDoc["status"]
  cancelAtPeriodEnd?: boolean
}

function isFreePeriod(transaction: JWSTransactionDecodedPayload): boolean {
  return (
    transaction.offerDiscountType === OfferDiscountType.FREE_TRIAL ||
    // An offer code for a free year is a "free trial" kind of offer too, but
    // older records leave the discount type out; the price is 0 either way.
    (transaction.offerType != null && transaction.price === 0)
  )
}

export function stateFromTransaction(
  transaction: JWSTransactionDecodedPayload,
  renewal?: JWSRenewalInfoDecodedPayload
): AppleState {
  const now = Date.now()
  const cancelAtPeriodEnd = renewal ? renewal.autoRenewStatus === 0 : undefined
  if (transaction.revocationDate) return { status: "canceled", cancelAtPeriodEnd }
  const expiresAt = transaction.expiresDate ?? 0
  const graceEndsAt = renewal?.gracePeriodExpiresDate ?? 0
  if (expiresAt > now) return { status: isFreePeriod(transaction) ? "trialing" : "active", cancelAtPeriodEnd }
  // Apple is retrying a failed renewal: within the grace period they keep
  // access, after it they don't until a renewal goes through.
  if (graceEndsAt > now) return { status: "active", cancelAtPeriodEnd }
  if (renewal?.isInBillingRetryPeriod) return { status: "past_due", cancelAtPeriodEnd }
  return { status: "canceled", cancelAtPeriodEnd }
}
