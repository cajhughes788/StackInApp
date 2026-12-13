/**
 * Unified API entry point — Firebase Functions v2.
 *
 * ARCHITECTURE NOTE — dynamic handler imports
 * -------------------------------------------
 * Every handler is loaded via a dynamic import() inside its request wrapper,
 * NOT at the top of this file.  This is the critical pattern that keeps cold
 * starts fast.
 *
 * When any function cold-starts, Firebase evaluates this module.  With static
 * top-level imports, that evaluation used to load Stripe, SendGrid, AWS crypto,
 * and all 43 route trees — adding 4–8 s to every cold start regardless of
 * which function was invoked.
 *
 * With dynamic imports, module evaluation only touches:
 *   • withCorsAuth  (cors + firebase-admin/auth — unavoidable for auth)
 *   • secrets.ts    (defineSecret descriptors only — zero heavy deps)
 *   • onRequest     (firebase-functions/v2/https — small)
 *
 * The actual route module (and its heavy transitive deps like Stripe) is loaded
 * the first time a real request arrives at that specific function.  Node caches
 * it after that, so only the very first request per instance pays the ~100 ms
 * dynamic-import cost.  Every cold start is now ~1–2 s instead of 4–8 s.
 *
 * Rules for adding new routes:
 *   1. Add secrets to src/secrets.ts, not to the route file's exports.
 *   2. Use the dynamic-import pattern below — never add a top-level import.
 *   3. If the route needs secrets at runtime, pass them in the options object.
 */

import { onRequest } from "firebase-functions/v2/https"
import { withCorsAuth } from "./middleware/withCorsAuth"
import * as SECRETS from "./secrets"

// Referenced by deleteUserData below (account deletion revokes any linked
// Plaid items) as well as the Plaid routes further down this file.
const PLAID_SECRETS = [SECRETS.PLAID_CLIENT_ID, SECRETS.PLAID_SECRET, SECRETS.PLAID_ENV, SECRETS.PLAID_TOKEN_ENCRYPTION_KEY]
// Routes that run a transaction sync, which can ask Claude for a category
// (see services/aiCategorySuggestion.ts).
const PLAID_SYNC_SECRETS = [...PLAID_SECRETS, SECRETS.ANTHROPIC_API_KEY]

// ---------------------------------------------------------------------------
// Public routes (no auth)
// ---------------------------------------------------------------------------

export const signup = withCorsAuth(
  async (req, res) => {
    if (req.method !== "POST") {
      res.status(405).json({ ok: false, error: "Method not allowed" })
      return
    }
    const { signupHandler } = await import("./routes/signup.js")
    await signupHandler(req, res)
  },
  false
)

export const stripeWebhook = onRequest(
  // Slack: the launch deal's "50 reached" message (billing/launchDeal.ts).
  { secrets: [SECRETS.STRIPE_SECRET_KEY, SECRETS.STRIPE_WEBHOOK_SECRET, SECRETS.SLACK_SUPPORT_WEBHOOK_URL] },
  async (req, res) => {
    const { stripeWebhookHandler } = await import("./routes/stripeWebhook.js")
    await stripeWebhookHandler(req as any, res as any)
  }
)

// ---------------------------------------------------------------------------
// Workspace
// ---------------------------------------------------------------------------

export const createWorkspace = withCorsAuth(async (req, res) => {
  const { createWorkspaceHandler } = await import("./routes/createWorkspace.js")
  await createWorkspaceHandler(req, res)
})

export const updateWorkspace = withCorsAuth(async (req, res) => {
  const { updateWorkspaceHandler } = await import("./routes/updateWorkspace.js")
  await updateWorkspaceHandler(req, res)
})

// Stripe key: deleting a workspace also removes its Connect account.
export const deleteWorkspace = withCorsAuth(
  async (req, res) => {
    const { deleteWorkspaceHandler } = await import("./routes/deleteWorkspace.js")
    await deleteWorkspaceHandler(req, res)
  },
  true,
  { secrets: [SECRETS.STRIPE_SECRET_KEY] }
)

// ---------------------------------------------------------------------------
// Entries
// ---------------------------------------------------------------------------

export const createEntry = withCorsAuth(async (req, res) => {
  const { createEntryHandler } = await import("./routes/createEntry.js")
  await createEntryHandler(req, res)
})

export const editEntry = withCorsAuth(async (req, res) => {
  const { editEntryHandler } = await import("./routes/editEntry.js")
  await editEntryHandler(req, res)
})

export const deleteEntry = withCorsAuth(async (req, res) => {
  const { deleteEntryHandler } = await import("./routes/deleteEntry.js")
  await deleteEntryHandler(req, res)
})

export const getEntries = withCorsAuth(async (req, res) => {
  const { getEntriesHandler } = await import("./routes/getEntries.js")
  await getEntriesHandler(req, res)
})

// ---------------------------------------------------------------------------
// Expenses
// ---------------------------------------------------------------------------

export const createExpense = withCorsAuth(async (req, res) => {
  const { createExpenseHandler } = await import("./routes/createExpense.js")
  await createExpenseHandler(req, res)
})

export const editExpense = withCorsAuth(async (req, res) => {
  const { editExpenseHandler } = await import("./routes/editExpense.js")
  await editExpenseHandler(req, res)
})

export const deleteExpense = withCorsAuth(async (req, res) => {
  const { deleteExpenseHandler } = await import("./routes/deleteExpense.js")
  await deleteExpenseHandler(req, res)
})

export const getExpenses = withCorsAuth(async (req, res) => {
  const { getExpensesHandler } = await import("./routes/getExpenses.js")
  await getExpensesHandler(req, res)
})

// ---------------------------------------------------------------------------
// Recurring Rules
// ---------------------------------------------------------------------------

export const createRecurringRule = withCorsAuth(async (req, res) => {
  const { createRecurringRuleHandler } = await import("./routes/createRecurringRule.js")
  await createRecurringRuleHandler(req, res)
})

export const editRecurringRule = withCorsAuth(async (req, res) => {
  const { editRecurringRuleHandler } = await import("./routes/editRecurringRule.js")
  await editRecurringRuleHandler(req, res)
})

export const deleteRecurringRule = withCorsAuth(async (req, res) => {
  const { deleteRecurringRuleHandler } = await import("./routes/deleteRecurringRule.js")
  await deleteRecurringRuleHandler(req, res)
})

export const getRecurringRules = withCorsAuth(async (req, res) => {
  const { getRecurringRulesHandler } = await import("./routes/getRecurringRules.js")
  await getRecurringRulesHandler(req, res)
})

// ---------------------------------------------------------------------------
// Invoices
// ---------------------------------------------------------------------------

export const getInvoices = withCorsAuth(async (req, res) => {
  const { getInvoicesHandler } = await import("./routes/getInvoices.js")
  await getInvoicesHandler(req, res)
})

export const createInvoice = withCorsAuth(async (req, res) => {
  const { createInvoiceHandler } = await import("./routes/createInvoice.js")
  await createInvoiceHandler(req, res)
})

// A one-line invoice made and shared at the counter, paid by QR code.
export const createQuickCharge = withCorsAuth(async (req, res) => {
  const { createQuickChargeHandler } = await import("./routes/createQuickCharge.js")
  await createQuickChargeHandler(req, res)
})

// Stripe key: changing the total or voiding closes the client's open Checkout.
export const editInvoice = withCorsAuth(
  async (req, res) => {
    const { editInvoiceHandler } = await import("./routes/editInvoice.js")
    await editInvoiceHandler(req, res)
  },
  true,
  { secrets: [SECRETS.STRIPE_SECRET_KEY] }
)

export const deleteInvoice = withCorsAuth(async (req, res) => {
  const { deleteInvoiceHandler } = await import("./routes/deleteInvoice.js")
  await deleteInvoiceHandler(req, res)
})

// Stripe key: void/refund/total changes touch Stripe. SendGrid: "email" sends
// the client the invoice.
export const updateInvoiceStatus = withCorsAuth(
  async (req, res) => {
    const { updateInvoiceStatusHandler } = await import("./routes/updateInvoiceStatus.js")
    await updateInvoiceStatusHandler(req, res)
  },
  true,
  { secrets: [SECRETS.STRIPE_SECRET_KEY, SECRETS.SENDGRID_API_KEY] }
)

// ---------------------------------------------------------------------------
// Repeating invoices (shared/schemas/invoiceSchedule.ts)
// ---------------------------------------------------------------------------

export const getInvoiceSchedules = withCorsAuth(async (req, res) => {
  const { getInvoiceSchedulesHandler } = await import("./routes/getInvoiceSchedules.js")
  await getInvoiceSchedulesHandler(req, res)
})

// Start one from an invoice (POST); edit, pause, resume or stop it (PATCH).
export const saveInvoiceSchedule = withCorsAuth(async (req, res) => {
  const { saveInvoiceScheduleHandler } = await import("./routes/saveInvoiceSchedule.js")
  await saveInvoiceScheduleHandler(req, res)
})

// ---------------------------------------------------------------------------
// Quotes (shared/schemas/quote.ts)
// ---------------------------------------------------------------------------

export const getQuotes = withCorsAuth(async (req, res) => {
  const { getQuotesHandler } = await import("./routes/getQuotes.js")
  await getQuotesHandler(req, res)
})

// Create (POST), edit (PATCH) and delete a draft (DELETE).
export const saveQuote = withCorsAuth(async (req, res) => {
  const { saveQuoteHandler } = await import("./routes/saveQuote.js")
  await saveQuoteHandler(req, res)
})

// Share, withdraw, and email (SendGrid) a quote.
export const updateQuoteStatus = withCorsAuth(
  async (req, res) => {
    const { updateQuoteStatusHandler } = await import("./routes/updateQuoteStatus.js")
    await updateQuoteStatusHandler(req, res)
  },
  true,
  { secrets: [SECRETS.SENDGRID_API_KEY] }
)

// Bare onRequest: the public page behind a shared quote link, where the
// client accepts or declines. Hosting rewrites /q/** here.
export const publicQuote = onRequest(async (req, res) => {
  const { publicQuoteHandler } = await import("./routes/publicQuote.js")
  await publicQuoteHandler(req as any, res as any)
})

// ---------------------------------------------------------------------------
// Clients (shared/schemas/client.ts)
// ---------------------------------------------------------------------------

export const getClients = withCorsAuth(async (req, res) => {
  const { getClientsHandler } = await import("./routes/getClients.js")
  await getClientsHandler(req, res)
})

export const saveClient = withCorsAuth(async (req, res) => {
  const { saveClientHandler } = await import("./routes/saveClient.js")
  await saveClientHandler(req, res)
})

export const mergeClients = withCorsAuth(async (req, res) => {
  const { mergeClientsHandler } = await import("./routes/mergeClients.js")
  await mergeClientsHandler(req, res)
})

export const saveInvoiceSettings = withCorsAuth(async (req, res) => {
  const { saveInvoiceSettingsHandler } = await import("./routes/saveInvoiceSettings.js")
  await saveInvoiceSettingsHandler(req, res)
})

export const getBookingSettings = withCorsAuth(async (req, res) => {
  const { getBookingSettingsHandler } = await import("./routes/getBookingSettings.js")
  await getBookingSettingsHandler(req, res)
})

export const saveBookingSettings = withCorsAuth(async (req, res) => {
  const { saveBookingSettingsHandler } = await import("./routes/saveBookingSettings.js")
  await saveBookingSettingsHandler(req, res)
})

export const getAppointments = withCorsAuth(async (req, res) => {
  const { getAppointmentsHandler } = await import("./routes/getAppointments.js")
  await getAppointmentsHandler(req, res)
})

// SendGrid: booking emails the client their link.
export const createAppointment = withCorsAuth(
  async (req, res) => {
    const { createAppointmentHandler } = await import("./routes/createAppointment.js")
    await createAppointmentHandler(req, res)
  },
  true,
  { secrets: [SECRETS.SENDGRID_API_KEY] }
)

// Stripe key: canceling refunds a deposit paid by card. SendGrid: canceling
// and Resend email the client.
export const updateAppointment = withCorsAuth(
  async (req, res) => {
    const { updateAppointmentHandler } = await import("./routes/updateAppointment.js")
    await updateAppointmentHandler(req, res)
  },
  true,
  { secrets: [SECRETS.STRIPE_SECRET_KEY, SECRETS.SENDGRID_API_KEY] }
)

export const updatePaymentAccount = withCorsAuth(
  async (req, res) => {
    const { updatePaymentAccountHandler } = await import("./routes/updatePaymentAccount.js")
    await updatePaymentAccountHandler(req, res)
  },
  true,
  { secrets: [SECRETS.STRIPE_SECRET_KEY] }
)

// Bare onRequest like stripeWebhook: signature checks need the raw body.
export const stripeConnectWebhook = onRequest(
  { secrets: [SECRETS.STRIPE_SECRET_KEY, SECRETS.STRIPE_CONNECT_WEBHOOK_SECRET, SECRETS.SENDGRID_API_KEY] },
  async (req, res) => {
    const { stripeConnectWebhookHandler } = await import("./routes/stripeConnectWebhook.js")
    await stripeConnectWebhookHandler(req as any, res as any)
  }
)

// Bare onRequest: the public page behind a shared invoice link — no sign-in
// (firebase.json rewrites /i/** here).
// Stripe key: the Pay button checks the workspace's account and opens Checkout.
export const publicInvoice = onRequest({ secrets: [SECRETS.STRIPE_SECRET_KEY] }, async (req, res) => {
  const { publicInvoiceHandler } = await import("./routes/publicInvoice.js")
  await publicInvoiceHandler(req as any, res as any)
})

// Public, unauthenticated: the client's appointment page and its Confirm /
// Can't make it answer (firebase.json rewrites /b/** here).
// Stripe key: the client pays a deposit, or cancels and gets it back.
export const publicAppointment = onRequest({ secrets: [SECRETS.STRIPE_SECRET_KEY] }, async (req, res) => {
  const { publicAppointmentHandler } = await import("./routes/publicAppointment.js")
  await publicAppointmentHandler(req as any, res as any)
})

// The public booking page (step 4). Stripe key: a deposit is paid when booking.
// The owner's calendar sync link (Booking setup → Calendar sync).
export const calendarFeedLink = withCorsAuth(async (req, res) => {
  const { calendarFeedLinkHandler } = await import("./routes/calendarFeed.js")
  await calendarFeedLinkHandler(req, res)
})

// The owner's busy calendars (Booking setup → Calendar sync → Block busy times).
export const busyCalendars = withCorsAuth(async (req, res) => {
  const { busyCalendarsHandler } = await import("./routes/busyCalendars.js")
  await busyCalendarsHandler(req, res)
})

// Public, unauthenticated: /cal/{token}.ics, read by calendar apps.
export const calendarFeed = onRequest(async (req, res) => {
  const { calendarFeedHandler } = await import("./routes/calendarFeed.js")
  await calendarFeedHandler(req as any, res as any)
})

// maxInstances caps what a flood of requests can cost.
export const publicBooking = onRequest({ secrets: [SECRETS.STRIPE_SECRET_KEY, SECRETS.SENDGRID_API_KEY, SECRETS.BOOKING_FORM_SECRET], maxInstances: 10 }, async (req, res) => {
  const { publicBookingHandler } = await import("./routes/publicBooking.js")
  await publicBookingHandler(req as any, res as any)
})

// ---------------------------------------------------------------------------
// Import batches
// ---------------------------------------------------------------------------

export const createImportBatch = withCorsAuth(async (req, res) => {
  const { createImportBatchHandler } = await import("./routes/createImportBatch.js")
  await createImportBatchHandler(req, res)
})

export const getImportBatches = withCorsAuth(async (req, res) => {
  const { getImportBatchesHandler } = await import("./routes/getImportBatches.js")
  await getImportBatchesHandler(req, res)
})

export const getImportItems = withCorsAuth(async (req, res) => {
  const { getImportItemsHandler } = await import("./routes/getImportItems.js")
  await getImportItemsHandler(req, res)
})

export const updateImportItem = withCorsAuth(async (req, res) => {
  const { updateImportItemHandler } = await import("./routes/updateImportItem.js")
  await updateImportItemHandler(req, res)
})

// ---------------------------------------------------------------------------
// Receipt assets
// ---------------------------------------------------------------------------

export const createReceiptAsset = withCorsAuth(async (req, res) => {
  const { createReceiptAssetHandler } = await import("./routes/createReceiptAsset.js")
  await createReceiptAssetHandler(req, res)
})


export const getReceiptAsset = withCorsAuth(async (req, res) => {
  const { getReceiptAssetHandler } = await import("./routes/getReceiptAsset.js")
  await getReceiptAssetHandler(req, res)
})

export const deleteReceiptAsset = withCorsAuth(async (req, res) => {
  const { deleteReceiptAssetHandler } = await import("./routes/deleteReceiptAsset.js")
  await deleteReceiptAssetHandler(req, res)
})

export const updateReceiptAssetUploadStatus = withCorsAuth(async (req, res) => {
  const { updateReceiptAssetUploadStatusHandler } = await import("./routes/updateReceiptAssetUploadStatus.js")
  await updateReceiptAssetUploadStatusHandler(req, res)
})

// ---------------------------------------------------------------------------
// Receipt analysis
// The client sends the compressed image (~4.5 MB) as base64 in the request
// body so the backend receives bytes directly and passes them straight to
// Textract without a GCS round-trip.
// timeoutSeconds: 60 gives the full 30 s client timeout plus 30 s of headroom
// for slow uploads or Textract variance before the function is force-killed.
// ---------------------------------------------------------------------------

export const analyzeReceipt = withCorsAuth(
  async (req, res) => {
    const { analyzeReceiptHandler } = await import("./routes/analyzeReceipt.js")
    await analyzeReceiptHandler(req, res)
  },
  true,
  {
    timeoutSeconds: 60,
    secrets: [
      SECRETS.AWS_TEXTRACT_ACCESS_KEY_ID,
      SECRETS.AWS_TEXTRACT_SECRET_ACCESS_KEY,
      SECRETS.AWS_TEXTRACT_REGION,
    ],
  }
)


// ---------------------------------------------------------------------------
// Receipt drafts
// ---------------------------------------------------------------------------

export const createReceiptDraft = withCorsAuth(async (req, res) => {
  const { createReceiptDraftHandler } = await import("./routes/createReceiptDraft.js")
  await createReceiptDraftHandler(req, res)
})

export const getReceiptDrafts = withCorsAuth(async (req, res) => {
  const { getReceiptDraftsHandler } = await import("./routes/getReceiptDrafts.js")
  await getReceiptDraftsHandler(req, res)
})

export const updateReceiptDraft = withCorsAuth(async (req, res) => {
  const { updateReceiptDraftHandler } = await import("./routes/updateReceiptDraft.js")
  await updateReceiptDraftHandler(req, res)
})

export const commitReceiptDraft = withCorsAuth(async (req, res) => {
  const { commitReceiptDraftHandler } = await import("./routes/commitReceiptDraft.js")
  await commitReceiptDraftHandler(req, res)
})

// ---------------------------------------------------------------------------
// Expense duplicate detection
// ---------------------------------------------------------------------------

export const checkDuplicateExpense = withCorsAuth(async (req, res) => {
  const { checkDuplicateExpenseHandler } = await import("./routes/checkDuplicateExpense.js")
  await checkDuplicateExpenseHandler(req, res)
})

// ---------------------------------------------------------------------------
// Payments (Stripe)
// ---------------------------------------------------------------------------

// App Store subscriptions bought in the iPhone app (routes/appleSubscription.ts).
// Stripe + Slack: a redeemed launch-deal code can close the deal at 50.
export const appleSubscription = withCorsAuth(
  async (req, res) => {
    const { appleSubscriptionHandler } = await import("./routes/appleSubscription.js")
    await appleSubscriptionHandler(req, res)
  },
  true,
  { secrets: [SECRETS.STRIPE_SECRET_KEY, SECRETS.SLACK_SUPPORT_WEBHOOK_URL] }
)

// Bare onRequest: Apple's servers post signed notices here (renewals,
// cancellations, refunds, redeemed codes). The signature is the check.
// Set as the Production and Sandbox Server Notification URL (Version 2) in
// App Store Connect → App Information.
export const appleNotifications = onRequest(
  { secrets: [SECRETS.STRIPE_SECRET_KEY, SECRETS.SLACK_SUPPORT_WEBHOOK_URL] },
  async (req, res) => {
    const { appleNotificationsHandler } = await import("./routes/appleSubscription.js")
    await appleNotificationsHandler(req as any, res as any)
  }
)

// Stripe's billing page, where web subscribers change their card or cancel.
export const createBillingPortalSession = withCorsAuth(
  async (req, res) => {
    const { createBillingPortalSessionHandler } = await import("./routes/createBillingPortalSession.js")
    await createBillingPortalSessionHandler(req, res)
  },
  true,
  { secrets: [SECRETS.STRIPE_SECRET_KEY] }
)

export const createCheckoutSession = withCorsAuth(
  async (req, res) => {
    const { createCheckoutSessionHandler } = await import("./routes/createCheckoutSession.js")
    await createCheckoutSessionHandler(req, res)
  },
  true,
  {
    secrets: [SECRETS.STRIPE_SECRET_KEY],
    warmUp: async () => {
      const { warmUpCheckout } = await import("./routes/createCheckoutSession.js")
      await warmUpCheckout()
    },
  }
)

export const getSubscription = withCorsAuth(async (req, res) => {
  const { getSubscriptionHandler } = await import("./routes/getSubscription.js")
  await getSubscriptionHandler(req, res)
})

export const requestAccountDeletion = withCorsAuth(
  async (req, res) => {
    const { requestAccountDeletionHandler } = await import("./routes/requestAccountDeletion.js")
    await requestAccountDeletionHandler(req, res)
  },
  true,
  { secrets: [SECRETS.STRIPE_SECRET_KEY] }
)

export const cancelAccountDeletionRequest = withCorsAuth(
  async (req, res) => {
    const { cancelAccountDeletionRequestHandler } = await import(
      "./routes/cancelAccountDeletionRequest.js"
    )
    await cancelAccountDeletionRequestHandler(req, res)
  },
  true,
  { secrets: [SECRETS.STRIPE_SECRET_KEY] }
)

// ---------------------------------------------------------------------------
// Pay stubs
// ---------------------------------------------------------------------------

export const getPayStubs = withCorsAuth(async (req, res) => {
  const { getPayStubsHandler } = await import("./routes/getPayStubs.js")
  await getPayStubsHandler(req, res)
})

export const generatePayStub = withCorsAuth(async (req, res) => {
  const { generatePayStubHandler } = await import("./routes/generatePayStub.js")
  await generatePayStubHandler(req, res)
})

export const generateCurrentPayStub = withCorsAuth(async (req, res) => {
  const { generateCurrentPayStubHandler } = await import("./routes/generateCurrentPayStub.js")
  await generateCurrentPayStubHandler(req, res)
})

// ---------------------------------------------------------------------------
// Profit & loss
// ---------------------------------------------------------------------------

export const getProfitLossStatements = withCorsAuth(async (req, res) => {
  const { getProfitLossStatementsHandler } = await import("./routes/getProfitLossStatements.js")
  await getProfitLossStatementsHandler(req, res)
})

export const getProfitLossInsights = withCorsAuth(async (req, res) => {
  const { getProfitLossInsightsHandler } = await import("./routes/getProfitLossInsights.js")
  await getProfitLossInsightsHandler(req, res)
})

// One month's income across all of the user's workspaces (Home "All income").
export const getAllIncomeSummary = withCorsAuth(async (req, res) => {
  const { getAllIncomeSummaryHandler } = await import("./routes/getAllIncomeSummary.js")
  await getAllIncomeSummaryHandler(req, res)
})

// Self-employed quarterly tax estimate (Home "Taxes" card).
export const getTaxEstimate = withCorsAuth(async (req, res) => {
  const { getTaxEstimateHandler } = await import("./routes/getTaxEstimate.js")
  await getTaxEstimateHandler(req, res)
})

export const saveTaxEstimateProfile = withCorsAuth(async (req, res) => {
  const { saveTaxEstimateProfileHandler } = await import("./routes/saveTaxEstimateProfile.js")
  await saveTaxEstimateProfileHandler(req, res)
})

export const saveTaxPayment = withCorsAuth(async (req, res) => {
  const { saveTaxPaymentHandler } = await import("./routes/saveTaxPayment.js")
  await saveTaxPaymentHandler(req, res)
})

export const deleteTaxPayment = withCorsAuth(async (req, res) => {
  const { deleteTaxPaymentHandler } = await import("./routes/deleteTaxPayment.js")
  await deleteTaxPaymentHandler(req, res)
})

// Tax-time package: reads every receipt file, so more memory and time.
export const taxPackage = withCorsAuth(
  async (req, res) => {
    const { taxPackageHandler } = await import("./routes/taxPackage.js")
    await taxPackageHandler(req, res)
  },
  true,
  { memory: "1GiB", timeoutSeconds: 300 }
)

export const generateProfitLossStatement = withCorsAuth(async (req, res) => {
  const { generateProfitLossStatementHandler } = await import(
    "./routes/generateProfitLossStatement.js"
  )
  await generateProfitLossStatementHandler(req, res)
})

// ---------------------------------------------------------------------------
// Settings & tax profile
// ---------------------------------------------------------------------------

export const getSettings = withCorsAuth(async (req, res) => {
  const { getSettingsHandler } = await import("./routes/getSettings.js")
  await getSettingsHandler(req, res)
})

export const saveSettings = withCorsAuth(async (req, res) => {
  const { saveSettingsHandler } = await import("./routes/saveSettings.js")
  await saveSettingsHandler(req, res)
})

export const getTaxProfile = withCorsAuth(async (req, res) => {
  const { getTaxProfileHandler } = await import("./routes/getTaxProfile.js")
  await getTaxProfileHandler(req, res)
})

export const saveTaxProfile = withCorsAuth(async (req, res) => {
  const { saveTaxProfileHandler } = await import("./routes/saveTaxProfile.js")
  await saveTaxProfileHandler(req, res)
})

// ---------------------------------------------------------------------------
// Account & bootstrap
// ---------------------------------------------------------------------------

export const deleteUserData = withCorsAuth(
  async (req, res) => {
    const { deleteUserDataHandler } = await import("./routes/deleteUserData.js")
    await deleteUserDataHandler(req, res)
  },
  true,
  { secrets: [...PLAID_SECRETS, SECRETS.STRIPE_SECRET_KEY] }
)

export const getAppBootstrap = withCorsAuth(async (req, res) => {
  const { getAppBootstrapHandler } = await import("./routes/getAppBootstrap.js")
  await getAppBootstrapHandler(req, res)
})

export const submitSupportReport = withCorsAuth(async (req, res) => {
  const { submitSupportReportHandler } = await import("./routes/submitSupportReport.js")
  await submitSupportReportHandler(req, res)
})

// Voice entry: turns what someone said into Add entry form fields
// (routes/parseVoiceEntry.ts). Saves nothing. Claude key for the parse;
// maxInstances caps what a flood of requests can cost.
export const parseVoiceEntry = withCorsAuth(
  async (req, res) => {
    const { parseVoiceEntryHandler } = await import("./routes/parseVoiceEntry.js")
    await parseVoiceEntryHandler(req, res)
  },
  true,
  {
    secrets: [SECRETS.ANTHROPIC_API_KEY],
    maxInstances: 10,
    // The app wakes this when the mic opens, so the reply isn't slowed by
    // loading the route while the person waits.
    warmUp: async () => {
      await import("./routes/parseVoiceEntry.js")
    },
  }
)

// Failure notes from the app (see routes/logClientFailure.ts). Signing in is
// optional because a broken sign-in can be the failure being reported;
// maxInstances caps what a flood of notes can cost.
export const logClientFailure = withCorsAuth(
  async (req, res) => {
    const { logClientFailureHandler } = await import("./routes/logClientFailure.js")
    await logClientFailureHandler(req, res)
  },
  false,
  { maxInstances: 5 }
)

// ---------------------------------------------------------------------------
// Plaid bank integration
// ---------------------------------------------------------------------------

export const createPlaidLinkToken = withCorsAuth(
  async (req, res) => {
    const { createPlaidLinkTokenHandler } = await import("./routes/createPlaidLinkToken.js")
    await createPlaidLinkTokenHandler(req, res)
  },
  true,
  { secrets: PLAID_SECRETS }
)

export const createPlaidUpdateLinkToken = withCorsAuth(
  async (req, res) => {
    const { createPlaidUpdateLinkTokenHandler } = await import("./routes/createPlaidUpdateLinkToken.js")
    await createPlaidUpdateLinkTokenHandler(req, res)
  },
  true,
  { secrets: PLAID_SECRETS }
)

export const exchangePlaidPublicToken = withCorsAuth(
  async (req, res) => {
    const { exchangePlaidPublicTokenHandler } = await import("./routes/exchangePlaidPublicToken.js")
    await exchangePlaidPublicTokenHandler(req, res)
  },
  true,
  { secrets: PLAID_SECRETS }
)

export const unlinkPlaidItem = withCorsAuth(
  async (req, res) => {
    const { unlinkPlaidItemHandler } = await import("./routes/unlinkPlaidItem.js")
    await unlinkPlaidItemHandler(req, res)
  },
  true,
  { secrets: PLAID_SECRETS }
)

export const getPlaidItems = withCorsAuth(async (req, res) => {
  const { getPlaidItemsHandler } = await import("./routes/getPlaidItems.js")
  await getPlaidItemsHandler(req, res)
})

// Bulk historical backfill (see plaidService.importPlaidHistory) — not the
// same thing as a "sync now speeds up live detection" button. A multi-month
// pull can span several Plaid /transactions/sync pages, so this gets a
// longer timeout than the withCorsAuth default.
export const importPlaidHistory = withCorsAuth(
  async (req, res) => {
    const { importPlaidHistoryHandler } = await import("./routes/importPlaidHistory.js")
    await importPlaidHistoryHandler(req, res)
  },
  true,
  { secrets: PLAID_SYNC_SECRETS, timeoutSeconds: 300 }
)

export const getPlaidPendingTransactions = withCorsAuth(async (req, res) => {
  const { getPlaidPendingTransactionsHandler } = await import("./routes/getPlaidPendingTransactions.js")
  await getPlaidPendingTransactionsHandler(req, res)
})

export const confirmPlaidPendingTransaction = withCorsAuth(async (req, res) => {
  const { confirmPlaidPendingTransactionHandler } = await import("./routes/confirmPlaidPendingTransaction.js")
  await confirmPlaidPendingTransactionHandler(req, res)
})

export const updatePlaidAccountDefault = withCorsAuth(async (req, res) => {
  const { updatePlaidAccountDefaultHandler } = await import("./routes/updatePlaidAccountDefault.js")
  await updatePlaidAccountDefaultHandler(req, res)
})

export const linkPlaidMerchantToRecurringRule = withCorsAuth(async (req, res) => {
  const { linkPlaidMerchantToRecurringRuleHandler } = await import("./routes/linkPlaidMerchantToRecurringRule.js")
  await linkPlaidMerchantToRecurringRuleHandler(req, res)
})

export const getPlaidMerchantMemory = withCorsAuth(async (req, res) => {
  const { getPlaidMerchantMemoryHandler } = await import("./routes/getPlaidMerchantMemory.js")
  await getPlaidMerchantMemoryHandler(req, res)
})

export const updatePlaidMerchantMemory = withCorsAuth(async (req, res) => {
  const { updatePlaidMerchantMemoryHandler } = await import("./routes/updatePlaidMerchantMemory.js")
  await updatePlaidMerchantMemoryHandler(req, res)
})

export const resetPlaidMerchantMemory = withCorsAuth(async (req, res) => {
  const { resetPlaidMerchantMemoryHandler } = await import("./routes/resetPlaidMerchantMemory.js")
  await resetPlaidMerchantMemoryHandler(req, res)
})

export const getPlaidHiddenTransfers = withCorsAuth(async (req, res) => {
  const { getPlaidHiddenTransfersHandler } = await import("./routes/getPlaidHiddenTransfers.js")
  await getPlaidHiddenTransfersHandler(req, res)
})

export const restorePlaidHiddenTransfer = withCorsAuth(async (req, res) => {
  const { restorePlaidHiddenTransferHandler } = await import("./routes/restorePlaidHiddenTransfer.js")
  await restorePlaidHiddenTransferHandler(req, res)
})

// Bare onRequest like stripeWebhook — Plaid's signature verification needs
// the raw request body, which withCorsAuth's express.json() parsing would
// otherwise consume before the handler sees it.
export const plaidWebhook = onRequest(
  { secrets: PLAID_SYNC_SECRETS },
  async (req, res) => {
    const { plaidWebhookHandler } = await import("./routes/plaidWebhook.js")
    await plaidWebhookHandler(req as any, res as any)
  }
)

// ---------------------------------------------------------------------------
// Devices (push notifications)
// ---------------------------------------------------------------------------

export const registerDeviceToken = withCorsAuth(async (req, res) => {
  const { registerDeviceTokenHandler } = await import("./routes/registerDeviceToken.js")
  await registerDeviceTokenHandler(req, res)
})
