# Handoff: sales, tip % and covers (feature 2, 2026-12-07)

Branch `invoicing`. Built in steps 2.1–2.5 of [PLAN-server-features.md](PLAN-server-features.md).
**Everything below is uncommitted and undeployed.** The owner runs commits and deploys.
Feature 1 (tip-outs, [HANDOFF-tipouts.md](HANDOFF-tipouts.md)) isn't committed either and shares files with this one, so **commit both together with the commands below** instead of the ones in HANDOFF-tipouts.md.

## What it does (W-2 workspaces with tip income)

- **Settings → Tip income:** two new switches, both off by default.
  - **Sales**: the shift's total sales, for tip %.
  - **Covers**: how many guests you served.
  - The tip-out rule can now be **"A % of my sales"** as well as "A % of my tips".
- **Add entry:** Sales and Covers boxes (covers are whole numbers). A line under them as you type, for example "Tip % 15.0% · $7.50 tips per cover", and the tip-out line reads "You keep $144.00 of $180.00 in tips (80%) after tipping out $36.00".
- **Math (`shared/restaurantNumbers.ts`):**
  - Tip % = tips made (card + reported cash) ÷ sales. Share kept = tips kept ÷ tips made ($144 of $180 = 80%); it needs no sales. (Changed after the commit, 2026-12-07: it replaced a "% kept" = kept tips ÷ sales.)
  - Tips per cover = tips made ÷ covers; sales per cover = sales ÷ covers.
  - Over many shifts: all tips ÷ all sales, so a big night weighs more than a slow one.
  - A shift with no sales or covers entered is left out, never counted as 0.
  - None of it changes pay, totals or taxes.
- **Entries grid:** Sales, Covers and Tip % columns with totals, and a "Tip performance" line under the table (Tip %, "Tips kept $X of $Y (N%)" when there are tip-outs, tips per cover, sales per cover).
- **Voice:** "sold 1,200, 8 covers, 180 in card tips" fills Sales, Covers and Card tips. "Made 270" still asks where it goes. Sales or covers said when those boxes are off are dropped, never asked about as money.
- **Also changed:** every money cell in the entries grid now has thousands commas ("$1,000.00", not "$1000.00"), matching the totals row.

## Checked

- `node scripts/run-tests.cjs` passes 47/47. New: `scripts/test-restaurant-numbers.cjs`; a sales/covers test in `scripts/test-voice-entry.cjs`.
- The app and server code both compile cleanly.
- Browser preview and iPhone 17 simulator (Safari, a temporary page, deleted since):
  - Grid: Dec 4 20.0%, Dec 5 10.0%, Dec 6 "--"; totals $2,000.00 sales, 20 covers, 15.0%; line "Tip % 15.0% · 13.5% kept · Tips per cover $10.00 · Sales per cover $50.00".
  - Form: $180 tips, $1,200 sales, 24 covers, 3% of sales rule → tipped out $36.00, "Tip % 15.0% · $7.50 tips per cover", and the tip-out line reads "You keep $144.00 of $180.00 in tips (80%) after tipping out $36.00", "You keep $144.00".
  - Settings: the Sales/Covers switches and "A % of my sales" rule.

## Not checked

- **Saving a real shift with sales or covers while signed in.** It needs the functions deploy first: the server's entry check must know the new fields.
- **Voice against Claude.** 6 new sentences in `scripts/voice-entry-cases.json` (12 with feature 1's). Run with:
  `ANTHROPIC_API_KEY=… node scripts/eval-voice-entry.cjs`
- **The voice button on a real phone** (needs the deploy).

## Commit features 1 and 2 together (leave out the iOS project file and HANDOFF-voice.md)

**Replaced:** feature 3 shares these files, so commit all three from [HANDOFF-forecast.md](HANDOFF-forecast.md) instead.

```bash
git add shared/tipOuts.ts shared/restaurantNumbers.ts shared/computeEntry.ts shared/entryVisibility.ts shared/schemas/entry.ts shared/schemas/settings.ts shared/voiceEntry.ts frontend/app/app/settings/W2Settings.tsx frontend/components/entry-form.tsx frontend/components/entries-grid.tsx frontend/components/entry-cell-editors.tsx frontend/components/earnings-page.tsx frontend/components/yearly-earnings-gauge-card.tsx frontend/lib/voiceAskAnswer.ts frontend/lib/voiceEntryFill.ts backend/functions/src/services/taxEstimateService.ts backend/functions/src/services/voiceEntryService.ts scripts/test-tip-outs.cjs scripts/test-restaurant-numbers.cjs scripts/test-voice-entry.cjs scripts/test-voice-ask.cjs scripts/voice-entry-cases.json PLAN-server-features.md HANDOFF-tipouts.md HANDOFF-sales-tip-percent.md
```

```bash
git commit -m "Server features: tip-outs and tips from others; sales, covers and tip % on shifts, grid and voice" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

```bash
git push origin invoicing:main
```

## Deploy (after the commit)

Functions and hosting both changed (entry check, voice prompt, tax estimate).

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

The iPhone app: rebuild after deleting `frontend/.next` (new Tailwind classes go missing otherwise; the "Tip performance" line's spacing did in this check), then `npx cap copy ios` from `frontend`.

## Next

Feature 3, the monthly weekday forecast, starts at step 3.1 in the plan.
