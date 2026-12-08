require("ts-node").register({
  transpileOnly: true,
  compilerOptions: { module: "commonjs", moduleResolution: "node" },
});

// Tip-outs and tips from others (W-2): what the worker keeps, shift totals,
// and the rule that pre-fills "Tipped out". PLAN-server-features.md, 1.1.
// Frontend helpers import "@shared/…" and "@/…".
const path = require("node:path");
const Module = require("node:module");
const originalResolve = Module._resolveFilename;
Module._resolveFilename = function (request, ...rest) {
  if (request.startsWith("@shared/")) {
    request = path.join(__dirname, "..", "shared", request.slice("@shared/".length));
  } else if (request.startsWith("@/")) {
    request = path.join(__dirname, "..", "frontend", request.slice(2));
  }
  return originalResolve.call(this, request, ...rest);
};

const assert = require("node:assert/strict");
const { computeEntry } = require("../shared/computeEntry.ts");
const { getKeptTips, keptTipsFrom, suggestTipOut } = require("../shared/tipOuts.ts");
const { getEntryGross, getEntryHourlyPay } = require("../shared/entryPay.ts");
const { EntrySchema, FieldSchemas } = require("../shared/schemas/entry.ts");
const { W2Settings } = require("../shared/schemas/settings.ts");
const { resolveEntryGridVisibility, resolveEntryFormVisibility } = require("../shared/entryVisibility.ts");

let failures = 0;
function test(name, fn) {
  try {
    fn();
    console.log(`  ok  ${name}`);
  } catch (err) {
    failures += 1;
    console.log(`  FAIL ${name}\n${err.stack}`);
  }
}

const shift = (w2) => ({ workspace: "w2", date: "2026-12-05", w2: { hours: 6, rate: 3, ...w2 } });

test("a shift without tip-outs totals exactly as before", () => {
  const totals = computeEntry(shift({ tips: 150, reportedCash: 50, unreportedCash: 40 }), {});
  assert.equal(totals.hourlyPay, 18);
  assert.equal(totals.dayTotal, 218);
  assert.equal(totals.taxableTotal, 218);
});

test("server: $200 in tips, $30 tipped out keeps $170", () => {
  const e = shift({ tips: 150, reportedCash: 50, tipOut: 30 });
  assert.equal(getKeptTips(e), 170);
  const totals = computeEntry(e, {});
  assert.equal(totals.dayTotal, 18 + 170);
  assert.equal(totals.taxableTotal, 188);
});

test("bartender: $150 + $60 from servers − $10 to barback keeps $200", () => {
  const e = shift({ tips: 150, tipIn: 60, tipOut: 10 });
  assert.equal(getKeptTips(e), 200);
  assert.equal(computeEntry(e, {}).dayTotal, 218);
});

test("kept tips never go below $0, and pay is never cut by a tip-out", () => {
  const e = shift({ tips: 20, tipOut: 45 });
  assert.equal(getKeptTips(e), 0);
  assert.equal(computeEntry(e, {}).dayTotal, 18);
});

test("unreported cash stays outside kept tips", () => {
  assert.equal(keptTipsFrom({ tips: 10, unreportedCash: 100 }), 10);
});

test("hourly pay read path ignores tips and tip-outs", () => {
  const e = shift({ tips: 150, reportedCash: 50, tipOut: 30, tipIn: 5 });
  e.totals = computeEntry(e, {});
  assert.equal(getEntryHourlyPay(e), 18);
  assert.equal(getEntryGross(e), 18 + 175);
});

test("self-employed entries have no kept W-2 tips", () => {
  assert.equal(getKeptTips({ workspace: "independent", w2: { tips: 50 } }), 0);
});

test("flattened pay stub rows are read too", () => {
  assert.equal(getKeptTips({ tips: 40, reportedCash: 10, tipOut: 5 }), 45);
});

test("rule: % of tips counts card and reported cash tips", () => {
  assert.equal(suggestTipOut({ basis: "tips", percent: 15 }, { tips: 150, reportedCash: 50 }), 30);
});

test("rule: % of sales, and nothing when the shift has no sales", () => {
  assert.equal(suggestTipOut({ basis: "sales", percent: 3 }, { sales: 1234.5 }), 37.04);
  assert.equal(suggestTipOut({ basis: "sales", percent: 3 }, { tips: 100 }), null);
});

test("rule: none, 0% or no tips suggests nothing", () => {
  assert.equal(suggestTipOut(null, { tips: 100 }), null);
  assert.equal(suggestTipOut({ basis: "tips", percent: 0 }, { tips: 100 }), null);
  assert.equal(suggestTipOut({ basis: "tips", percent: 10 }, {}), null);
});

test("entry schema keeps tipOut/tipIn and leaves them absent on old shifts", () => {
  const base = { workspace: "w2", date: "2026-12-05", notes: "" };
  const parsed = EntrySchema.parse({ ...base, w2: { tips: 10, tipOut: "4", tipIn: 2 } });
  assert.equal(parsed.w2.tipOut, 4);
  assert.equal(parsed.w2.tipIn, 2);
  const old = EntrySchema.parse({ ...base, w2: { tips: 10 } });
  assert.equal(old.w2.tipOut, undefined);
  assert.throws(() => EntrySchema.parse({ ...base, w2: { tipOut: -1 } }));
  assert.equal(FieldSchemas["w2.tipOut"].parse("12.5"), 12.5);
});

test("settings keep the switches and the rule", () => {
  const s = W2Settings.parse({ askTipOut: true, askTipIn: false, tipOutRule: { basis: "tips", percent: 3 } });
  assert.deepEqual(s.tipOutRule, { basis: "tips", percent: 3 });
  assert.equal(s.askTipOut, true);
  assert.throws(() => W2Settings.parse({ tipOutRule: { basis: "tips", percent: 120 } }));
});

test("grid shows tip-out columns only when a shift in view has one", () => {
  const plain = { workspace: "w2", date: "2026-12-01", w2: { tips: 10 } };
  const withOut = { workspace: "w2", date: "2026-12-02", w2: { tips: 10, tipOut: 2 } };
  const v1 = resolveEntryGridVisibility([plain], "w2");
  assert.equal(v1.showTipOut, false);
  assert.equal(v1.showTipIn, false);
  const v2 = resolveEntryGridVisibility([plain, withOut], "w2");
  assert.equal(v2.showTipOut, true);
  assert.equal(v2.showTipIn, false);
});

test("form shows the boxes only for a tipped job with the switch on", () => {
  const settings = (w2) => ({ common: {}, w2 });
  assert.equal(resolveEntryFormVisibility(settings({ isTippedEmployee: true, askTipOut: true }), "w2").showTipOut, true);
  assert.equal(resolveEntryFormVisibility(settings({ isTippedEmployee: false, askTipOut: true }), "w2").showTipOut, false);
  assert.equal(resolveEntryFormVisibility(settings({ isTippedEmployee: true, askTipIn: true }), "w2").showTipIn, true);
  assert.equal(resolveEntryFormVisibility(settings({ isTippedEmployee: true }), "w2").showTipIn, false);
});

if (failures > 0) {
  console.log(`\n${failures} failing`);
  process.exit(1);
}
console.log("\nall tip-out tests passed");
