# Plan: server features (tip-outs, restaurant numbers, forecast)

Started 2026-12-07 on branch `invoicing`. Based on the ServerLife audit (ServerLife help center, articles dated 2026-10-28).
Built one step at a time; each step is shown to the owner before the next one starts. The owner commits and deploys.

**Progress (uncommitted, undeployed):** 1.1 ✓ · 1.2 ✓ · 1.3 ✓ · 1.4 ✓ · 1.5 ✓ (eval not run) · 1.6 ✓ (2026-12-07). Feature 1 done — see HANDOFF-tipouts.md. 2.1 ✓ (data + math; "% of sales" rule option moves to 2.2 with the sales box). 2.2 ✓ · 2.3 ✓ · 2.4 ✓ (6 new voice sentences, eval not run) · 2.5 ✓. Feature 2 done — see HANDOFF-sales-tip-percent.md (commit features 1 and 2 together from there). 3.1 ✓ · 3.2 ✓ (both Home cards: self-employed goal card and the W-2 pay card, owner chose both). 3.3 ✓ (goal check; W-2 gets its own monthly goal setting, owner chose it). 3.4 ✓ (Ask 521 "forecast" topic; 6 new Ask sentences, eval not run). 3.5 ✓. Feature 3 done — see HANDOFF-forecast.md, which commits all three features together. All planned steps done.
Deploy needs hosting + functions (the tax estimate reads kept tips on the server).

The order matters: forecast numbers are only right once tip-outs are counted, and the "% of sales" tip-out rule needs the sales box.

---

## Feature 1: Tip-outs and tips from others (W-2 workspaces)

Settled with the owner:
- **What you keep** = tips you made (card tips + cash tips) − tipped out + tips you got from others.
- For most servers nobody tips them in, so it is just tips minus tip-out.
- Boxes are labelled **"Tipped out"** and **"Tips you got from others"**.
- Both switches are off by default. "Tips you got from others" stays hidden unless turned on.
- Not in scope: who you tipped out to (busser, bar, host), and service charges.

### 1.1 Data and math (nothing visible yet)
- **Entry fields:** `w2.tipOut` and `w2.tipIn`, both optional and ≥ 0. Missing means $0, so past shifts don't change.
- **Settings:** `askTipOut`, `askTipIn`, and `tipOutRule` = { basis: "tips" | "sales", percent }. The "sales" basis is unlocked in 2.1.
- **Shift totals:** `computeEntry` gives day total = hourly pay + card tips + reported cash − tipped out + tips from others, never below $0. The taxable total follows the same rule.
- **Shared helper:** `getKeptTips(entry)` so every screen counts tips the same way.
- **Inline edits:** `w2.tipOut` and `w2.tipIn` are added to the grid's inline-edit list.
- **Tests:** server and tip-pool cases, plus a check that old shifts give the same numbers as before.

### 1.2 Settings screen
- Under the tipped-employee section: an "Ask for tip-out" switch, with an optional auto-fill rule (% of tips; % of sales once feature 2 is in).
- An "Ask for tips from others" switch.

### 1.3 Add / edit shift form
- "Tipped out" box, filled from the rule (card + cash tips × %), always editable.
- "Tips you got from others" box, when switched on.
- The total preview shows what you keep.

### 1.4 Everywhere tips are shown or counted
- Entries grid: new columns and totals row.
- Period summary.
- Earnings page and CSV export.
- Ask 521's "how much in tips" answer.
- Pay stub check.
- Hidden tax estimate: reported tips = tips you keep, because the IRS has you report only the tips you keep.

### 1.5 Voice
- "Tipped out 25" and "got 40 from the bar" fill the boxes.
- Add test sentences to `scripts/voice-entry-cases.json` and run the eval.

### 1.6 Check on the iPhone simulator, then write the handoff notes for commit and deploy

---

## Feature 2: Sales, tip %, covers (W-2 workspaces)

### 2.1 Data and math
- **Entry fields:** `w2.sales` and `w2.covers`, both optional. Blank is never counted as 0.
- **Settings:** `askSales` and `askCovers`.
- **Shared helpers:**
  - Tip % = tips ÷ sales × 100, before and after tip-out.
  - Tips per cover and sales per cover.
  - Averages count only shifts that have the number.
- Turns on the "% of sales" tip-out rule.
- These numbers never change pay or taxes.

### 2.2 Settings switches and form boxes

### 2.3 Show the numbers
- On each shift: tip %.
- In the period summary: tip % before and after tip-out, tips per cover, sales per cover.
- Grid columns.

### 2.4 Voice: "sold 1,200, 8 covers". Add test sentences.

### 2.5 Check on the simulator, then write the handoff notes

---

## Feature 3: Monthly forecast (every workspace)

### 3.1 Forecast math (shared, tested)
- Look at the last 90 days of shifts, leaving out refunds.
- For each weekday: average take-home on days you worked it × how often you work it (days worked ÷ times that weekday came up) × how many of that weekday are left this month.
- **Monthly total** = so far + remaining.
- **Confidence:** Low until at least 8 shifts across 6 days. Medium and High depend on how many weeks of history there are and how evenly it is spread.
- Take-home uses the same day totals as Home, including the personal-cash setting.
- Tests include ServerLife's own example: $180 Fridays × 80% × 3 left = $432.

### 3.2 Home goal card
- Replaces today's straight-line projection (`computeGoalPace`: total ÷ days passed × days in month).
- Shows "So far", "Rest of month (est.)", "Month total (est.)" and the confidence label.
- Falls back to today's projection when there's too little history.

### 3.3 Goal check
- When a monthly goal is set: "Short by $X", "about N more shifts", and "your best days: Fri, Sat".

### 3.4 Ask 521
- "How much will I make this month?" answers from the forecast.

### 3.5 Check on the simulator, then write the handoff notes

---

## Later, not planned yet
- Scheduled shifts feeding the forecast.
- Shift types and sections (lunch, dinner, patio).
- Tip-out recipients.
- Service charges.
