# Handoff: tip-outs and tips from others (feature 1, 2026-12-07)

Branch `invoicing`. Built in steps 1.1–1.6 of [PLAN-server-features.md](PLAN-server-features.md).
**Everything below is uncommitted and undeployed.** The owner runs commits and deploys.

## What it does (W-2 workspaces with tip income)

- **Settings → Tip income:** two switches, both off by default.
  - **Tip-outs**, with an optional "Fill in the tip-out for me: A % of my tips" plus a percent.
  - **Tips you get from others**.
- **Add entry:**
  - **Tipped out** box. Your rule fills it in, with a hint like "(3% of tips)", until you type over it.
  - **Tips you got from others** box.
  - A line like "You keep $180.00 in tips after tipping out $30.00 and getting $10.00 from others".
- **Math (one rule everywhere, `shared/tipOuts.ts`):** kept tips = card tips + reported cash − tipped out + from others, never below $0. A shift's total = hourly pay + kept tips. Shifts without tip-outs are unchanged.
- **Where it shows:**
  - Entries grid: Tipped Out and Tips From Others columns with totals, editable per shift.
  - Yearly earnings card: total is what you kept; a purple "From others" slice; "After $X tipped out."
  - CSV export: Tipped Out and Tips From Others lines.
  - Ask 521's tips answer.
  - Hidden tax estimate: counts tips kept.
- **Voice:** "tipped out 25", "gave the busser 15 and the bar 10", "the servers tipped me out 60" and "no tip-out" fill or empty the boxes.

**One behavior change to know:** Ask 521's W-2 tips answer now includes reported cash tips (it used to count card tips only).

## Checked

- `node scripts/run-tests.cjs` passes 46/46. The new file is `scripts/test-tip-outs.cjs`; `scripts/test-voice-entry.cjs` and `scripts/test-voice-ask.cjs` have new cases.
- The app and server code both compile cleanly.
- Browser preview (temporary pages, deleted since):
  - Settings switches save.
  - The form fills, overrides and clears correctly.
  - Grid shifts total $188 / $160 / $112 = $460, and the yearly card matches.
- iPhone 17 simulator (Safari, same pages):
  - The form fills: $50 cash at 3% gives $1.50, "You keep $48.50".
  - The settings layout and the grid's new columns look right.

## Not checked

- **Saving a real shift with a tip-out while signed in.** It needs the functions deploy first: the server's entry check must know the new fields.
- **The voice eval against Claude** (6 new sentences in `scripts/voice-entry-cases.json`). Run it with:
  `ANTHROPIC_API_KEY=… node scripts/eval-voice-entry.cjs`

## Commit (leave out the iOS project file and HANDOFF-voice.md)

**Replaced:** feature 2 shares these files, so commit all three features from [HANDOFF-forecast.md](HANDOFF-forecast.md) instead.

```bash
git add shared/tipOuts.ts shared/computeEntry.ts shared/entryVisibility.ts shared/schemas/entry.ts shared/schemas/settings.ts shared/voiceEntry.ts frontend/app/app/settings/W2Settings.tsx frontend/components/entry-form.tsx frontend/components/entries-grid.tsx frontend/components/earnings-page.tsx frontend/components/yearly-earnings-gauge-card.tsx frontend/lib/voiceAskAnswer.ts frontend/lib/voiceEntryFill.ts backend/functions/src/services/taxEstimateService.ts backend/functions/src/services/voiceEntryService.ts scripts/test-tip-outs.cjs scripts/test-voice-entry.cjs scripts/test-voice-ask.cjs scripts/voice-entry-cases.json PLAN-server-features.md HANDOFF-tipouts.md
```

```bash
git commit -m "Tip-outs and tips from others: settings, shift form, grid, earnings, voice, kept tips in taxes" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

```bash
git push origin invoicing:main
```

## Deploy (after the commit)

Functions and hosting both changed: the entry check, voice prompt and tax estimate run on the server.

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

```bash
git stash list
```

The iPhone app: rebuild as usual after deleting `frontend/.next` (stale Tailwind classes otherwise), then `npx cap copy ios` from `frontend`.

## Next

Feature 2 (sales, tip %, covers) starts at step 2.1 in the plan. It also unlocks "A % of my sales" for the tip-out rule.
