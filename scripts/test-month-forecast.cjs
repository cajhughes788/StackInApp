require("ts-node").register({
  transpileOnly: true,
  compilerOptions: { module: "commonjs", moduleResolution: "node" },
});

// The month forecast, weekday by weekday (shared/monthForecast.ts).
// PLAN-server-features.md, step 3.1.
const assert = require("node:assert/strict");
const { DateTime } = require("luxon");
const { forecastMonth, weekdayName, checkGoal } = require("../shared/monthForecast.ts");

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

const ZONE = "America/Los_Angeles";
// Thursday, December 10, 2026, 3 PM. Fridays left in December: 11, 18, 25.
const NOW = DateTime.fromISO("2026-12-10T15:00", { zone: ZONE });
const opts = (extra = {}) => ({ includePersonalCash: false, timeZone: ZONE, now: NOW, ...extra });
// A W-2 shift whose day total (what Home shows) is `amount`.
const shift = (date, amount, extra = {}) => ({
  workspace: "w2",
  date,
  w2: { hours: 6, rate: 3, ...(extra.w2 ?? {}) },
  totals: { taxableTotal: amount, dayTotal: amount },
  ...(extra.kind ? { kind: extra.kind } : {}),
});
const day = (forecast, weekday) => forecast.weekdays[weekday - 1];

test("ServerLife's example: $180 Fridays × 80% × 3 left = $432", () => {
  // First shift Fri Nov 6; Fridays since: Nov 6, 13, 20, 27, Dec 4 = 5. Worked 4.
  const entries = ["2026-11-06", "2026-11-13", "2026-11-20", "2026-12-04"].map((d) => shift(d, 180));
  const f = forecastMonth(entries, opts());
  const fri = day(f, 5);
  assert.equal(weekdayName(fri.weekday), "Fri");
  assert.equal(fri.timesSeen, 5);
  assert.equal(fri.daysWorked, 4);
  assert.equal(fri.workRate, 0.8);
  assert.equal(fri.averageTakeHome, 180);
  assert.equal(fri.left, 3);
  assert.equal(fri.expected, 432);
  assert.equal(f.soFar, 180); // Dec 4
  assert.equal(f.rest, 432);
  assert.equal(f.total, 612);
  assert.equal(f.historyFrom, "2026-11-06");
  assert.equal(f.historyTo, "2026-12-09"); // today not logged yet
});

test("averages the days worked, and adds up every weekday", () => {
  const entries = [
    shift("2026-11-27", 200), shift("2026-12-04", 100), // Fridays: avg 150, 2 of 2
    shift("2026-11-28", 300), // Saturdays Nov 28, Dec 5: 1 of 2, avg 300
  ];
  const f = forecastMonth(entries, opts());
  assert.equal(day(f, 5).averageTakeHome, 150);
  assert.equal(day(f, 5).workRate, 1);
  assert.equal(day(f, 5).expected, 450); // 150 × 1 × 3
  assert.equal(day(f, 6).workRate, 0.5);
  assert.equal(day(f, 6).left, 3); // Dec 12, 19, 26
  assert.equal(day(f, 6).expected, 450); // 300 × 0.5 × 3
  assert.equal(f.rest, 900);
  assert.equal(f.soFar, 100);
});

test("two entries on one day are one day worked", () => {
  const entries = [shift("2026-12-04", 100), shift("2026-12-04", 50), shift("2026-11-27", 150)];
  const f = forecastMonth(entries, opts());
  assert.equal(day(f, 5).daysWorked, 2);
  assert.equal(day(f, 5).averageTakeHome, 150);
  assert.equal(f.shifts, 3);
  assert.equal(f.daysWorked, 2);
});

test("today is still to come until it's logged", () => {
  // Thursdays Dec 3 worked; today is Thursday Dec 10.
  const before = forecastMonth([shift("2026-12-03", 120)], opts());
  assert.equal(day(before, 4).left, 4); // Dec 10, 17, 24, 31
  assert.equal(day(before, 4).timesSeen, 1); // just Dec 3
  const after = forecastMonth([shift("2026-12-03", 120), shift("2026-12-10", 80)], opts());
  assert.equal(day(after, 4).left, 3);
  assert.equal(day(after, 4).timesSeen, 2);
  assert.equal(day(after, 4).averageTakeHome, 100);
  assert.equal(after.soFar, 200);
  assert.equal(after.historyTo, "2026-12-10");
});

test("refunds lower 'so far' but aren't days worked", () => {
  const entries = [shift("2026-12-04", 180), shift("2026-12-05", -50, { kind: "refund" })];
  const f = forecastMonth(entries, opts());
  assert.equal(f.soFar, 130);
  assert.equal(day(f, 6).daysWorked, 0);
  assert.equal(f.shifts, 1);
});

test("personal cash counts only when the workspace shows it", () => {
  const entries = [shift("2026-12-04", 180, { w2: { unreportedCash: 20 } })];
  assert.equal(forecastMonth(entries, opts()).soFar, 180);
  const withCash = forecastMonth(entries, opts({ includePersonalCash: true }));
  assert.equal(withCash.soFar, 200);
  assert.equal(day(withCash, 5).averageTakeHome, 200);
});

test("only the last 90 days count as history", () => {
  // Counting Dec 10 as day 1, Sep 12 is day 90 and Sep 11 is day 91.
  const f = forecastMonth([shift("2026-09-11", 999), shift("2026-09-12", 100)], opts());
  assert.equal(f.historyFrom, "2026-09-12");
  assert.equal(f.shifts, 1);
  assert.equal(day(f, 6).averageTakeHome, 100); // Sep 12 2026 is a Saturday
  assert.equal(day(f, 5).daysWorked, 0);
});

test("history starts at the first shift, not 90 days back", () => {
  // Started three weeks ago and worked every Friday since: 100%, not 3 of 13.
  const entries = ["2026-11-20", "2026-11-27", "2026-12-04"].map((d) => shift(d, 150));
  const fri = day(forecastMonth(entries, opts()), 5);
  assert.equal(fri.timesSeen, 3);
  assert.equal(fri.workRate, 1);
});

test("'today' is the workspace's day, not the server's", () => {
  // 7 AM UTC on Dec 11 is still 11 PM Dec 10 in Los Angeles.
  const utc = DateTime.fromISO("2026-12-11T07:00", { zone: "utc" });
  const f = forecastMonth([shift("2026-12-04", 180)], opts({ now: utc }));
  assert.equal(f.historyTo, "2026-12-09");
  assert.equal(day(f, 5).left, 3);
});

test("confidence: low, medium, high", () => {
  // 7 shifts: low.
  const seven = Array.from({ length: 7 }, (_, i) => shift(NOW.minus({ days: i + 1 }).toISODate(), 100));
  assert.equal(forecastMonth(seven, opts()).confidence, "low");
  // 10 shifts over 2 weeks: medium (too little history for high).
  const ten = Array.from({ length: 10 }, (_, i) => shift(NOW.minus({ days: i + 1 }).toISODate(), 100));
  assert.equal(forecastMonth(ten, opts()).confidence, "medium");
  // Two shifts a week for 9 weeks: high.
  const steady = [];
  for (let w = 0; w < 9; w++) {
    steady.push(shift(NOW.minus({ weeks: w, days: 1 }).toISODate(), 100));
    steady.push(shift(NOW.minus({ weeks: w, days: 2 }).toISODate(), 100));
  }
  assert.equal(forecastMonth(steady, opts()).confidence, "high");
  // 9 weeks of history but shifts in only 3 of them: medium.
  const bunched = [shift(NOW.minus({ weeks: 8, days: 1 }).toISODate(), 100)];
  for (let i = 1; i <= 10; i++) bunched.push(shift(NOW.minus({ days: i }).toISODate(), 100));
  assert.equal(forecastMonth(bunched, opts()).confidence, "medium");
});

test("no shifts: nothing to come, low confidence", () => {
  const f = forecastMonth([], opts());
  assert.equal(f.soFar, 0);
  assert.equal(f.rest, 0);
  assert.equal(f.total, 0);
  assert.equal(f.confidence, "low");
  assert.equal(f.historyFrom, null);
  assert.equal(f.historyTo, null);
});

test("next month's entries and last month's don't count as so far", () => {
  const entries = [shift("2026-11-30", 100), shift("2026-12-04", 180), shift("2027-01-02", 500)];
  assert.equal(forecastMonth(entries, opts()).soFar, 180);
});

// 8 weeks of Fridays ($200) and Saturdays ($250), Oct 16 – Dec 5.
const fridaysAndSaturdays = () => {
  const entries = [];
  for (let w = 0; w < 8; w++) {
    entries.push(shift(DateTime.fromISO("2026-12-04").minus({ weeks: w }).toISODate(), 200));
    entries.push(shift(DateTime.fromISO("2026-12-05").minus({ weeks: w }).toISODate(), 250));
  }
  return entries;
};

test("goal check: short by, more shifts at your average day, best days", () => {
  const f = forecastMonth(fridaysAndSaturdays(), opts());
  assert.equal(f.confidence, "high");
  assert.equal(f.soFar, 450);
  assert.equal(f.rest, 1350); // 3 × 200 + 3 × 250
  const check = checkGoal(f, 2000);
  assert.equal(check.onTrack, false);
  assert.equal(check.shortBy, 200);
  assert.equal(check.averageDay, 225);
  assert.equal(check.moreShifts, 1);
  assert.deepEqual(check.bestDays.map(weekdayName), ["Sat", "Fri"]);
  assert.equal(checkGoal(f, 3000).moreShifts, 6); // 1,200 ÷ 225 = 5.3 → 6
  // Home's own "so far" can stand in for the forecast's.
  assert.equal(checkGoal(f, 2000, 500).shortBy, 150);
});

test("goal check: on track, no goal, or too little history", () => {
  const f = forecastMonth(fridaysAndSaturdays(), opts());
  assert.deepEqual(checkGoal(f, 1800), { onTrack: true, over: 0 });
  assert.deepEqual(checkGoal(f, 1500), { onTrack: true, over: 300 });
  assert.equal(checkGoal(f, null), null);
  assert.equal(checkGoal(f, 0), null);
  const thin = forecastMonth([shift("2026-12-04", 200)], opts());
  assert.equal(checkGoal(thin, 2000), null);
});

test("goal check: best days are ones still to come, worked at least twice", () => {
  // Sunday Nov 29 paid $900 once: not enough to call it a best day.
  const f = forecastMonth([...fridaysAndSaturdays(), shift("2026-11-29", 900)], opts());
  const check = checkGoal(f, 5000);
  assert.deepEqual(check.bestDays.map(weekdayName), ["Sat", "Fri"]);
});

test("W-2 settings keep a monthly goal next to the pay period goal", () => {
  const { W2Settings } = require("../shared/schemas/settings.ts");
  const parsed = W2Settings.parse({ incomeTargetPerPeriod: 900, incomeTargetPerMonth: 2500 });
  assert.equal(parsed.incomeTargetPerMonth, 2500);
  assert.equal(parsed.incomeTargetPerPeriod, 900);
});

if (failures > 0) {
  console.log(`\n${failures} failed`);
  process.exit(1);
}
