import type Stripe from "stripe"
import { db } from "../admin"

// The launch deal: a code (FIRST50) worth a free first year, for the first
// 50 people who type it, counted across both ways to pay. On the web it is a
// Stripe promotion code typed on our own plan screen (routes/
// createCheckoutSession.ts); on iPhone it is an App Store offer code typed in
// Apple's own code box (routes/appleSubscription.ts records each one).
//
// Neither Stripe nor Apple knows about the other's redemptions, so the
// combined count lives here. When it reaches the limit the Stripe code is
// switched off and Slack gets a message to switch off the Apple code in App
// Store Connect (Apple has no way for a server to do that).
export const LAUNCH_DEAL_CODE = (process.env.STRIPE_INTRO_PROMOTION_CODE?.trim() || "FIRST50").toUpperCase()
export const LAUNCH_DEAL_LIMIT = Number(process.env.LAUNCH_DEAL_LIMIT) || 50

const dealRef = () => db.collection("billing").doc("launchDeal")

type LaunchDealDoc = {
  appleRedemptions?: number
  closedAt?: number
}

export type LaunchDealPromotion = {
  id: string
  timesRedeemed: number
}

// The Stripe promotion code for `code` while Stripe would still accept it,
// else undefined.
export async function findStripePromotion(
  stripe: Stripe,
  code: string
): Promise<LaunchDealPromotion | undefined> {
  const { data } = await stripe.promotionCodes.list({ code, active: true, limit: 1 })
  const promotion = data[0]
  if (!promotion) return undefined
  const nowSeconds = Math.floor(Date.now() / 1000)
  if (promotion.expires_at && promotion.expires_at <= nowSeconds) return undefined
  if (promotion.max_redemptions !== null && promotion.times_redeemed >= promotion.max_redemptions) return undefined
  const coupon = promotion.coupon
  if (!coupon.valid) return undefined
  if (coupon.max_redemptions !== null && coupon.times_redeemed >= coupon.max_redemptions) return undefined
  return { id: promotion.id, timesRedeemed: promotion.times_redeemed }
}

export async function getAppleRedemptions(): Promise<number> {
  const snap = await dealRef().get()
  return (snap.data() as LaunchDealDoc | undefined)?.appleRedemptions ?? 0
}

// Records one Apple redemption of the launch deal, once per subscription
// (Apple's original transaction id). Returns true the first time.
export async function recordAppleRedemption(originalTransactionId: string, uid: string | null): Promise<boolean> {
  const redemptionRef = dealRef().collection("appleRedemptions").doc(originalTransactionId)
  return db.runTransaction(async (transaction) => {
    const [existing, deal] = await Promise.all([transaction.get(redemptionRef), transaction.get(dealRef())])
    if (existing.exists) return false
    const count = ((deal.data() as LaunchDealDoc | undefined)?.appleRedemptions ?? 0) + 1
    transaction.set(redemptionRef, { uid, redeemedAt: Date.now() })
    transaction.set(dealRef(), { appleRedemptions: count, updatedAt: Date.now() }, { merge: true })
    return true
  })
}

async function postToSlack(text: string, webhookUrl: string | undefined): Promise<void> {
  if (!webhookUrl) {
    console.warn("launchDeal: no Slack webhook, message not sent:", text)
    return
  }
  try {
    await fetch(webhookUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text }),
    })
  } catch (error) {
    console.warn("launchDeal: Slack message failed", error instanceof Error ? error.message : error)
  }
}

// Closes the deal once the combined count reaches the limit: switches the
// Stripe code off and tells Slack, once. Safe to call after every redemption.
export async function closeLaunchDealIfFull(
  stripe: Stripe,
  slackWebhookUrl: string | undefined
): Promise<void> {
  const [appleRedemptions, promotions] = await Promise.all([
    getAppleRedemptions(),
    stripe.promotionCodes.list({ code: LAUNCH_DEAL_CODE, limit: 1 }),
  ])
  const promotion = promotions.data[0]
  const stripeRedemptions = promotion?.times_redeemed ?? 0
  const total = stripeRedemptions + appleRedemptions
  if (total < LAUNCH_DEAL_LIMIT) return

  const firstToClose = await db.runTransaction(async (transaction) => {
    const deal = await transaction.get(dealRef())
    if ((deal.data() as LaunchDealDoc | undefined)?.closedAt) return false
    transaction.set(dealRef(), { closedAt: Date.now() }, { merge: true })
    return true
  })
  if (promotion?.active) {
    await stripe.promotionCodes.update(promotion.id, { active: false })
  }
  if (firstToClose) {
    await postToSlack(
      `${LAUNCH_DEAL_CODE} has reached ${total} of ${LAUNCH_DEAL_LIMIT} (${stripeRedemptions} on the web, ${appleRedemptions} on iPhone). ` +
        "The Stripe code is switched off. Switch off the Apple offer code now: App Store Connect → 521 → Subscriptions → your plan → Offer Codes → " +
        `${LAUNCH_DEAL_CODE} → Deactivate.`,
      slackWebhookUrl
    )
  }
}

// Whether the code can still be used, counting both Stripe and Apple.
export async function launchDealHasRoom(stripeTimesRedeemed: number): Promise<boolean> {
  const appleRedemptions = await getAppleRedemptions()
  return stripeTimesRedeemed + appleRedemptions < LAUNCH_DEAL_LIMIT
}
