require("ts-node").register({
  transpileOnly: true,
  compilerOptions: { module: "commonjs", moduleResolution: "node" },
});

// Tip sheets → one W-2 shift (shared/tipSheet.ts), and the Safari
// Shortcut's page reader (docs/tip-sheet-shortcut.js) on a copy of the
// sheet's layout.
const path = require("node:path");
const fs = require("node:fs");
const vm = require("node:vm");
const assert = require("node:assert/strict");
const { findMyLine, lineKey, linesAddUp, parseTipSheetLink, splitNameAndId, tipSheetDate, tipSheetToShift, TipSheetSchema } = require("../shared/tipSheet.ts");
const { keptTipsFrom, suggestTipOut, tipOutFromKept } = require("../shared/tipOuts.ts");
const { TipOutRule } = require("../shared/schemas/settings.ts");

let failures = 0;
function test(name, fn) {
  try {
    fn();
    console.log(`  ok  ${name}`);
  } catch (error) {
    failures += 1;
    console.error(`  FAIL ${name}\n       ${error.message}`);
  }
}

const sheet = {
  date: "2026-12-06",
  sales: 4744.75,
  chargeTips: 996.4,
  cashTips: 0,
  lines: [
    { name: "Cajetan Hughes", employeeId: "HHC12391", chargeTips: 324.2, cashTips: 0 },
    { name: "Summer Flink", employeeId: "HHC2282", chargeTips: 48, cashTips: 0 },
    { name: "Jake Phillips", employeeId: "HHC14028", chargeTips: 190, cashTips: 0 },
  ],
};
const now = new Date(2026, 11, 7, 11, 12);

test("finds the line by name, number, or both", () => {
  assert.equal(findMyLine(sheet, "Cajetan Hughes (HHC12391)").chargeTips, 324.2);
  assert.equal(findMyLine(sheet, "HHC12391").chargeTips, 324.2);
  assert.equal(findMyLine(sheet, "  cajetan  hughes ").chargeTips, 324.2);
  assert.equal(findMyLine(sheet, "Someone Else"), null);
  assert.equal(findMyLine(sheet, ""), null);
});

test("two people with the same name: not a guess", () => {
  const twins = { ...sheet, lines: [...sheet.lines, { name: "Cajetan Hughes", employeeId: null, chargeTips: 1, cashTips: 0 }] };
  assert.equal(findMyLine(twins, "Cajetan Hughes"), null);
  assert.equal(findMyLine(twins, "Cajetan Hughes (HHC12391)").chargeTips, 324.2);
});

test("lineKey and splitNameAndId round-trip", () => {
  assert.equal(lineKey(sheet.lines[0]), "Cajetan Hughes (HHC12391)");
  assert.deepEqual(splitNameAndId("Cajetan Hughes (HHC12391)"), { name: "Cajetan Hughes", employeeId: "HHC12391" });
});

test("the screenshot's night: card tips, tipped out, kept", () => {
  const r = tipSheetToShift(sheet, sheet.lines[0], { useTipOuts: true, now });
  assert.ok(r.ok);
  assert.equal(r.shift.date, "2026-12-06");
  assert.equal(r.shift.sales, 4744.75);
  assert.equal(r.shift.tips, 996.4);
  assert.equal(r.shift.tipOut, 672.2);
  assert.equal(r.shift.kept, 324.2);
  // The app's own kept-tips rule agrees.
  assert.equal(keptTipsFrom({ tips: r.shift.tips, reportedCash: r.shift.reportedCash, tipOut: r.shift.tipOut }), 324.2);
});

test("cash typed in: kept tips follow it", () => {
  const withCash = { ...sheet, cashTips: 50, lines: [{ ...sheet.lines[0], cashTips: 20 }, ...sheet.lines.slice(1)] };
  const r = tipSheetToShift(withCash, withCash.lines[0], { useTipOuts: true, cashKept: 35, now });
  assert.ok(r.ok);
  assert.equal(r.shift.kept, 359.2);
  assert.equal(keptTipsFrom({ tips: r.shift.tips, reportedCash: r.shift.reportedCash, tipOut: r.shift.tipOut }), 359.2);
  const sheetCash = tipSheetToShift(withCash, withCash.lines[0], { useTipOuts: true, now });
  assert.equal(sheetCash.shift.kept, 344.2);
});

test("tip-outs off: the boxes hold only what was kept", () => {
  const r = tipSheetToShift(sheet, sheet.lines[0], { useTipOuts: false, now });
  assert.equal(r.shift.tips, 324.2);
  assert.equal(r.shift.tipOut, 0);
  assert.equal(r.shift.kept, 324.2);
});

test("a line bigger than the night's total is refused", () => {
  const bad = { ...sheet, chargeTips: 100 };
  const r = tipSheetToShift(bad, sheet.lines[0], { useTipOuts: true, now });
  assert.equal(r.ok, false);
  assert.equal(r.problem, "lineTooBig");
});

test("no date: today, or yesterday before 4 am", () => {
  const undated = { ...sheet, date: null };
  assert.equal(tipSheetDate(undated, new Date(2026, 11, 7, 23, 0)), "2026-12-07");
  assert.equal(tipSheetDate(undated, new Date(2026, 11, 8, 1, 30)), "2026-12-07");
});

test("lines that stop partway down don't add up (a hint only)", () => {
  assert.equal(linesAddUp(sheet), false);
  assert.equal(linesAddUp({ ...sheet, chargeTips: 562.2 }), true);
});

// The Shortcut's reader on the sheet's text, as Safari lays out its tables.
function runShortcut(innerText) {
  const code = fs.readFileSync(path.join(__dirname, "..", "docs", "tip-sheet-shortcut.js"), "utf8");
  let out = null;
  vm.runInNewContext(code, {
    document: { body: { innerText } },
    completion: (v) => { out = v; },
    btoa: (s) => Buffer.from(s, "binary").toString("base64"),
    unescape, encodeURIComponent,
  });
  return out;
}

const PAGE = [
  "Past Entry (Beverly's)\tPrint",
  "Date\tTotal Sales\tCharge Tips\tCash Tips",
  "12/06/2026\t$4,744.75\t$996.40\t$0.00",
  "Tips",
  "Employee\tCharge Tips\tCash Tips",
  "Cajetan Hughes\n(HHC12391)\t$324.20\t$0.00",
  "Summer Flink\n(HHC2282)\t$48.00\t$0.00",
  "Jake Phillips (HHC14028)\t$190.00\t$0.00",
  "Ashley Smith\n(HHC79445)\t$100.00\t$0.00",
  "José Núñez\n(HHC5)\t$5.00\t$0.00",
].join("\n");

test("Shortcut reads the sheet and the app reads its link", () => {
  const url = runShortcut(PAGE);
  assert.ok(url.startsWith("stackin://tip-sheet?d="));
  const read = parseTipSheetLink(url);
  assert.ok(read, "link parses");
  assert.equal(read.date, "2026-12-06");
  assert.equal(read.sales, 4744.75);
  assert.equal(read.chargeTips, 996.4);
  assert.equal(read.lines.length, 5);
  assert.deepEqual(read.lines[0], { name: "Cajetan Hughes", employeeId: "HHC12391", chargeTips: 324.2, cashTips: 0 });
  assert.equal(read.lines[2].name, "Jake Phillips");
  assert.equal(read.lines[4].name, "José Núñez");
  assert.ok(TipSheetSchema.safeParse(read).success);
});

test("Shortcut on a page with no sheet says so", () => {
  const url = runShortcut("Sign in\nUsername\nPassword");
  assert.equal(url, "stackin://tip-sheet?error=nothing-found");
  assert.equal(parseTipSheetLink(url), null);
});

test("tipped out from the charge tips you kept", () => {
  assert.equal(tipOutFromKept("996.40", "324.20"), 672.2);
  assert.equal(tipOutFromKept(996.4, 996.4), 0);
  assert.equal(tipOutFromKept("", "324.20"), null);
  assert.equal(tipOutFromKept("996.40", ""), null);
  assert.equal(tipOutFromKept("100", "100.01"), "tooMuch");
  assert.equal(keptTipsFrom({ tips: 996.4, reportedCash: 0, tipOut: tipOutFromKept(996.4, 324.2) }), 324.2);
  // The "kept" rule never fills in a percent tip-out, and saves fine.
  assert.equal(suggestTipOut({ basis: "kept", percent: 0 }, { tips: 996.4 }), null);
  assert.ok(TipOutRule.safeParse({ basis: "kept", percent: 0 }).success);
});

if (failures > 0) {
  console.error(`\n${failures} tip sheet test(s) failed`);
  process.exit(1);
}
console.log("\nTip sheet tests passed");
