require("ts-node").register({
  transpileOnly: true,
  compilerOptions: { module: "commonjs", moduleResolution: "node" },
});

// Sales, tip % and covers for W-2 shifts (shared/restaurantNumbers.ts).
// PLAN-server-features.md, step 2.1.
const assert = require("node:assert/strict");
const {
  getShiftRestaurantNumbers,
  summarizeRestaurantNumbers,
  getTipsMade,
  getShiftSales,
  getShiftCovers,
} = require("../shared/restaurantNumbers.ts");
const { computeEntry } = require("../shared/computeEntry.ts");
const { EntrySchema, FieldSchemas } = require("../shared/schemas/entry.ts");
const { W2Settings } = require("../shared/schemas/settings.ts");
const { resolveEntryFormVisibility } = require("../shared/entryVisibility.ts");
const { suggestTipOut } = require("../shared/tipOuts.ts");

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

const shift = (w2, date = "2026-12-05") => ({ workspace: "w2", date, w2: { hours: 6, rate: 3, ...w2 } });

test("ServerLife's example: $40 in tips on $200 in sales is 20%", () => {
  const n = getShiftRestaurantNumbers(shift({ tips: 40, sales: 200 }));
  assert.equal(n.tipPercent, 20);
});

test("tip % counts card and reported cash tips, before tip-outs", () => {
  const n = getShiftRestaurantNumbers(shift({ tips: 150, reportedCash: 50, tipOut: 30, tipIn: 10, sales: 1000 }));
  assert.equal(n.tipPercent, 20);
});

test("share of tips kept: $144 of $180 is 80%", () => {
  const { keptShare } = require("../shared/restaurantNumbers.ts");
  assert.equal(keptShare(180, 144), 80);
  assert.equal(keptShare(0, 10), null);
  assert.equal(keptShare(100, 110), 110); // tips from others outweigh the tip-out
});

test("summary: tips kept of tips made over every shift, sales or not", () => {
  const s = summarizeRestaurantNumbers([
    shift({ tips: 180, tipOut: 36 }, "2026-12-01"), // no sales
    shift({ tips: 100, reportedCash: 20, sales: 600 }, "2026-12-02"), // no tip-out
    shift({ tips: 0, tipIn: 10 }, "2026-12-03"),
  ]);
  assert.equal(s.tipsMade, 300);
  assert.equal(s.tipsKept, 274);
  assert.equal(s.keptShare, 91);
  assert.equal(s.shiftsWithTipOuts, 2);
  assert.equal(s.tipPercent, 20); // 120 / 600: only the shift with sales
});

test("per cover: tips and sales divided by guests", () => {
  const n = getShiftRestaurantNumbers(shift({ tips: 180, sales: 900, covers: 24 }));
  assert.equal(n.tipsPerCover, 7.5);
  assert.equal(n.salesPerCover, 37.5);
});

test("nothing recorded means no number, never 0%", () => {
  const n = getShiftRestaurantNumbers(shift({ tips: 100 }));
  assert.deepEqual(n, { sales: null, covers: null, tipPercent: null, tipsPerCover: null, salesPerCover: null });
  const coversOnly = getShiftRestaurantNumbers(shift({ tips: 60, covers: 10 }));
  assert.equal(coversOnly.tipsPerCover, 6);
  assert.equal(coversOnly.salesPerCover, null);
  assert.equal(getShiftSales(shift({ sales: 0 })), null);
});

test("summary: totals over totals, skipping shifts without the number", () => {
  const s = summarizeRestaurantNumbers([
    shift({ tips: 200, sales: 1000, covers: 20 }, "2026-12-01"),
    shift({ tips: 100, sales: 1000 }, "2026-12-02"),
    shift({ tips: 80 }, "2026-12-03"), // no sales, no covers: left out
    shift({ tips: 30, covers: 10 }, "2026-12-04"),
  ]);
  assert.equal(s.sales, 2000);
  assert.equal(s.shiftsWithSales, 2);
  assert.equal(s.tipPercent, 15); // 300 / 2000
  assert.equal(s.covers, 30);
  assert.equal(s.shiftsWithCovers, 2);
  assert.equal(s.tipsPerCover, 7.67); // 230 / 30
  assert.equal(s.salesPerCover, 50); // only the shift with both: 1000 / 20
});

test("summary of nothing", () => {
  const s = summarizeRestaurantNumbers([]);
  assert.equal(s.tipPercent, null);
  assert.equal(s.tipsPerCover, null);
  assert.equal(s.keptShare, null);
  assert.equal(s.shiftsWithTipOuts, 0);
  assert.equal(s.sales, 0);
});

test("self-employed shifts and refunds are left out", () => {
  assert.equal(getShiftSales({ workspace: "independent", w2: { sales: 500 } }), null);
  assert.equal(getTipsMade({ workspace: "independent", w2: { tips: 50 } }), 0);
  assert.equal(getShiftCovers({ workspace: "w2", kind: "refund", w2: { covers: 5 } }), null);
});

test("percent rounds to a tenth, half up", () => {
  // 37 / 296 = 12.5%; 1 / 3 = 33.3%
  assert.equal(getShiftRestaurantNumbers(shift({ tips: 37, sales: 296 })).tipPercent, 12.5);
  assert.equal(getShiftRestaurantNumbers(shift({ tips: 1, sales: 3 })).tipPercent, 33.3);
});

test("sales and covers never change pay", () => {
  const without = computeEntry(shift({ tips: 150, reportedCash: 50 }), {});
  const withNumbers = computeEntry(shift({ tips: 150, reportedCash: 50, sales: 1200, covers: 30 }), {});
  assert.deepEqual(withNumbers, without);
});

test("schemas keep sales and covers; blank stays absent", () => {
  const base = { workspace: "w2", date: "2026-12-05", notes: "" };
  const parsed = EntrySchema.parse({ ...base, w2: { tips: 10, sales: "1234.5", covers: 18 } });
  assert.equal(parsed.w2.sales, 1234.5);
  assert.equal(parsed.w2.covers, 18);
  assert.equal(EntrySchema.parse({ ...base, w2: { tips: 10 } }).w2.sales, undefined);
  assert.throws(() => EntrySchema.parse({ ...base, w2: { covers: 2.5 } }));
  assert.equal(FieldSchemas["w2.covers"].safeParse("2.5").success, false);
  assert.equal(FieldSchemas["w2.sales"].parse("99.10"), 99.1);
  const s = W2Settings.parse({ askSales: true, askCovers: false });
  assert.equal(s.askSales, true);
  assert.equal(s.askCovers, false);
});

test("form shows Sales / Covers only for a tipped job with the switch on", () => {
  const v = (w2) => resolveEntryFormVisibility({ common: {}, w2 }, "w2");
  assert.equal(v({ isTippedEmployee: true, askSales: true }).showSales, true);
  assert.equal(v({ isTippedEmployee: true, askCovers: true }).showCovers, true);
  assert.equal(v({ isTippedEmployee: false, askSales: true, askCovers: true }).showSales, false);
  assert.equal(v({ isTippedEmployee: true }).showCovers, false);
});

test("a % of sales tip-out uses the shift's sales", () => {
  assert.equal(suggestTipOut({ basis: "sales", percent: 3 }, { tips: 180, sales: "1200" }), 36);
  assert.equal(suggestTipOut({ basis: "sales", percent: 3 }, { tips: 180, sales: "" }), null);
});

if (failures > 0) {
  console.log(`\n${failures} failing`);
  process.exit(1);
}
console.log("\nall restaurant-number tests passed");
