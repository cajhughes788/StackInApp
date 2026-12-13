import type { Request, Response } from "express"
import Stripe from "stripe"
import type { SubscriptionDoc } from "@shared/contracts/subscription"
import { db } from "../admin"
import { sendHttpError } from "../lib/httpErrors"
import { STRIPE_SECRET_KEY } from "../secrets"

// Stripe's own billing page for a Stripe subscriber: change card, see
// receipts, cancel. App Store subscribers manage theirs in Apple's settings
// instead (the Account page opens those), and Essential started on iPhone
// has nothing to manage.
const RETURN_URL = "https://app.the521app.com/app/account"

export async function createBillingPortalSessionHandler(req: Request, res: Response): Promise<void> {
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
    const snap = await db.collection("users").doc(uid).collection("subscription").doc("current").get()
    const subscription = snap.exists ? (snap.data() as SubscriptionDoc) : null
    if (!subscription?.stripeCustomerId || subscription.billingSource === "apple" || subscription.billingSource === "free") {
      res.status(409).json({ ok: false, error: "This account isn't billed through Stripe." })
      return
    }
    const stripe = new Stripe(STRIPE_SECRET_KEY.value())
    const session = await stripe.billingPortal.sessions.create({
      customer: subscription.stripeCustomerId,
      return_url: RETURN_URL,
    })
    res.status(200).json({ ok: true, url: session.url })
  } catch (error) {
    sendHttpError(res, error, "createBillingPortalSession")
  }
}
