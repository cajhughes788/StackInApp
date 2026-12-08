# Handoff: monthly forecast (feature 3, 2026-12-07)

Branch `invoicing`. Built in steps 3.1–3.5 of [PLAN-server-features.md](PLAN-server-features.md).
**Everything below is uncommitted and undeployed.** The owner runs commits and deploys.
Features 1 and 2 ([HANDOFF-tipouts.md](HANDOFF-tipouts.md), [HANDOFF-sales-tip-percent.md](HANDOFF-sales-tip-percent.md)) aren't committed either and share files with this one, so **commit all three together with the commands below**.

## What it does (every workspace)

- **The math (`shared/monthForecast.ts`), ServerLife's method:** for each weekday, average take-home on the days you worked it × how often you work it × how many of that weekday are left this month. Month total = so far + that.
  - History: the last 90 days, starting at your first shift in them. Refunds aren't days worked.
  - Today counts as still to come until you log it.
  - Take-home is Home's own day total (tip-outs taken out; personal cash only when that setting is on).
  - Confidence: **low** under 8 shifts or 6 days (no estimate then); **high** with 6+ weeks of history and shifts in at least 3 of every 4 weeks; **medium** in between.
- **Home, "This month" box** (tap the total card open): So far, Rest of month (est.), Month total (est.), confidence, and "From your last N weeks of shifts, by weekday."
  - Self-employed card: replaces "On pace for $X by month end", which comes back while history is too thin.
  - W-2 pay card: the same box under the pay period numbers.
  - Only while the current month / pay period is on screen.
  - Home loads only the period on screen, so the forecast fetches the last 90 days once per workspace per day (`frontend/lib/useMonthForecast.ts`). Shifts added or edited in the period on screen count at once; changes to older shifts show the next day or when the app reopens.
- **Goal check** (when a monthly goal is set): "Short by $380.00: about 2 more shifts at your average day ($198.75)", "Your best days: Sat, Fri", or "On track for your goal, about $120.00 over."
  - **New W-2 setting:** "Income goal per month" in the renamed "Income goals" card, next to the pay period goal (`incomeTargetPerMonth` in W-2 settings).
- **Ask 521:** "How much will I make this month?", "am I going to hit my goal", "how many more shifts do I need" answer from the same forecast and goal check. Only this month; too little history says so.

## Checked

- `node scripts/run-tests.cjs` passes 48/48. New: `scripts/test-month-forecast.cjs` (18 tests, including ServerLife's $180 × 80% × 3 = $432); Ask 521 forecast answers in `scripts/test-voice-ask.cjs`.
- The app and server code both compile cleanly.
- Browser preview and iPhone 17 simulator (Safari, a temporary page with sign-in and the history request faked, deleted since), 9 weeks of sample shifts:
  - W-2: so far $450, rest $1,670, total $2,120, high confidence; $2,500 goal → short by $380, about 2 more shifts, best days Sat, Fri.
  - Self-employed: same estimate; $2,000 goal → 106%, on track, about $120 over; the old pace line hidden.
  - Too little history: So far only, with the fallback line (self-employed keeps the straight-line pace).
  - The W-2 "Income goals" card with both goals.

## Not checked

- **Signed in with real data.** The forecast's 90-day fetch, and saving the W-2 monthly goal (the server checks settings against the shared schema), need the functions deploy.
- **Ask 521 against Claude.** 6 new sentences in `scripts/voice-ask-cases.json`. Run with:
  `ANTHROPIC_API_KEY=… node scripts/eval-voice-ask.cjs`
  (Feature 1 and 2's voice sentences are also unrun: `node scripts/eval-voice-entry.cjs`.)

## Commit features 1, 2 and 3 together (leave out the iOS project file and HANDOFF-voice.md)

```bash
git add shared/tipOuts.ts shared/restaurantNumbers.ts shared/monthForecast.ts shared/computeEntry.ts shared/entryVisibility.ts shared/schemas/entry.ts shared/schemas/settings.ts shared/voiceEntry.ts shared/voiceAsk.ts frontend/app/app/settings/W2Settings.tsx frontend/components/entry-form.tsx frontend/components/entries-grid.tsx frontend/components/entry-cell-editors.tsx frontend/components/earnings-page.tsx frontend/components/yearly-earnings-gauge-card.tsx frontend/components/income-gauge.tsx frontend/components/income-streams-overview.tsx frontend/components/month-forecast-block.tsx frontend/components/ask-521.tsx frontend/lib/useMonthForecast.ts frontend/lib/voiceAskAnswer.ts frontend/lib/voiceAskData.ts frontend/lib/voiceEntryFill.ts backend/functions/src/services/taxEstimateService.ts backend/functions/src/services/voiceEntryService.ts backend/functions/src/services/voiceAskService.ts scripts/test-tip-outs.cjs scripts/test-restaurant-numbers.cjs scripts/test-month-forecast.cjs scripts/test-voice-entry.cjs scripts/test-voice-ask.cjs scripts/voice-entry-cases.json scripts/voice-ask-cases.json PLAN-server-features.md HANDOFF-tipouts.md HANDOFF-sales-tip-percent.md HANDOFF-forecast.md
```

```bash
git commit -m "Server features: tip-outs, sales/covers/tip %, and a weekday-by-weekday month forecast with goal check on Home and in Ask 521" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

```bash
git push origin invoicing:main
```

## Deploy (after the commit)

Functions and hosting both changed (entry and settings checks, voice and Ask 521 prompts, tax estimate).

```bash
git stash push -m "wip before deploy"
```

```bash
cd frontend && rm -rf .next && npm run build && cd ..
```

```bash
firebase deploy --only functions,hosting
```

```bash
git stash pop
```

The iPhone app: rebuild after deleting `frontend/.next` (new Tailwind classes go missing otherwise), then `npx cap copy ios` from `frontend`.

## Later (from the plan, not planned yet)

Scheduled shifts feeding the forecast; shift types and sections; tip-out recipients; service charges.
