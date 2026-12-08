# Handoff: voice entry fixes + voice on Add expense (2026-11-16)

Branch `invoicing`. Last commit `be841b7`. **Everything below is uncommitted and undeployed.**
The owner runs commits and deploys (see memory: owner-deploy-workflow). Never `npm audit fix --force`.
One feature at a time; give a plain breakdown and wait for approval before building anything new.

## Part A: Add entry voice fixes. Finished and tested, ready to commit

The user approved and tested these on the iPhone 17 Pro simulator.

1. **Filled-in note buttons** (`frontend/components/entry-form.tsx`)
   - **X** undoes the voice fill. `voiceUndoRef` holds the form as it was before voice first filled it.
   - **Fix by voice** button inside the note. The header mic does the same thing while the note shows (`voiceFixingRef`).
2. **Fix by voice is aware of the form**
   - The request carries `current` (what's on the form, plus open questions as `unsure`). It's built by `voiceCurrentFor()` in `frontend/lib/voiceEntryFill.ts`.
   - The reply replaces only the fields that were said.
   - `remove: target[]` empties boxes ("no cash"). The server strips `unsure`/`tipsUnsure` from `remove`.
   - An open question stays unless the fix places or re-asks that amount.
3. **Time reading** (prompt in `backend/functions/src/services/voiceEntryService.ts`)
   - Repairs misheard times: "worked to 47 to 1121" becomes 14:47–23:21, and "for" is read as 4.
   - When AM/PM isn't said: starts 1–5 are PM, 6–11 are AM.
   - `timesUnclear` makes the app show "Didn't catch the times…".
   - An amount of 0 is filtered out before the schema check.
4. **Listening cut off early** (`frontend/ios/App/App/NativeSpeechPlugin.swift`, `frontend/hooks/useSpeechCapture.ts`)
   - Listening now ends after 2.5 s with no talking, judged by mic sound level against an adaptive room level, not just by when words come back.
   - Checked by a 0.2 s timer. `SILENCE_MS` = 2500.
5. **Mic doubles as the stop button** while listening: pulsing green, square icon, calls `speech.done`. A hint line was added to the listening box.

- Shared schema (`shared/voiceEntry.ts`) adds `VoiceEntryCurrentSchema`, request `current?`, and result `timesUnclear` (default false) and `remove` (default []).
- Tests: `scripts/test-voice-entry.cjs` is at 19 tests and passing. `node scripts/run-tests.cjs` shows 39/39 files passing.
- Test sheet: `scripts/voice-entry-cases.json` has 57 sentences (17 new: garbled times plus 8 fix cases). The eval supports `current`, `remove` and `timesUnclear`.
- The last 3 eval runs scored 57/57, 56/57 and 57/57. The Venmo-split case now accepts category `services`.
- Fix #4 from the plan ("ask before putting a bare amount into tips") was **dropped**: the parser already asks.

Suggested commit message: "Voice entry: undo and Fix by voice, misheard times, end on real quiet, mic stops"
(This needs the voice-expense files left out, or committed separately. See Part B.)

## Part B: voice on Add expense. Approved, about 50% built

The breakdown the user approved:
- Mic on Add expense; same note with Heard, X undo, Fix by voice, and Save inside the note.
- It fills date, amount, vendor and description.
- Category order: **said** first (user-visible deviation: said beats learned), then **learned** (bank review `plaidMerchantMemory`, then the phone's `useExpenseMemoryStore` patterns), then the **AI guess**, shown as "suggested — check it".
- If no category fits, it shows buttons with up to 4 recent categories.
- Miles go to the vehicle category in mileage mode, and the app computes the amount from the mileage rate.
- Parking goes to Parking & Tolls.
- "Each way" / round trip shows a question: N×2 miles or N miles.
- Gas plus miles: the amount is skipped with a note, because the mileage rate covers it.
- Repeats is never turned on, and no receipt is attached.
- Implementation deviation: it runs on the **same server function** as voice entries. Requests with `kind: "expense"` go through `parseVoiceEntry`, with no new function or URL, and share the 50/day cap via `reserveVoiceFill`.

### Done (type-checks; not run against Claude yet)
- `shared/voiceExpense.ts`: request (kind, transcript, today, workspaceId, categories, vehicleCategory, current?) and result (isExpense, date, amount, vendor, description, category, categorySource said|learned|suggested|null, miles, roundTrip, parkingAndTolls).
- `backend/functions/src/services/voiceExpenseService.ts`:
  - Prompt and JSON schema; the model also returns `categoryHow` said|likely|unsure.
  - `learnedCategoryLookup(workspaceId)` reads `workspaces/{id}/plaidMerchantMemory/{normalizePlaidMerchantKey(vendor,vendor)}` and also tries a "the " variant. It counts only `isBusiness` records that have `expenseCategory`.
  - `parseVoiceExpenseWith(client, request, lookup, thinking)` is exported so the eval can pass in fake learned merchants.
- `voiceEntryService.ts` now exports `VOICE_MODEL`, `VOICE_THINKING` and `getVoiceClient()`.
- `backend/functions/src/routes/parseVoiceEntry.ts`: `kind === "expense"` → validate → `assertWorkspaceMembership` → `reserveVoiceFill` → `parseVoiceExpense`.
- `frontend/lib/api/voiceEntryApi.ts`: `parseVoiceExpense()` posts to the same URL.
- `frontend/lib/voiceExpenseFill.ts`: `planExpenseFill(result, ctx)` (category order, mileage/round-trip/parking rules, category question), `voiceExpenseCurrentFor()` and `voiceExpenseHints()`. **Not type-checked yet.**

### Left to do
1. Run `cd frontend && npx tsc --noEmit -p .` and fix anything in `voiceExpenseFill.ts`.
2. Write unit tests in `scripts/test-voice-expense.cjs`, copying the ts-node and alias header from `scripts/test-voice-entry.cjs`. Cover:
   - category order: said > bank learned > phone learned > suggested > question
   - round-trip question
   - miles with mileage off → skipped
   - gas plus miles → amount skipped
   - parking alone → amount
   - fix mode doesn't ask about category
   - `voiceExpenseCurrentFor`
3. **`frontend/components/expense-form.tsx` integration.** Mirror `entry-form.tsx`'s voice block.
   - `useSpeechCapture`, header mic / green stop button, listening box, "Filling in the form…", Heard line, questions, notes, and a filled note with X undo, Fix by voice and a Save expense submit button.
   - Categories: `getVisibleExpenseCategoryOptions(customExpenseCategories, visibilityContext)`.
   - Vehicle label: the option where `isVehicleTransportationCategory(normalizeExpenseCategoryLabel(opt, custom))` is true.
   - Phone learned: `getSelectableAutoAccount(vendor)`.
   - Recent categories: `[...useExpenseMemoryStore.getState().memory.accounts].reverse()`.
   - Hints: `memory.vendors` plus the categories.
   - Applying a plan: set `account` directly (not via `updateAccount`). For vehicle, set `vehicle.mode` (don't call `writeVehicleModePreference`) and fill `vehicle.mileage` {vendor, businessMiles, parkingAndTolls, description with `descriptionIsManual: true` only when a description was said} or `vehicle.directExpense`. Otherwise fill `generic`.
   - In fix mode, only overwrite fields the reply has.
   - Show category provenance in the note: "Category: X (from your past expenses)" or "(suggested — check it)".
   - Block submit while questions are open (like `entry-form`).
   - Reset voice state and undo ref on clear and save.
   - Wake the server with `wakeVoiceEntry()` when the mic opens.
4. Eval:
   - Create `scripts/voice-expense-cases.json`: about 30 sentences, including a `learned` map for fake bank merchants. Cover gas/Shell, supplies, Target-unsure, mileage, each-way, parking, a learned merchant, an unknown merchant, and fixes ("make that 52", "it was Chevron", "that was supplies").
   - Write `scripts/eval-voice-expense.cjs`, modelled on `scripts/eval-voice-entry.cjs` and calling `parseVoiceExpenseWith`.
   - Run with `ANTHROPIC_API_KEY="$(cd backend/functions && firebase functions:secrets:access ANTHROPIC_API_KEY 2>/dev/null)" node scripts/eval-voice-expense.cjs --thinking=off`. Never print the key.
5. Build for Xcode:
   - `cd frontend && export LANG=en_US.UTF-8 LC_ALL=en_US.UTF-8 && rm -rf .next && npm run build && npx cap sync ios`
   - The LANG export is needed or CocoaPods crashes. Delete `.next` or new Tailwind classes go missing.
   - The user runs the app from Xcode themselves on the **iPhone 17 Pro** simulator.
6. Update memory (`voice-entry.md`) and tell the user: deploy functions, rebuild in Xcode, and commit.

## Later voice steps (all approved as ideas; one at a time, breakdown first)
Mileage and receipts polish, invoices/quotes by voice, booking ("book Jenna Thursday at 2", "move my 3 to 4"), new client by voice, questions and navigation on Home (the app does all the math), bank-review categorizing by voice, and Siri / Action Button / widget last.
Never use voice for charging cards, settings, sign-up or taxes.
