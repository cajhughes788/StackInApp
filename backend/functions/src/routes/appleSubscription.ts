import type { Request, Response } from "express"
import { randomUUID } from "node:crypto"
import { z } from "zod"
import Stripe from "stripe"
import { FieldValue } from "firebase-admin/firestore"
import {
  NotificationTypeV2,
  OfferType,
  Subtype,
  type JWSRenewalInfoDecodedPayload,
  type JWSTransactionDecodedPayload,
} from "@apple/app-store-server-library"
import type { SubscriptionDoc } from "@shared/contracts/subscription"
import { db } from "../admin"
import { getTierFromAppleProductId } from "../billing/applePlanMap"
import { stateFromTransaction, type AppleState } from "../billing/appleSubscriptionState"
import { closeLaunchDealIfFull, recordAppleRedemption } from "../billing/launchDeal"
import { verifyAppleNotification, verifyAppleRenewalInfo, verifyAppleTransaction } from "../services/appleStore"
import { purgeUserData } from "../services/userDeletionService"
import { sendHttpError, BadRequestError } from "../lib/httpErrors"
import { SLACK_SUPPORT_WEBHOOK_URL, STRIPE_SECRET_KEY } from "../secrets"

// App Store subscriptions bought in the iPhone app.
//
// The app asks Apple for the purchase (StoreKit, ios/App/App/
// AppStorePurchasesPlugin.swift) and sends us Apple's signed record of it
// ("sync"); Apple's servers also send us a signed notice whenever it renews,
// is cancelled, fails to renew, is refunded or a code is redeemed
// (appleNotificationsHandler). Both end up in the same place as a Stripe
// subscription, users/{uid}/subscription/current, marked billingSource
// "apple", so everything that checks access works unchanged.
//
// Which 521 account an Apple subscription belongs to:
//   - purchases started in the app carry appAccountToken, a random id we give
//     each account (appleAccountTokens/{token} -> uid);
//   - every subscription we have seen is remembered by Apple's original
//     transaction id (appleSubscriptions/{id} -> uid), which notices carry.
// A code redeemed in Apple's code box has no appAccountToken, so it is linked
// to whoever is signed in when the app syncs it.

const subscriptionRef = (uid: string) => db.collection("users").doc(uid).collection("subscription").doc("current")
const appleSubscriptionLinkRef = (originalTransactionId: string) =>
  db.collection("appleSubscriptions").doc(originalTransactionId)

let stripeClient: Stripe | null = null
function getStripe(): Stripe {
  if (!stripeClient) stripeClient = new Stripe(STRIPE_SECRET_KEY.value())
  return stripeClient
}

function stripUndefined<T extends Record<string, unknown>>(value: T): Partial<T> {
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as Partial<T>
}

// ---------------------------------------------------------------------------
// The account token
// ---------------------------------------------------------------------------

async function getOrCreateAccountToken(uid: string): Promise<string> {
  const userRef = db.collection("users").doc(uid)
  return db.runTransaction(async (transaction) => {
    const user = await transaction.get(userRef)
    const existing = user.get("appleAccountToken")
    if (typeof existing === "string") return existing
    const token = randomUUID()
    transaction.set(userRef, { appleAccountToken: token }, { merge: true })
    transaction.set(db.collection("appleAccountTokens").doc(token), { uid, createdAt: Date.now() })
    return token
  })
}

async function findUidForAppleSubscription(
  originalTransactionId: string | undefined,
  appAccountToken: string | undefined
): Promise<string | null> {
  if (originalTransactionId) {
    const link = await appleSubscriptionLinkRef(originalTransactionId).get()
    const uid = link.get("uid")
    if (typeof uid === "string") return uid
  }
  if (appAccountToken) {
    const token = await db.collection("appleAccountTokens").doc(appAccountToken.toLowerCase()).get()
    const uid = token.get("uid")
    if (typeof uid === "string") return uid
  }
  return null
}

// ---------------------------------------------------------------------------
// Apple's record -> our subscription record
// ---------------------------------------------------------------------------

class StripeAlreadyActiveError extends Error {}

// Writes the Apple subscription onto the account. Never replaces an active
// Stripe subscription: the app doesn't offer an App Store purchase to anyone
// who already pays through Stripe, so if it happens anyway it is logged for a
// refund by hand instead of silently dropping the Stripe record.
async function saveAppleSubscription(
  uid: string,
  transaction: JWSTransactionDecodedPayload,
  state: AppleState,
  options: { currentPeriodEnd?: number } = {}
): Promise<void> {
  const tier = getTierFromAppleProductId(transaction.productId)
  if (!tier) throw new BadRequestError(`Unknown App Store product ${transaction.productId}`)
  const originalTransactionId = transaction.originalTransactionId
  if (!originalTransactionId) throw new BadRequestError("App Store record has no original transaction id")

  const ref = subscriptionRef(uid)
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref)
    const existing = snap.exists ? (snap.data() as SubscriptionDoc) : null
    const now = Date.now()
    const stripeIsActive =
      existing &&
      existing.billingSource !== "apple" &&
      existing.billingSource !== "free" &&
      Boolean(existing.stripeSubscriptionId) &&
      (existing.status === "active" || existing.status === "trialing" || existing.status === "past_due")
    if (stripeIsActive) throw new StripeAlreadyActiveError()
    // A newer Apple subscription on this account wins over an older one.
    if (
      existing?.billingSource === "apple" &&
      existing.appleOriginalTransactionId &&
      existing.appleOriginalTransactionId !== originalTransactionId &&
      (existing.status === "active" || existing.status === "trialing") &&
      state.status === "canceled"
    ) {
      return
    }
    const isPendingDeletion = existing?.pendingAccountDeletion === true
    const currentPeriodEnd = options.currentPeriodEnd ?? transaction.expiresDate
    tx.set(
      ref,
      stripUndefined({
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
        tier,
        status: state.status,
        billingSource: "apple" as const,
        appleOriginalTransactionId: originalTransactionId,
        appleEnvironment: transaction.environment,
        cancelAtPeriodEnd: state.cancelAtPeriodEnd,
        currentPeriodEnd,
        // A scheduled deletion follows the end of what they've paid for.
        ...(isPendingDeletion && currentPeriodEnd ? { scheduledDeletionAt: currentPeriodEnd } : {}),
        pendingCheckoutSessionId: FieldValue.delete(),
        pendingCheckoutUrl: FieldValue.delete(),
        pendingCheckoutExpiresAt: FieldValue.delete(),
        pendingCheckoutSource: FieldValue.delete(),
        pendingCheckoutTier: FieldValue.delete(),
        pendingCheckoutPromoCode: FieldValue.delete(),
      }),
      { merge: true }
    )
  })
}

// The launch deal is the App Store offer code (offer type 3). If
// APPLE_LAUNCH_DEAL_OFFER_ID is set, only that offer counts.
async function countLaunchDealIfRedeemed(transaction: JWSTransactionDecodedPayload, uid: string | null): Promise<void> {
  if (transaction.offerType !== OfferType.OFFER_CODE || !transaction.originalTransactionId) return
  const offerId = process.env.APPLE_LAUNCH_DEAL_OFFER_ID?.trim()
  if (offerId && transaction.offerIdentifier !== offerId) return
  const isNew = await recordAppleRedemption(transaction.originalTransactionId, uid)
  if (isNew) await closeLaunchDealIfFull(getStripe(), SLACK_SUPPORT_WEBHOOK_URL.value())
}

// ---------------------------------------------------------------------------
// From the app
// ---------------------------------------------------------------------------

const AppleSubscriptionBody = z.discriminatedUnion("action", [
  z.object({ action: z.literal("accountToken") }),
  z.object({ action: z.literal("startFree") }),
  z.object({ action: z.literal("sync"), transactions: z.array(z.string().min(20).max(20_000)).max(20) }),
])

export async function appleSubscriptionHandler(req: Request, res: Response): Promise<void> {
  if (req.method !== "POST") {
    res.status(405).json({ ok: false, error: "Method not allowed" })
    return
  }
  try {
    const uid = (req as any).user?.uid as string | undefined
    if (!uid) {
      res.status(401).json({ ok: false, error: "Unauthorized" })
      return
    }
    const body = AppleSubscriptionBody.parse(req.body)

    if (body.action === "accountToken") {
      res.status(200).json({ ok: true, accountToken: await getOrCreateAccountToken(uid) })
      return
    }

    if (body.action === "startFree") {
      // Essential is free, and Apple can't sell a $0 subscription, so on
      // iPhone it starts here without a purchase.
      const ref = subscriptionRef(uid)
      await db.runTransaction(async (tx) => {
        const snap = await tx.get(ref)
        const existing = snap.exists ? (snap.data() as SubscriptionDoc) : null
        if (existing && (existing.status === "active" || existing.status === "trialing" || existing.status === "past_due")) {
          return
        }
        const now = Date.now()
        tx.set(
          ref,
          {
            createdAt: existing?.createdAt ?? now,
            updatedAt: now,
            tier: "w2_basic",
            status: "active",
            billingSource: "free",
            cancelAtPeriodEnd: false,
          },
          { merge: true }
        )
      })
      res.status(200).json({ ok: true })
      return
    }

    // sync: the App Store records the app has for this Apple ID (a purchase
    // just made, a redeemed code, or "Restore purchases").
    const accountToken = await getOrCreateAccountToken(uid)
    const results: { originalTransactionId?: string; status: string }[] = []
    let linked = 0
    let belongsElsewhere = 0
    let stripeConflict = false

    // Newest first, so the current subscription is the one written last.
    const verified: JWSTransactionDecodedPayload[] = []
    for (const signed of body.transactions) {
      try {
        verified.push(await verifyAppleTransaction(signed))
      } catch (error) {
        console.warn("appleSubscription: record failed verification", error instanceof Error ? error.message : error)
      }
    }
    verified.sort((a, b) => (a.purchaseDate ?? 0) - (b.purchaseDate ?? 0))

    for (const transaction of verified) {
      const originalTransactionId = transaction.originalTransactionId
      if (!originalTransactionId || !getTierFromAppleProductId(transaction.productId)) continue
      // Bought from another 521 account on this phone: not this account's.
      if (transaction.appAccountToken && transaction.appAccountToken.toLowerCase() !== accountToken) {
        belongsElsewhere += 1
        continue
      }
      const linkRef = appleSubscriptionLinkRef(originalTransactionId)
      const linkOk = await db.runTransaction(async (tx) => {
        const link = await tx.get(linkRef)
        const linkedUid = link.get("uid")
        if (typeof linkedUid === "string" && linkedUid !== uid) return false
        if (!link.exists) tx.set(linkRef, { uid, linkedAt: Date.now() })
        return true
      })
      if (!linkOk) {
        belongsElsewhere += 1
        continue
      }
      try {
        await saveAppleSubscription(uid, transaction, stateFromTransaction(transaction))
        linked += 1
        results.push({ originalTransactionId, status: "saved" })
      } catch (error) {
        if (error instanceof StripeAlreadyActiveError) {
          stripeConflict = true
          console.error(
            `[apple-stripe-conflict] uid ${uid} bought App Store subscription ${originalTransactionId} while a Stripe subscription is active — refund one of them`
          )
          continue
        }
        throw error
      }
      await countLaunchDealIfRedeemed(transaction, uid).catch((error) => {
        console.error("appleSubscription: launch deal count failed", error instanceof Error ? error.message : error)
      })
    }

    res.status(200).json({ ok: true, linked, belongsElsewhere, stripeConflict, results })
  } catch (error) {
    sendHttpError(res, error, "appleSubscription")
  }
}

// ---------------------------------------------------------------------------
// From Apple's servers (App Store Server Notifications V2)
// ---------------------------------------------------------------------------

export async function appleNotificationsHandler(req: Request, res: Response): Promise<void> {
  if (req.method !== "POST") {
    res.status(405).send("Method not allowed")
    return
  }
  const signedPayload = (req.body as { signedPayload?: unknown })?.signedPayload
  if (typeof signedPayload !== "string") {
    res.status(400).send("Missing signedPayload")
    return
  }
  let notification
  try {
    notification = await verifyAppleNotification(signedPayload)
  } catch (error) {
    console.warn("appleNotifications: failed verification", error instanceof Error ? error.message : error)
    res.status(400).send("Invalid notification")
    return
  }

  try {
    const type = notification.notificationType
    const data = notification.data
    if (type === NotificationTypeV2.TEST || !data?.signedTransactionInfo) {
      console.log("appleNotifications: received", type)
      res.status(200).send("ok")
      return
    }
    const transaction = await verifyAppleTransaction(data.signedTransactionInfo)
    const renewal = data.signedRenewalInfo ? await verifyAppleRenewalInfo(data.signedRenewalInfo) : undefined
    const uid = await findUidForAppleSubscription(transaction.originalTransactionId, transaction.appAccountToken)

    if (type === NotificationTypeV2.OFFER_REDEEMED || transaction.offerType === OfferType.OFFER_CODE) {
      await countLaunchDealIfRedeemed(transaction, uid).catch((error) => {
        console.error("appleNotifications: launch deal count failed", error instanceof Error ? error.message : error)
      })
    }

    if (!uid) {
      // Usually a code redeemed in Apple's code box before the app synced
      // it; the next sync links it. Kept so nothing is lost meanwhile.
      if (transaction.originalTransactionId) {
        await db.collection("appleUnlinked").doc(transaction.originalTransactionId).set(
          { lastType: type ?? null, productId: transaction.productId ?? null, receivedAt: Date.now() },
          { merge: true }
        )
      }
      res.status(200).send("ok")
      return
    }
    if (transaction.originalTransactionId) {
      // Found through the account token: remember the link for later notices.
      await appleSubscriptionLinkRef(transaction.originalTransactionId).set({ uid }, { merge: true })
    }

    let state = stateFromTransaction(transaction, renewal)
    if (type === NotificationTypeV2.DID_FAIL_TO_RENEW && notification.subtype !== Subtype.GRACE_PERIOD) {
      state = { ...state, status: "past_due" }
    }
    if (
      type === NotificationTypeV2.EXPIRED ||
      type === NotificationTypeV2.GRACE_PERIOD_EXPIRED ||
      type === NotificationTypeV2.REVOKE ||
      type === NotificationTypeV2.REFUND
    ) {
      state = { ...state, status: "canceled" }
    }

    try {
      await saveAppleSubscription(uid, transaction, state, {
        currentPeriodEnd: renewal?.gracePeriodExpiresDate ?? transaction.expiresDate,
      })
    } catch (error) {
      if (error instanceof StripeAlreadyActiveError) {
        console.error(
          `[apple-stripe-conflict] uid ${uid}: App Store notice ${type} for ${transaction.originalTransactionId} while a Stripe subscription is active`
        )
        res.status(200).send("ok")
        return
      }
      throw error
    }

    // An account scheduled for deletion goes once its subscription ends.
    if (state.status === "canceled") {
      const snap = await subscriptionRef(uid).get()
      if (snap.get("pendingAccountDeletion") === true) await purgeUserData(uid)
    }
    res.status(200).send("ok")
  } catch (error) {
    // A 500 makes Apple retry the notice later.
    console.error("appleNotifications: failed", error instanceof Error ? error.message : error)
    res.status(500).send("error")
  }
}
