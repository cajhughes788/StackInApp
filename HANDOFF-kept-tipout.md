# Tip-out from "charge tips you kept"

**Settings → Tip income → Tip-outs → Fill in the tip-out for me** has a new choice: **From the charge tips I kept**.

With it picked, Add entry shows **Total charge tips** and **Charge tips you kept**. Tipped out is shown as a line, worked out as total − kept. If kept is more than the total, the form says "Can't be more than your total charge tips" and won't save.

**What's stored doesn't change:** shifts still save `tips` and `tipOut`. The new choice is saved as `tipOutRule: { basis: "kept", percent: 0 }`.

**Voice:** "kept 324" fills the kept box (new voice target `keptCardTips`). "Tipped out 50" and the tip-sheet import still set the tip-out directly. The kept box then shows total − tip-out until it's typed in.

## Checked
- `node scripts/run-tests.cjs`: 50/50 pass. New test: "tipped out from the charge tips you kept".
- Frontend and backend `tsc` are clean.
- Preview at phone size:
  - 996.40 total and 324.20 kept shows "Tipped out $672.20" and "You keep $324.20 of $996.40 (33%)".
  - A kept amount of 1000 shows the error.

## Not checked
- Saving a real shift while signed in.
- Voice "kept 324" against the deployed model.

## Deploy: all functions before hosting
The server checks settings with the shared schema (`saveSettings`, `getAppBootstrap`, pay stubs). Until the functions are deployed, picking the new choice would fail to save.

Steps, in order:
1. `firebase deploy --only functions`
2. Hosting deploy.
3. New iOS build.

## Commit
```bash
git add shared/schemas/settings.ts shared/tipOuts.ts shared/entryVisibility.ts shared/voiceEntry.ts backend/functions/src/services/voiceEntryService.ts frontend/lib/voiceEntryFill.ts frontend/components/entry-form.tsx frontend/app/app/settings/W2Settings.tsx scripts/test-tip-sheet.cjs HANDOFF-kept-tipout.md
```
These files also hold the uncommitted tip-sheet work (`HANDOFF-tip-sheet.md`), so commit that first or together.
