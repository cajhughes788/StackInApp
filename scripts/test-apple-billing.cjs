require("ts-node").register({
  transpileOnly: true,
  compilerOptions: { module: "commonjs", moduleResolution: "node" },
});

// App Store subscriptions: Apple's record -> our access status, and the
// product ids -> plans. backend/functions/src/billing/appleSubscriptionState.ts,
// billing/applePlanMap.ts.
const path = require("node:path");
const Module = require("node:module");
const originalResolve = Module._resolveFilename;
Module._resolveFilename = function (request, ...rest) {
  if (request.startsWith("@shared/")) {
    request = path.join(__dirname, "..", "shared", request.slice("@shared/".length));
  }
  return originalResolve.call(this, request, ...rest);
};

const assert = require("node:assert/strict");
const { stateFromTransaction } = require("../backend/functions/src/billing/appleSubscriptionState.ts");
const { getTierFromAppleProductId } = require("../backend/functions/src/billing/applePlanMap.ts");
const { APPLE_PRODUCT_IDS } = require("../shared/applePlans.ts");

let failures = 0;
function test(name, fn) {
  try {
    fn();
    console.log(`  ok  ${name}`);
  } catch (error) {
    failures += 1;
    console.log(`  FAIL ${name}\n       ${error.message}`);
  }
}

const DAY = 24 * 60 * 60 * 1000;
const now = Date.now();

test("a free trial in progress is trialing", () => {
  const state = stateFromTransaction({ expiresDate: now + 20 * DAY, offerType: 1, offerDiscountType: "FREE_TRIAL", price: 0 });
  assert.equal(state.status, "trialing");
});

test("a FIRST50 free year (offer code, $0) is trialing", () => {
  const state = stateFromTransaction({ expiresDate: now + 300 * DAY, offerType: 3, price: 0 });
  assert.equal(state.status, "trialing");
});

test("a paid month in progress is active", () => {
  const state = stateFromTransaction({ expiresDate: now + 10 * DAY, price: 12990 });
  assert.equal(state.status, "active");
});

test("an ended subscription is canceled", () => {
  assert.equal(stateFromTransaction({ expiresDate: now - DAY, price: 12990 }).status, "canceled");
});

test("a refunded subscription is canceled even before it ends", () => {
  assert.equal(stateFromTransaction({ expiresDate: now + 10 * DAY, revocationDate: now - DAY }).status, "canceled");
});

test("Apple retrying a failed renewal within the grace period keeps access", () => {
  const state = stateFromTransaction({ expiresDate: now - DAY }, { gracePeriodExpiresDate: now + 5 * DAY, isInBillingRetryPeriod: true });
  assert.equal(state.status, "active");
});

test("after the grace period, a failed renewal is past due (no access)", () => {
  const state = stateFromTransaction({ expiresDate: now - 10 * DAY }, { gracePeriodExpiresDate: now - DAY, isInBillingRetryPeriod: true });
  assert.equal(state.status, "past_due");
});

test("auto-renew off means it ends at the period's end", () => {
  const state = stateFromTransaction({ expiresDate: now + 10 * DAY, price: 12990 }, { autoRenewStatus: 0 });
  assert.equal(state.cancelAtPeriodEnd, true);
  assert.equal(stateFromTransaction({ expiresDate: now + 10 * DAY }, { autoRenewStatus: 1 }).cancelAtPeriodEnd, false);
});

test("App Store products map to Pro and Complete; Essential has none", () => {
  assert.equal(getTierFromAppleProductId(APPLE_PRODUCT_IDS.independent_basic), "independent_basic");
  assert.equal(getTierFromAppleProductId(APPLE_PRODUCT_IDS.hybrid_plus), "hybrid_plus");
  assert.equal(APPLE_PRODUCT_IDS.w2_basic, undefined);
  assert.equal(getTierFromAppleProductId("com.example.other"), null);
  assert.equal(getTierFromAppleProductId(undefined), null);
});

if (failures > 0) {
  console.log(`\n${failures} failed`);
  process.exit(1);
}
