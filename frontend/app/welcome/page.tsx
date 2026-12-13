"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { useRouter } from "next/navigation"
import { Capacitor } from "@capacitor/core"

import AppLoader from "@/components/app-loader"
import StackInHeader from "@/components/stackin-header"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { useAccountAuthorityState } from "@/contexts/account-authority-context"
import { useToast } from "@/hooks/use-toast"
import { CENTERED_TOAST_VIEWPORT, Toaster } from "@/components/ui/toaster"
import { FieldError } from "@/components/ui/field-error"
import { API_ENDPOINTS, apiFetch, createWorkspaceAPI } from "@/lib/api"
import { wakeServer } from "@/lib/api/core/wake"
import { detectNativeSignupCountryEligibility } from "@/lib/mobile/nativeSignupEligibility"
import {
  buyAppStorePlan,
  describeAppStorePlan,
  isAppStoreBillingPlatform,
  listenForAppStoreRecords,
  loadAppStorePlans,
  presentAppStoreCodeRedemption,
  restoreAppStorePurchases,
  startFreeEssential,
  syncCurrentAppStoreEntitlements,
  type AppStoreProduct,
} from "@/lib/mobile/appStorePurchases"
import { LegalLink } from "@/components/legal-link"
import { useAuth } from "@/contexts/auth-context"
import { useWorkspaceStore } from "@/lib/stores/useWorkspaceStore"
import type { WorkspaceType } from "@shared/contracts/workspace"
import type { SubscriptionTier } from "@shared/contracts/subscription"

// Customer-facing plan names, matching app/app/account/page.tsx.
const PLAN_OPTIONS: { tier: SubscriptionTier; name: string; description: string }[] = [
  { tier: "w2_basic", name: "Essential", description: "For W-2 and hourly work" },
  { tier: "independent_basic", name: "Pro", description: "For independent and self-employed work" },
  { tier: "hybrid_plus", name: "Complete", description: "For both W-2 and self-employed work" },
]

function isWelcomeDeepLink(url: string): boolean {
  try {
    const parsed = new URL(url)
    return (
      parsed.host === "welcome" ||
      parsed.pathname === "/welcome" ||
      parsed.pathname.endsWith("/welcome")
    )
  } catch {
    return false
  }
}

export default function WelcomePage() {
  const router = useRouter()
  const { toast } = useToast()
  const { user, authLoading } = useAuth()
  const { authority, status: authorityStatus, refreshAccountAuthority } = useAccountAuthorityState()
  const workspaceState = useWorkspaceStore((s) => s.state)
  const addWorkspace = useWorkspaceStore((s) => s.addWorkspace)
  const isNativeApp = Capacitor.isNativePlatform()

  const [name, setName] = useState("")
  const [type, setType] = useState<WorkspaceType | null>(null)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [nameError, setNameError] = useState<string | null>(null)
  const [typeError, setTypeError] = useState<string | null>(null)
  const [requestedAddWorkspaceMode, setRequestedAddWorkspaceMode] = useState(false)
  const lastBillingRefreshAtRef = useRef(0)
  const [nativeCheckoutAllowed, setNativeCheckoutAllowed] = useState(false)
  const [selectedTier, setSelectedTier] = useState<SubscriptionTier | null>(null)
  const [openingCheckout, setOpeningCheckout] = useState(false)
  // Set once checkout has been opened in the browser; shows the "finished
  // checkout?" panel and makes returns to the app re-check access.
  const [awaitingCheckout, setAwaitingCheckout] = useState(false)
  const [checkingSubscription, setCheckingSubscription] = useState(false)
  // A check after checkout ran out of attempts without seeing the payment.
  const [paymentNotSeen, setPaymentNotSeen] = useState(false)

  useEffect(() => {
    setNativeCheckoutAllowed(isNativeApp && detectNativeSignupCountryEligibility())
  }, [isNativeApp])

  // On iPhone, plans are bought through the App Store
  // (lib/mobile/appStorePurchases.ts). Until the App Store has the plans (or
  // if it can't be reached), the plan screen falls back to Stripe checkout
  // in Safari, as before.
  const usesAppStore = isAppStoreBillingPlatform()
  const [appStorePlans, setAppStorePlans] = useState<Partial<Record<SubscriptionTier, AppStoreProduct>> | null>(null)
  const [appStoreStatus, setAppStoreStatus] = useState<"loading" | "ready" | "unavailable">(
    usesAppStore ? "loading" : "unavailable"
  )
  const [appleBusy, setAppleBusy] = useState<null | "buy" | "code" | "restore">(null)
  const appleMode = appStoreStatus === "ready"

  useEffect(() => {
    if (!usesAppStore) return
    let cancelled = false
    loadAppStorePlans()
      .then((plans) => {
        if (cancelled) return
        const hasPlans = Object.keys(plans).length > 0
        setAppStorePlans(plans)
        setAppStoreStatus(hasPlans ? "ready" : "unavailable")
      })
      .catch(() => {
        if (!cancelled) setAppStoreStatus("unavailable")
      })
    return () => {
      cancelled = true
    }
  }, [usesAppStore])

  const loadAccountAuthority = useCallback(
    async (options: { silent?: boolean; showActivatedToast?: boolean } = {}) => {
      if (!user) {
        return null
      }

      try {
        const refreshedAuthority = await refreshAccountAuthority({
          silent: options.silent,
        })

        return refreshedAuthority
      } catch (err: any) {
        // Refreshes on focus and resume fail quietly; the next one retries.
        if (options.silent) return null
        toast({
          title: isNativeApp ? "Access error" : "Subscription error",
          description:
            err?.message ||
            (isNativeApp
              ? "Unable to load account access information."
              : "Unable to load subscription information."),
          variant: "destructive",
        })
        return null
      }
    },
    [isNativeApp, refreshAccountAuthority, toast, user]
  )

  const checkForNewSubscription = useCallback(
    async (options: { attempts?: number; announce?: boolean } = {}) => {
      const attempts = options.attempts ?? 6
      setPaymentNotSeen(false)
      setCheckingSubscription(true)
      try {
        for (let attempt = 0; attempt < attempts; attempt += 1) {
          const refreshed = await loadAccountAuthority({ silent: true })
          if (refreshed?.isSubscriptionActive) {
            setAwaitingCheckout(false)
            return true
          }
          if (attempt < attempts - 1) {
            await new Promise((resolve) => setTimeout(resolve, 2000))
          }
        }
        // Shown as the "We haven't seen your payment yet" panel, not a toast.
        if (options.announce) {
          setPaymentNotSeen(true)
        }
        return false
      } finally {
        setCheckingSubscription(false)
      }
    },
    [loadAccountAuthority, toast]
  )

  const announceAppleSync = useCallback(
    (result: { linked: number; belongsElsewhere: number; stripeConflict: boolean }) => {
      if (result.stripeConflict) {
        toast({
          title: "You already have a 521 subscription",
          description: "This account is already billed on the web, so the App Store purchase wasn't added. Contact support and we'll refund one of them.",
          variant: "destructive",
        })
        return false
      }
      if (result.linked > 0) return true
      if (result.belongsElsewhere > 0) {
        toast({
          title: "Linked to another 521 account",
          description: "This Apple ID's subscription belongs to a different 521 account. Sign in with that account, or use another Apple ID.",
          variant: "destructive",
        })
      }
      return false
    },
    [toast]
  )

  // Purchases that arrive on their own: a code redeemed in Apple's code box,
  // a purchase a parent approves later. Each one is checked by the server.
  useEffect(() => {
    if (!appleMode || !user) return
    return listenForAppStoreRecords((result) => {
      if (announceAppleSync(result)) void checkForNewSubscription({ announce: true })
    })
  }, [announceAppleSync, appleMode, checkForNewSubscription, user])

  // Stripe sends the person back through app.the521app.com/checkout/return,
  // which opens stackin://checkout/return?result=success|cancel.
  useEffect(() => {
    if (!isNativeApp) return
    let remove: (() => void) | undefined
    let cancelled = false

    void (async () => {
      try {
        const { App } = await import("@capacitor/app")
        const handle = await App.addListener("appUrlOpen", (event) => {
          // Either the return page's stackin:// hand-off, or iOS opening the
          // return page's own address in the app (a universal link, listed in
          // public/.well-known/apple-app-site-association), which skips
          // Safari's "Open in 521?" prompt.
          if (
            !event.url.startsWith("stackin://checkout/return") &&
            !event.url.startsWith("https://app.the521app.com/checkout/return")
          ) return
          const result = new URL(event.url).searchParams.get("result")
          if (result === "success") {
            setAwaitingCheckout(true)
            void checkForNewSubscription({ announce: true })
          } else {
            toast({
              title: "Checkout canceled",
              description: "No charge was made. Pick a plan whenever you're ready.",
            })
          }
        })
        if (cancelled) handle.remove()
        else remove = () => handle.remove()
      } catch {
        // @capacitor/app is always present in the native build.
      }
    })()

    return () => {
      cancelled = true
      remove?.()
    }
  }, [checkForNewSubscription, isNativeApp, toast])

  useEffect(() => {
    if (typeof window === "undefined") return

    const params = new URLSearchParams(window.location.search)
    setRequestedAddWorkspaceMode(params.get("mode") === "add-workspace")

    if (isNativeApp) {
      return
    }

    const checkoutStatus = params.get("checkout")
    const billingReturn = params.get("billing_return")
    if (checkoutStatus === "success" || billingReturn === "1") {
      void loadAccountAuthority({ showActivatedToast: checkoutStatus === "success" })
    }
  }, [isNativeApp, loadAccountAuthority])

  useEffect(() => {
    if (typeof window === "undefined") return

    const refreshIfNeeded = () => {
      const now = Date.now()
      if (now - lastBillingRefreshAtRef.current < 5000) return
      lastBillingRefreshAtRef.current = now
      void loadAccountAuthority({ silent: true })
    }

    const onFocus = () => {
      refreshIfNeeded()
    }

    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        refreshIfNeeded()
      }
    }

    window.addEventListener("focus", onFocus)
    document.addEventListener("visibilitychange", onVisibilityChange)

    let removeResume: (() => void) | undefined

    const setupNativeListeners = async () => {
      try {
        const { App } = await import("@capacitor/app")

        const resumeListener = await App.addListener("resume", () => {
          refreshIfNeeded()
        })
        removeResume = () => resumeListener.remove()
      } catch {
        // Native listeners are optional in the browser.
      }
    }

    if (Capacitor.isNativePlatform()) {
      void setupNativeListeners()
    }

    return () => {
      window.removeEventListener("focus", onFocus)
      document.removeEventListener("visibilitychange", onVisibilityChange)
      removeResume?.()
    }
  }, [loadAccountAuthority, router])

  const handleOpenCheckout = async () => {
    // The button stays disabled until a plan is picked.
    if (!selectedTier) return

    try {
      setOpeningCheckout(true)
      const result = await apiFetch<{ ok: boolean; url?: string; error?: string }>(
        API_ENDPOINTS.subscription.createCheckoutSession,
        {
          // A cold start plus three Stripe calls can run past the 12s default.
          timeout: 30_000,
          method: "POST",
          body: JSON.stringify({ tier: selectedTier, source: "ios-app" }),
        }
      )
      if (!result?.url) {
        throw new Error(result?.error || "Checkout is unavailable right now.")
      }
      // Purchases link out to the default browser (US storefront external
      // purchase link). Capacitor hands top-level navigations to external
      // hosts to UIApplication.open, which launches Safari. The resume
      // listener above refreshes access when the person comes back.
      setAwaitingCheckout(true)
      window.location.href = result.url
    } catch (err: any) {
      toast({
        title: "Couldn't open checkout",
        description: err?.message || "Please try again.",
        variant: "destructive",
      })
    } finally {
      setOpeningCheckout(false)
    }
  }

  const allowedWorkspaceTypes = authority?.allowedWorkspaceTypes ?? []

  const hasExistingWorkspace = workspaceState.status === "ready"
  const isAddWorkspaceMode = requestedAddWorkspaceMode || hasExistingWorkspace
  const currentWorkspaceCount =
    workspaceState.status === "ready" ? workspaceState.workspaces.length : 0
  const maxWorkspaces = authority?.maxWorkspaces ?? 0
  // maxWorkspaces is 0 for an account with no subscription yet, which is
  // "nothing purchased", not "limit reached" — only a paid plan has a limit.
  const hasReachedWorkspaceLimit =
    Boolean(authority?.isSubscriptionActive) &&
    typeof maxWorkspaces === "number" &&
    currentWorkspaceCount >= maxWorkspaces
  const canCreateWorkspace = allowedWorkspaceTypes.length > 0
  const canCreateAnotherWorkspace = canCreateWorkspace && !hasReachedWorkspaceLimit
  const hasSingleWorkspaceType = allowedWorkspaceTypes.length === 1
  // While the App Store plans load, the picker waits rather than showing
  // Stripe checkout and then switching.
  const appStoreLoading = appStoreStatus === "loading"
  const showNativePlanPicker =
    (appleMode || appStoreLoading || nativeCheckoutAllowed) && !authority?.isSubscriptionActive
  // After checkout, the payment check (or its "not seen yet" result) takes
  // the plan cards' place, so they don't read as "pick and pay again".
  const showPaymentCheck = showNativePlanPicker && (checkingSubscription || paymentNotSeen)
  const accessUnavailableMessage = hasReachedWorkspaceLimit
    ? isNativeApp
      ? "This 521 account has reached its current workspace limit."
      : `You have used ${currentWorkspaceCount} of ${maxWorkspaces} available workspaces on this subscription.`
    : isNativeApp
      ? authority?.isSubscriptionActive
        ? "This 521 account does not currently include mobile access to create another workspace."
        : "This mobile app is for existing 521 customers with mobile access. If you expected access, contact support."
      : authority?.isSubscriptionActive
        ? "Your current subscription does not allow additional workspace creation."
        : "We couldn't find an active subscription for this account yet."

  // Wake the checkout server while a plan is picked, so the tap doesn't wait
  // out its cold start (see lib/api/core/wake).
  useEffect(() => {
    if (!showNativePlanPicker || appStoreLoading) return
    wakeServer(appleMode ? API_ENDPOINTS.subscription.apple : API_ENDPOINTS.subscription.createCheckoutSession)
  }, [appStoreLoading, appleMode, showNativePlanPicker])

  // A purchase on this phone whose upload to our server didn't finish (no
  // signal at the wrong moment) is picked up here, quietly.
  useEffect(() => {
    if (!appleMode || !showNativePlanPicker || !user) return
    syncCurrentAppStoreEntitlements()
      .then((result) => {
        if (result.linked > 0) void checkForNewSubscription({ attempts: 2 })
      })
      .catch(() => {})
    // Once per arrival on the plan screen.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [appleMode, showNativePlanPicker, user?.uid])

  const handleAppleStart = async () => {
    if (!selectedTier) return
    setAppleBusy("buy")
    try {
      if (selectedTier === "w2_basic") {
        await startFreeEssential()
        await checkForNewSubscription({ announce: true })
        return
      }
      const outcome = await buyAppStorePlan(selectedTier)
      if (outcome === "subscribed") {
        await checkForNewSubscription({ announce: true })
      } else if (outcome === "pending") {
        toast({
          title: "Waiting for approval",
          description: "Your purchase needs approval (Ask to Buy). You'll get in as soon as it's approved.",
        })
      } else if (outcome === "stripe-conflict") {
        announceAppleSync({ linked: 0, belongsElsewhere: 0, stripeConflict: true })
      } else if (outcome === "not-linked") {
        announceAppleSync({ linked: 0, belongsElsewhere: 1, stripeConflict: false })
      }
    } catch (err: any) {
      toast({
        title: "Couldn't start your plan",
        description: err?.message || "Please try again.",
        variant: "destructive",
      })
    } finally {
      setAppleBusy(null)
    }
  }

  const handleRedeemCode = async () => {
    setAppleBusy("code")
    try {
      // Apple's own code box. A redeemed code comes back through the
      // listener above.
      await presentAppStoreCodeRedemption()
    } catch (err: any) {
      toast({
        title: "Couldn't open the code box",
        description: err?.message || "Please try again.",
        variant: "destructive",
      })
    } finally {
      setAppleBusy(null)
    }
  }

  const handleRestorePurchases = async () => {
    setAppleBusy("restore")
    try {
      const result = await restoreAppStorePurchases()
      if (announceAppleSync(result)) {
        await checkForNewSubscription({ announce: true })
      } else if (result.found === 0) {
        toast({
          title: "No subscription found",
          description: "This Apple ID doesn't have a 521 subscription to restore.",
        })
      }
    } catch (err: any) {
      toast({
        title: "Couldn't restore purchases",
        description: err?.message || "Please try again.",
        variant: "destructive",
      })
    } finally {
      setAppleBusy(null)
    }
  }

  // Once the name form is up, wake what "Create workspace" waits on: creating
  // it, then loading it and its settings. Only here, not on the plan picker:
  // an idle server can shut down within ~90s, sooner than a trip through
  // checkout. Settings and Home wake their own servers on the next screen.
  const showWorkspaceNameForm =
    authorityStatus === "ready" && !showNativePlanPicker && canCreateAnotherWorkspace
  useEffect(() => {
    if (!showWorkspaceNameForm) return
    const base = (url: string) => url.split("?")[0]
    wakeServer(API_ENDPOINTS.workspaces.create)
    wakeServer(base(API_ENDPOINTS.bootstrap.get("")))
    wakeServer(base(API_ENDPOINTS.settings.get("")))
  }, [showWorkspaceNameForm])

  useEffect(() => {
    if (hasSingleWorkspaceType) {
      setType(allowedWorkspaceTypes[0])
      return
    }

    setType((currentType) => {
      if (!currentType) return null
      return allowedWorkspaceTypes.includes(currentType) ? currentType : null
    })
  }, [allowedWorkspaceTypes, hasSingleWorkspaceType])

  const handleCreateWorkspace = async () => {
    setNameError(name.trim() ? null : "Enter a name for this workspace.")
    setTypeError(type ? null : "Choose how you're paid.")
    if (!name.trim()) return

    // The button is disabled and the reason shown under the type picker.
    if (!canCreateAnotherWorkspace) return

    if (!type) return

    try {
      setIsSubmitting(true)

      const res = await createWorkspaceAPI({
        name: name.trim(),
        type,
      })

      if (!res?.workspace) {
        throw new Error("Workspace creation failed")
      }

      addWorkspace(
        user.uid,
        {
          id: res.workspace.id,
          name: res.workspace.name,
          type: res.workspace.type,
          status: res.workspace.status ?? "active",
          createdAt: res.workspace.createdAt,
        },
        true
      )

      router.replace(
        `/app/settings?setup=1&workspaceId=${encodeURIComponent(res.workspace.id)}`
      )
    } catch (err: any) {
      toast({
        title: "Failed to create workspace",
        description: err?.message || "Please try again.",
        variant: "destructive",
      })
    } finally {
      setIsSubmitting(false)
    }
  }

  if (authLoading) {
    return <AppLoader label="Loading workspace setup..." />
  }

  if (!user) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-secondary/30">
        <p className="text-muted-foreground">Please sign in to continue.</p>
      </div>
    )
  }

  if (authorityStatus === "loading" || authorityStatus === "idle") {
    return <AppLoader label={isNativeApp ? "Loading account access..." : "loading subscription"} />
  }

  if (isSubmitting) {
    return <AppLoader label="Creating workspace..." />
  }

  return (
    <div className="min-h-screen bg-secondary/30 p-4 py-8">
      {/* /welcome is outside the app layout, so it needs its own; without it
          these messages only showed up later, on Settings. Centered like
          signup and login so the keyboard can't cover them. */}
      <Toaster viewportClassName={CENTERED_TOAST_VIEWPORT} />
      <StackInHeader />

      <div className="max-w-2xl mx-auto">
        {showPaymentCheck ? (
          <Card>
            {checkingSubscription ? (
              <CardContent className="flex flex-col items-center py-10 text-center" aria-live="polite">
                <AppLoader fullscreen={false} size={160} label={appleMode ? "Setting up your plan…" : "Confirming your payment…"} />
                <p className="text-sm text-muted-foreground">This usually takes a few seconds.</p>
              </CardContent>
            ) : (
              <CardContent className="space-y-4 py-8 text-center" aria-live="polite">
                <h2 className="text-xl font-semibold">
                  {appleMode ? "We haven't seen your plan yet" : "We haven't seen your payment yet"}
                </h2>
                <p className="text-sm text-muted-foreground">
                  {appleMode
                    ? "It can take a minute to come through from the App Store. If it doesn't, tap Restore purchases."
                    : "If you finished checkout, it can take a minute to come through. If you didn't, no charge was made."}
                </p>
                <Button
                  onClick={() => void checkForNewSubscription({ attempts: 3, announce: true })}
                  className="w-full"
                >
                  {appleMode ? "Check again" : "I've finished checkout"}
                </Button>
                {appleMode ? (
                  <Button
                    variant="outline"
                    onClick={() => void handleRestorePurchases()}
                    disabled={appleBusy !== null}
                    className="w-full"
                  >
                    {appleBusy === "restore" ? "Restoring…" : "Restore purchases"}
                  </Button>
                ) : null}
                <button
                  type="button"
                  onClick={() => setPaymentNotSeen(false)}
                  className="text-sm text-primary underline underline-offset-2"
                >
                  Back to plans
                </button>
              </CardContent>
            )}
          </Card>
        ) : (
        <Card>
          <CardHeader>
            <CardTitle className="text-2xl font-bold">
              {isAddWorkspaceMode
                ? "Add a Workspace"
                : showNativePlanPicker
                  ? "How do you earn?"
                  : "Name your first job or business"}
            </CardTitle>
            <CardDescription>
              {isAddWorkspaceMode
                ? "Create another workspace for a new job or business."
                : showNativePlanPicker
                  ? "Pick the plan that fits your work. Then you'll name your first workspace."
                  : "We call this a workspace. You'll track each one separately, and you can add more later."}
            </CardDescription>
          </CardHeader>

          {showNativePlanPicker && appStoreLoading ? (
            <CardContent className="flex justify-center py-10">
              <AppLoader fullscreen={false} size={120} label="Loading plans…" />
            </CardContent>
          ) : showNativePlanPicker && appleMode ? (
            <CardContent className="space-y-6">
              <div className="space-y-2">
                <label className="text-sm font-medium">Choose your plan</label>
                <div className="grid grid-cols-1 gap-3">
                  {PLAN_OPTIONS.filter((plan) => plan.tier === "w2_basic" || appStorePlans?.[plan.tier]).map((plan) => {
                    const product = appStorePlans?.[plan.tier]
                    return (
                      <button
                        key={plan.tier}
                        type="button"
                        onClick={() => setSelectedTier(plan.tier)}
                        disabled={appleBusy !== null}
                        className={`rounded-xl border px-4 py-3 text-left transition ${
                          selectedTier === plan.tier
                            ? "border-primary bg-primary/10"
                            : "border-border bg-card"
                        }`}
                      >
                        <div className="flex items-baseline justify-between gap-3">
                          <span className="text-sm font-semibold">{plan.name}</span>
                          <span className="text-xs font-medium text-foreground">
                            {product ? describeAppStorePlan(product) : "Free"}
                          </span>
                        </div>
                        <div className="text-xs text-muted-foreground">{plan.description}</div>
                      </button>
                    )
                  })}
                </div>
              </div>

              <div className="pt-4 border-t space-y-3">
                <Button
                  onClick={() => void handleAppleStart()}
                  disabled={appleBusy !== null || !selectedTier}
                  className="w-full"
                >
                  {appleBusy === "buy"
                    ? "Starting…"
                    : selectedTier === "w2_basic"
                      ? "Start Essential free"
                      : selectedTier && appStorePlans?.[selectedTier]?.introOffer &&
                          appStorePlans?.[selectedTier]?.isEligibleForIntroOffer !== false
                        ? "Start free trial"
                        : "Subscribe"}
                </Button>
                <div className="flex items-center justify-between text-sm">
                  <button
                    type="button"
                    onClick={() => void handleRedeemCode()}
                    disabled={appleBusy !== null}
                    className="text-primary underline underline-offset-2"
                  >
                    Have a code?
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleRestorePurchases()}
                    disabled={appleBusy !== null}
                    className="text-primary underline underline-offset-2"
                  >
                    {appleBusy === "restore" ? "Restoring…" : "Restore purchases"}
                  </button>
                </div>
                {selectedTier && selectedTier !== "w2_basic" ? (
                  <p
                    className="text-muted-foreground"
                    style={{ fontSize: 11, lineHeight: 1.45, opacity: 0.7 }}
                  >
                    Charged to your Apple ID after the free trial. Renews monthly until canceled;
                    cancel at least 24 hours before renewal in Settings → Apple ID → Subscriptions.
                  </p>
                ) : null}
                <p className="text-xs text-muted-foreground">
                  <LegalLink href="/terms" className="underline underline-offset-2">Terms of Use</LegalLink>
                  {" · "}
                  <LegalLink href="/privacy" className="underline underline-offset-2">Privacy Policy</LegalLink>
                </p>
              </div>
            </CardContent>
          ) : showNativePlanPicker ? (
            <CardContent className="space-y-6">
              <div className="space-y-2">
                <label className="text-sm font-medium">Choose your plan</label>
                <div className="grid grid-cols-1 gap-3">
                  {PLAN_OPTIONS.map((plan) => (
                    <button
                      key={plan.tier}
                      type="button"
                      onClick={() => setSelectedTier(plan.tier)}
                      disabled={openingCheckout}
                      className={`rounded-xl border px-4 py-3 text-left transition ${
                        selectedTier === plan.tier
                          ? "border-primary bg-primary/10"
                          : "border-border bg-card"
                      }`}
                    >
                      <div className="text-sm font-semibold">{plan.name}</div>
                      <div className="text-xs text-muted-foreground">{plan.description}</div>
                    </button>
                  ))}
                </div>
                <p className="text-xs text-muted-foreground">
                  Checkout opens in your web browser. Come back to the app when you're done to set up
                  your workspace.
                </p>
              </div>

              <div className="pt-4 border-t">
                <Button
                  onClick={handleOpenCheckout}
                  disabled={openingCheckout || !selectedTier}
                  className="w-full"
                >
                  {openingCheckout ? "Opening checkout..." : "Continue to checkout"}
                </Button>
                {awaitingCheckout && (
                  <Button
                    variant="outline"
                    onClick={() => void checkForNewSubscription({ attempts: 3, announce: true })}
                    disabled={checkingSubscription}
                    className="w-full mt-3"
                  >
                    {checkingSubscription ? "Checking your subscription..." : "I've finished checkout"}
                  </Button>
                )}
              </div>
            </CardContent>
          ) : (
          <CardContent className="space-y-6">
            <div className="space-y-2">
              <label className="text-sm font-medium">Name</label>
              <Input
                placeholder="e.g. Main job, Freelance, Barber shop"
                value={name}
                onChange={(e) => {
                  setName(e.target.value)
                  setNameError(null)
                }}
                disabled={isSubmitting}
                aria-invalid={!!nameError}
              />
              <FieldError message={nameError} />
            </div>

            <div className="space-y-2">
              <label className="text-sm font-medium">How are you paid?</label>

              {hasSingleWorkspaceType && type ? (
                <div className="rounded-xl border border-border bg-card px-4 py-3 text-sm">
                  {type === "w2" ? "Paycheck (W-2)" : "Self-employed"}
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {allowedWorkspaceTypes.includes("w2") && (
                    <Button
                      type="button"
                      variant={type === "w2" ? "default" : "outline"}
                      onClick={() => setType("w2")}
                      disabled={isSubmitting}
                      className="w-full"
                    >
                      Paycheck (W-2)
                    </Button>
                  )}

                  {allowedWorkspaceTypes.includes("independent") && (
                    <Button
                      type="button"
                      variant={type === "independent" ? "default" : "outline"}
                      onClick={() => setType("independent")}
                      disabled={isSubmitting}
                      className="w-full"
                    >
                      Self-employed
                    </Button>
                  )}
                </div>
              )}

              <FieldError message={type ? null : typeError} />

              {!canCreateAnotherWorkspace && (
                <div className="space-y-3">
                  <p className="text-sm text-muted-foreground">
                    {accessUnavailableMessage}
                  </p>
                </div>
              )}
            </div>

            <div className="pt-4 border-t">
              <Button
                onClick={handleCreateWorkspace}
                disabled={isSubmitting || !canCreateAnotherWorkspace}
                className="w-full"
              >
                {isSubmitting
                  ? "Creating workspace..."
                  : isAddWorkspaceMode
                    ? "Add Workspace"
                    : "Create workspace"}
              </Button>
            </div>
          </CardContent>
          )}
        </Card>
        )}
      </div>
    </div>
  )
}
