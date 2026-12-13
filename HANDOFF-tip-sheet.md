# Handoff: log a shift from a tip-out sheet (2026-12-08)

Branch `invoicing`. **Uncommitted and undeployed.** The owner runs commits and deploys.

## What it does (W-2 workspaces with tip income on)

- **Screenshot:** the new receipt button on **Add entry** (next to the mic) → pick 1–3 screenshots of the tip-out summary. The server reads them (Claude Sonnet 5.5, `tipSheetService.ts`); the pictures are never stored.
- **Safari Shortcut:** "Log shift to 521" reads the page and opens `stackin://tip-sheet?d=…` (setup: [docs/tip-sheet-shortcut.md](docs/tip-sheet-shortcut.md), script: [docs/tip-sheet-shortcut.js](docs/tip-sheet-shortcut.js)). The link stays on the phone.
- **Both then:**
  - First time: "Which one is you?" → tap your line. Saved as **Settings → Tip income → Name on tip-out sheet**.
  - A shift already on that date: Replace / Keep both / Cancel.
  - Hours or cash turned on: one short question (hours, cash tips you kept, personal cash), then saved. Nothing turned on: saved straight away.
  - In/out-times mode, missing sales (Sales on), or numbers that don't add up: the Add entry form opens filled in with a note. A guess is never saved.
  - "Logged Dec 6 · $X sales, $Y tips kept" with **Edit** (back into the form) and **Undo**.
- **Math (`shared/tipSheet.ts`):** card tips = the night's charge tips; tipped out = everyone else's lines; kept = your line. With tip-outs off, card tips = your line only.
- Uses the voice daily limit (50/day).

## Checked

- `node scripts/run-tests.cjs`: 49/49 (new: `scripts/test-tip-sheet.cjs`, including the Shortcut script on a copy of the sheet's text).
- App and server compile.
- Browser preview on a temporary page (deleted): line picker, the hours + cash question ($324.20 + $40 cash = $364.20 kept), and saving with no question; the Logged banner shows.

## Not checked

- **Reading a real screenshot with Claude:** needs the functions deploy, or `ANTHROPIC_API_KEY`.
- **Saving through the real Add entry form while signed in**, and Undo/Edit on a real entry.
- **The Shortcut on the real tips site:** the script was written from the screenshot's layout, not the live page.
- **The `stackin://tip-sheet` link** in the iPhone app: needs a new iOS build.

## Commit (leave out the iOS project file)

```bash
git add shared/tipSheet.ts shared/schemas/settings.ts backend/functions/src/services/tipSheetService.ts backend/functions/src/routes/parseVoiceEntry.ts frontend/components/tip-sheet-import.tsx frontend/components/tip-sheet-link-handler.tsx frontend/lib/stores/useTipSheetStore.ts frontend/lib/api/voiceEntryApi.ts frontend/components/entry-form.tsx frontend/app/app/layout.tsx frontend/app/app/settings/W2Settings.tsx scripts/test-tip-sheet.cjs docs/tip-sheet-shortcut.md docs/tip-sheet-shortcut.js HANDOFF-tip-sheet.md
```

```bash
git commit -m "Log a shift from a tip-out sheet: screenshot reader, Safari Shortcut link, one-question save with Undo" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

## Deploy (after the commit)

```bash
firebase deploy --only functions:parseVoiceEntry
```

Then hosting as usual, and a new iOS build for the receipt button and the Shortcut link.
