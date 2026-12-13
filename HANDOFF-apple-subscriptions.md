# App Store subscriptions on iPhone — setup and deploy

Built 2026-12-08, not deployed. iPhone sign-ups buy Pro/Complete through the App
Store; Essential starts free with no purchase; web stays on Stripe; existing
Stripe subscribers are untouched. Everyone gets the free trial; FIRST50 (free
year) only when typed; 50 redemptions counted across Stripe + Apple.

Until the App Store plans exist, the iPhone plan screen falls back to the old
Stripe-in-Safari checkout, so this can ship before App Store Connect is ready.

## 1. App Store Connect (owner)

App: 521: Income & Expense Tracker (Apple ID 6764385326).

1. Monetization → Subscriptions → create a subscription group "521 Plans".
2. In it, two auto-renewable subscriptions, 1 month, with exactly these product IDs:
   - `com.cajetanhughes.stackin.pro.monthly` — Pro — $12.99
   - `com.cajetanhughes.stackin.complete.monthly` — Complete — $13.99
   (in `shared/applePlans.ts`). Fill in display name, description, review screenshot.
3. Each: Subscription Prices → Introductory Offer → Free → **1 month** (Apple has
   no "30 days" option; 1 month is the closest), new subscribers, all countries.
4. Each: Offer Codes → create an offer: new subscribers, **free for 1 year**,
   custom code **FIRST50**, redemption limit 50. If Apple only lets one plan
   use the custom code FIRST50, put it on Pro and tell Claude.
5. App Information → App Store Server Notifications → Production and Sandbox URL
   (Version 2): `https://applenotifications-3lc2fwdgwq-uc.a.run.app`
   (confirm the URL after the first deploy).
6. Users and Access → Sandbox → add a sandbox tester to test purchases.

**Status (Dec 8, 2026):** steps 1–3 and 5 are done. Both plans: all 175 countries,
priced, display name and description saved, 1-month free trial live. Step 4 is
half done: each plan has a "FIRST50 Launch Deal" offer (new subscribers, free
1 year), but Apple only allows the **custom code** once the subscription has
passed App Review and the app is Ready for Distribution, so add FIRST50 (limit
50) to each offer after the first approved release. Still to do:
- (Done Dec 10) Review screenshot on each plan: `marketing/app-store/521-*-review-screenshot.png`
  (must be an exact iPhone size, e.g. 1290×2796; cropped ones are rejected). They show the
  older, longer fine print; replace them with fresh full-screen shots later if wanted.
- (Done Dec 10) Server deployed; notification URLs in App Store Connect match `appleNotifications`.
  Version 2.2.8's review notes now point App Review to the plan screen (new account).
  (Done Dec 10) Build 29 on 2.2.8. One draft submission holds iOS 2.2.8 (29), Complete
  Monthly, Pro Monthly and the 521 Plans group (each added with its own "Add for Review";
  the version page has no IAP section in the current App Store Connect). Next: Submit for Review.
- (Done Dec 10) Promo images (1024×1024) on each plan, shown when FIRST50 is redeemed:
  `marketing/app-store/521-*-promo.png`.
- Step 6, the sandbox tester (needs an email that isn't an Apple ID).
- (Done) Plan order in 521 Plans: Complete is level 1, Pro level 2, so Pro →
  Complete is an upgrade (immediate) and Complete → Pro a downgrade (at renewal).
- The offer pages say "eligible customers can get both" the trial and the code:
  check in sandbox whether FIRST50 after a trial gives 13 months instead of 12.
- Optional: Subscriptions → Billing Grace Period (the server already treats a
  grace period as active).
- First subscriptions must be submitted together with a new app version.

## 2. Files and config (done unless noted)

- `backend/functions/certs/AppleRootCA-G3.cer` — Apple's root certificate,
  from https://www.apple.com/certificateauthority/AppleRootCA-G3.cer. **Needed
  before deploy**; without it every App Store purchase is rejected.
- `backend/functions/.env`: `APPLE_APP_ID=6764385326` (added).
- Stripe: FIRST50 promotion code must stay active with max redemptions 50.
  Checkout no longer applies it automatically.

## 3. Deploy (owner)

- Functions: `appleSubscription`, `appleNotifications`, `createBillingPortalSession`
  are new; `createCheckoutSession`, `stripeWebhook`, `requestAccountDeletion` changed.
  Check the new URLs match `frontend/lib/api/core/endpoints.ts`.
- Stripe Dashboard → Settings → Billing → Customer portal: turn it on (cancel,
  update card) for "Manage subscription" on the web.
- Hosting (app): welcome + account pages, Terms/Privacy.
- Website (trackd-website): pricing "Have a code?" box, promo popup, legal text.
- New iPhone build with the App Store plans attached to the version in review.

## 4. Test with a sandbox tester (TestFlight)

- New account → Pro → Start free trial → Face ID → lands on workspace setup.
- New account → Have a code? → FIRST50 → free year.
- New account → Essential → starts free, no purchase sheet.
- Account → Manage subscription opens Apple's sheet; cancel → notice arrives.
- Delete + reinstall → Restore purchases relinks.
- Web: Pro with no code → 30-day trial; with FIRST50 → $0 for 12 months, no trial.

## Where things are

- Server: `backend/functions/src/routes/appleSubscription.ts`,
  `billing/launchDeal.ts`, `billing/appleSubscriptionState.ts`,
  `services/appleStore.ts`, `routes/createBillingPortalSession.ts`.
- iPhone: `frontend/ios/App/App/AppStorePurchasesPlugin.swift`,
  `frontend/lib/mobile/appStorePurchases.ts`, `frontend/app/welcome/page.tsx`,
  `frontend/app/app/account/page.tsx`.
- Tests: `scripts/test-apple-billing.cjs`.
