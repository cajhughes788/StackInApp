import type { SubscriptionTier } from "./contracts/subscription"

// The App Store subscriptions sold in the iPhone app, one per paid plan, all
// in one subscription group in App Store Connect ("521 Plans") so a person
// can only ever have one. Each has the 30-day free trial as its introductory
// offer, and the launch deal (FIRST50, one free year) as an offer code.
// Prices match Stripe's. Essential is free and has no App Store product.
export const APPLE_PRODUCT_IDS: Partial<Record<SubscriptionTier, string>> = {
  independent_basic: "com.cajetanhughes.stackin.pro.monthly",
  hybrid_plus: "com.cajetanhughes.stackin.complete.monthly",
}

export const APPLE_BUNDLE_ID = "com.cajetanhughes.stackin"
