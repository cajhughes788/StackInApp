// /components/entry-form.tsx
"use client";
import { useState, useCallback, useMemo, useEffect, useRef } from "react";
import { Plus, Minus, X, Mic, Square } from "lucide-react";
import { debounce } from "@/lib/timing";
import { formatCurrency, getLocalDateInputValue } from "@/lib/helpers";
import {
    categoryLabels,
    draftSum,
    emptyBreakdownDraft,
    parseMoney,
    getSplitCategories,
    paymentCategoryConfig,
    rebalanceBreakdownDraft,
    type BreakdownDraft,
} from "@/lib/incomeBreakdown";
import { createProfileTrace } from "@/lib/observability/profileTrace";
import { EntrySchema, IncomeBreakdownSchema, type IncomeCategory, type PaymentMethod, } from "@shared/schemas/entry";
import { EntryFormVisibility, resolveEntryFormVisibility, } from "@shared/entryVisibility";
import { getCurrentEntryPeriod } from "@shared/payPeriods";
import { isProcessingFeeTrackingOn } from "@shared/processingFees";
import { keptTipsFrom, suggestTipOut, tipOutFromKept } from "@shared/tipOuts";
import { getShiftRestaurantNumbers, keptShare } from "@shared/restaurantNumbers";
import { useEntriesStore } from "@/lib/stores/useEntriesStore";
import { useSettingsStore } from "@/lib/stores/useSettingsStore";
import * as entriesService from "@/lib/domain/entriesService";
import * as recurringRulesService from "@/lib/domain/recurringRulesService";
import { RecurringCadenceFields } from "@/components/recurring-cadence-picker";
import IncomeNameInput from "@/components/income-name-input";
import { canonicalIncomeName, getSavedIncomeNames, saveNewIncomeNames } from "@/lib/incomeNames";
import type { RecurringCadence, RecurringIncomeSource } from "@shared/schemas/recurringRule";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Switch } from "@/components/ui/switch";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { SettingsDocSchema } from "@shared/schemas/settings";
import { debugLog, debugRender } from "@/lib/debugLoop";
import { useWorkspaceStore } from "@/lib/stores/useWorkspaceStore";
import { useSelectedPeriod } from "@/lib/stores/usePeriodSelectionStore";
import { CUSTOM_POSITION_ID, CUSTOM_POSITION_TITLE, getRateOptions } from "@shared/hourlyRates";
import { useSpeechCapture } from "@/hooks/useSpeechCapture";
import { parseVoiceEntry, wakeVoiceEntry } from "@/lib/api/voiceEntryApi";
import { planVoiceFill, voiceCurrentFor, voiceFieldsFor, voiceHintsFor, VOICE_SOURCE_FIELDS, type VoiceAmountField, type VoiceQuestion } from "@/lib/voiceEntryFill";
import { useVoiceEntryStore } from "@/lib/stores/useVoiceEntryStore";
import { useVoiceHandoffStore } from "@/lib/stores/useVoiceHandoffStore";
import { scrollToVoiceReview, VoiceReviewFooter, VoiceReviewLabel, type VoiceAsk } from "@/components/voice-review";
import TipSheetImport, { type TipSheetFill } from "@/components/tip-sheet-import";
import { VoicePauseHint, voiceDoneClass } from "@/components/voice-pause-hint"
function enforceHHMM(raw: string): string {
    const digits = raw.replace(/\D/g, "");
    if (digits.length === 1)
        return digits;
    if (digits.length === 2)
        return digits;
    if (digits.length === 3)
        return `${digits[0]}:${digits.slice(1, 3)}`;
    if (digits.length >= 4)
        return `${digits.slice(0, 2)}:${digits.slice(2, 4)}`;
    return "";
}
/** Last-used in/out AM/PM selections, remembered per device (not per
 * workspace) so a regular PM→PM or AM→PM shift doesn't need re-selecting
 * every time the form mounts, across app restarts and workspace switches. */
const TIME_PERIODS_STORAGE_KEY = "trackd:entry-form:time-periods";
type TimePeriod = "AM" | "PM";
const isTimePeriod = (value: unknown): value is TimePeriod => value === "AM" || value === "PM";
function readStoredTimePeriods(): { inPeriod?: TimePeriod; outPeriod?: TimePeriod } {
    try {
        const raw = window.localStorage.getItem(TIME_PERIODS_STORAGE_KEY);
        if (!raw)
            return {};
        const parsed = JSON.parse(raw);
        return {
            ...(isTimePeriod(parsed?.inPeriod) && { inPeriod: parsed.inPeriod }),
            ...(isTimePeriod(parsed?.outPeriod) && { outPeriod: parsed.outPeriod }),
        };
    }
    catch {
        return {};
    }
}
function writeStoredTimePeriods(inPeriod: string, outPeriod: string) {
    try {
        window.localStorage.setItem(TIME_PERIODS_STORAGE_KEY, JSON.stringify({ inPeriod, outPeriod }));
    }
    catch {
        // storage unavailable — non-fatal, selection just won't persist
    }
}
/** Rate + position for a picked position id (null = default). Hand-typed
 * ("custom") rates are kept as-is; an id that no longer exists in settings
 * (position deleted) falls back to the default rate. */
function resolvePositionRate(settings: Parameters<typeof getRateOptions>[0], positionId: string | null, currentRate: string): {
    positionId: string | null;
    rate: string;
} {
    if (positionId === CUSTOM_POSITION_ID)
        return { positionId, rate: currentRate };
    const options = getRateOptions(settings);
    const option = options.find((o) => o.id === positionId) ?? options[0];
    if (option.id === null)
        return { positionId: null, rate: settings?.w2?.defaultHourlyRate?.toString() ?? currentRate };
    return { positionId: option.id, rate: option.rate.toString() };
}
// W-2 fields: one soft row each, label left and value right.
const W2_ROW = "flex items-center justify-between gap-3 rounded-2xl bg-muted px-4 py-1.5";
const W2_LABEL = "shrink-0 text-sm font-normal text-muted-foreground";
const W2_INPUT = "h-9 w-32 border-0 bg-transparent px-0 text-right text-base font-medium tabular-nums shadow-none focus-visible:ring-0";
/** Width for a big amount input so the "$" sits right beside the number. */
function amountWidth(value: string | undefined): string {
    // Empty shows the "0.00" placeholder, which needs four characters.
    return `${(value ?? "").length || 4}ch`;
}
// Every built-in income source the form takes an amount for — the keys of
// paymentCategoryConfig (lib/incomeBreakdown.ts). Adding a source there
// without adding it here fails to compile (see the check below).
const PAYMENT_REPEAT_FIELDS = ["venmo", "appleCash", "zelle", "checks", "cashApp", "posSales", "cashSales"] as const;
type PaymentField = (typeof PAYMENT_REPEAT_FIELDS)[number];
// Sources that keep a cut (shared/processingFees.ts) — they get a fee box
// when "Track processing fees" is on.
const FEE_FIELDS = ["venmo", "cashApp", "posSales"] as const;
type FeeField = (typeof FEE_FIELDS)[number];
const isFeeField = (field: string): field is FeeField => (FEE_FIELDS as readonly string[]).includes(field);
const emptyFees = (): Record<FeeField, string> => ({ venmo: "", cashApp: "", posSales: "" });
// Compile-time guard: the form's sources and paymentCategoryConfig's keys
// must be the same set.
type _MissingFromForm = Exclude<keyof typeof paymentCategoryConfig, PaymentField>;
type _MissingFromConfig = Exclude<PaymentField, keyof typeof paymentCategoryConfig>;
const _sourcesInSync: [_MissingFromForm, _MissingFromConfig] extends [never, never] ? true : never = true;
void _sourcesInSync;
export default function EntryForm() {
    const workspaceState = useWorkspaceStore((s) => s.state);
    const activeWorkspace = workspaceState.status === "ready"
        ? workspaceState.activeWorkspace
        : null;
    const activeWorkspaceId = workspaceState.status === "ready"
        ? workspaceState.activeWorkspaceId
        : null;
    const selectedPeriod = useSelectedPeriod(activeWorkspaceId);
    const settingsEntry = useSettingsStore((s) => activeWorkspaceId ? s.byWorkspaceId[activeWorkspaceId] : undefined);
    const settings = settingsEntry?.data ?? null;
    const visibility = useMemo<EntryFormVisibility | null>(() => {
        if (!settings || !activeWorkspace)
            return null;
        return resolveEntryFormVisibility(settings, activeWorkspace.type);
    }, [settings, activeWorkspace]);
    // "Receives Tips": a Tips line on every income source — inside the split
    // for Venmo/Apple Pay/Zelle/Checks/Cash App, on top of sales for POS and Cash.
    const tipsEnabled = visibility?.mode === "independent" && visibility.showSourceTips;
    // "Track processing fees": the amount stays the full sale; the fee the
    // processor kept is entered under it.
    const feesEnabled = visibility?.mode === "independent" && isProcessingFeeTrackingOn(settings?.independent);
    // Read by the memoized breakdown handlers below without re-creating them.
    const tipsEnabledRef = useRef(tipsEnabled);
    tipsEnabledRef.current = tipsEnabled;
    /** selectedPeriod is null while viewing the default "Current" period (see
     * usePeriodSelectionStore) — the date input's min/max must still be
     * bounded in that case, or nothing stops the user from typing a date
     * that lands in a different period than the one on screen. Such an
     * entry still saves fine (backend + cache both get it correctly scoped
     * to its own period), but useEntriesStore's applyEntryMutation
     * intentionally won't touch the currently-loaded period's in-memory
     * list for a foreign periodId, so the visible grid/gauge silently
     * doesn't reflect it until the user actually navigates to that period. */
    const rateOptions = useMemo(() => getRateOptions(settings), [settings]);
    const currentEntryPeriodBounds = useMemo(() => {
        if (!settings || !activeWorkspace)
            return null;
        return getCurrentEntryPeriod(settings, activeWorkspace.type);
    }, [settings, activeWorkspace]);
    const dateInputBounds = selectedPeriod ?? currentEntryPeriodBounds;
    const initialNowIso = new Date().toISOString();
    const today = getLocalDateInputValue();
    /** ------------------------------------------------
     * RAW input-only form state
     * ------------------------------------------------ */
    // CHANGE: extended form state to include independent-only fields (independentHours, venmo, appleCash, posSales, cashSales, customIncome)
    const [form, setForm] = useState({
        date: today,
        // W2 earnings
        tips: "",
        reportedCash: "",
        unreportedCash: "",
        // W2 tip-outs. tipOutTouched: the box was typed in, so the settings
        // rule stops filling it (see effectiveTipOut).
        tipOut: "",
        tipOutTouched: false,
        // Charge tips the person kept, when the tip-out is worked out from it
        // (tipOutRule basis "kept"): tipped out = tips − keptCharge.
        keptCharge: "",
        tipIn: "",
        // W2 restaurant numbers (never pay; shared/restaurantNumbers.ts)
        sales: "",
        covers: "",
        // W2 hours/manual
        hours: "",
        rate: settings?.w2?.defaultHourlyRate?.toString() ?? "",
        // null = default rate, CUSTOM_POSITION_ID = hand-typed, else additionalRates id
        positionId: null as string | null,
        // W2 in/out mode
        inTime: "",
        inPeriod: "AM",
        outTime: "",
        outPeriod: "PM",
        // W2 deductions
        breakDeduction: settings?.w2?.autoBreakDeduction ?? false,
        breakMinutes: settings?.w2?.breakMinutesDefault ?? 30,
        appliedCustomDeductions: settings?.w2?.customDeductions
            ? settings.w2?.customDeductions.map((d: {
                label: string;
                amount: number;
            }) => d.label)
            : [],
        // independent-only fields
        independentHours: "",
        venmo: "",
        appleCash: "",
        zelle: "",
        checks: "",
        cashApp: "",
        posSales: "",
        cashSales: "",
        // Tips entered ON TOP of POS / cash sales (paymentCategoryConfig's
        // "salesPlusTips" style) — never taken out of the sales amount.
        posTips: "",
        cashTips: "",
        // Processing fee per fee source — only used when feesEnabled.
        fees: emptyFees(),
        paymentBreakdowns: {
            venmo: emptyBreakdownDraft(),
            appleCash: emptyBreakdownDraft(),
            zelle: emptyBreakdownDraft(),
            checks: emptyBreakdownDraft(),
            cashApp: emptyBreakdownDraft(),
            posSales: emptyBreakdownDraft(),
            cashSales: emptyBreakdownDraft(),
        },
        customIncome: [] as {
            label: string;
            amount: string;
            category: IncomeCategory;
        }[],
        // notes
        notes: "",
        // Added timestamps back into INITIAL state
        // (per user request)
        createdAtLocal: initialNowIso,
        updatedAtLocal: initialNowIso,
    });
    /** keep form defaults aligned with settings changes */
    useEffect(() => {
        if (!settings)
            return;
        debugLog("entry-form", "sync_defaults_from_settings", {
            workspaceId: activeWorkspaceId,
            workspaceType: activeWorkspace?.type ?? null,
        });
        setForm((prev) => ({
            ...prev,
            // Re-resolve against the (possibly edited) settings instead of
            // always snapping back to the default: a background settings
            // refresh must not clobber a picked position or a typed rate.
            ...resolvePositionRate(settings, prev.positionId, prev.rate),
            breakDeduction: settings.w2?.autoBreakDeduction ?? prev.breakDeduction,
            breakMinutes: settings.w2?.breakMinutesDefault ?? prev.breakMinutes,
        }));
    }, [settings]);
    /** restore last-used AM/PM selections after mount (not in the useState
     * initializer, so the prerendered markup and first client render match).
     * Saving happens only in the selects' onChange — an effect keyed on the
     * form values would fire on the first commit with the AM/PM defaults
     * and overwrite the stored choice before this restore lands. */
    useEffect(() => {
        const stored = readStoredTimePeriods();
        if (stored.inPeriod || stored.outPeriod)
            setForm((prev) => ({ ...prev, ...stored }));
    }, []);
    /** keep the entry date inside the viewed (possibly past) period's bounds.
     * selectedPeriod is null when the period selector is back on "current" —
     * that's not "no period", it means today's period, so the date should
     * reset to today rather than being left at whatever past period's date
     * was still sitting in the form. */
    useEffect(() => {
        if (!selectedPeriod) {
            setForm((prev) => (prev.date === today ? prev : { ...prev, date: today }));
            return;
        }
        setForm((prev) => ({
            ...prev,
            date: prev.date < selectedPeriod.start || prev.date > selectedPeriod.end
                ? selectedPeriod.end
                : prev.date,
        }));
    }, [selectedPeriod, today]);
    /** UI-only total — allowed */
    const total = useMemo(() => {
        const t = Number(form.tips || 0);
        const rc = Number(form.reportedCash || 0);
        const uc = Number(form.unreportedCash || 0);
        return t + rc + uc;
    }, [form]);
    // Tip-outs: until the box is typed in, the settings rule fills it from
    // the card + cash tips on the form ("" when there's no rule or no tips).
    const tipOutRule = visibility?.mode === "w2" && visibility.showTipOut ? settings?.w2?.tipOutRule ?? null : null;
    const suggestedTipOut = suggestTipOut(tipOutRule, {
        tips: form.tips,
        reportedCash: form.reportedCash,
        sales: visibility?.mode === "w2" && visibility.showSales ? form.sales : "",
    });
    // "From the charge tips I kept": the kept box decides the tip-out. A
    // tip-out filled another way (voice, a tip sheet) stands until the kept
    // box is typed in.
    const tipOutFromKeptMode = visibility?.mode === "w2" && visibility.showTipOut && visibility.tipOutFromKept;
    const keptChargeTyped = form.keptCharge.trim() !== "";
    const keptResult = tipOutFromKeptMode && keptChargeTyped ? tipOutFromKept(form.tips, form.keptCharge) : null;
    const keptTooMuch = keptResult === "tooMuch";
    const effectiveTipOut = tipOutFromKeptMode
        ? keptChargeTyped
            ? typeof keptResult === "number" ? keptResult.toFixed(2) : ""
            : form.tipOutTouched ? form.tipOut : ""
        : form.tipOutTouched ? form.tipOut : suggestedTipOut != null ? suggestedTipOut.toFixed(2) : "";
    // What the kept box shows: what was typed, else what a filled tip-out implies.
    const keptChargeShown = keptChargeTyped || !form.tipOutTouched || form.tipOut.trim() === "" || form.tips.trim() === ""
        ? form.keptCharge
        : String(Math.max(Math.round((parseMoney(form.tips) - parseMoney(form.tipOut)) * 100) / 100, 0));
    const keptTipsNote = (() => {
        if (visibility?.mode !== "w2")
            return null;
        const tipOut = visibility.showTipOut ? parseMoney(effectiveTipOut) : 0;
        const tipIn = visibility.showTipIn ? parseMoney(form.tipIn) : 0;
        if (!(tipOut > 0) && !(tipIn > 0))
            return null;
        const made = parseMoney(form.tips) + parseMoney(form.reportedCash);
        const kept = keptTipsFrom({ tips: form.tips, reportedCash: form.reportedCash, tipOut, tipIn });
        return { tipOut, tipIn, made, kept, share: keptShare(made, kept) };
    })();
    // Tip % and per-cover for this shift, as it would save (shared/restaurantNumbers.ts).
    const shiftNumbers = (() => {
        if (visibility?.mode !== "w2" || (!visibility.showSales && !visibility.showCovers))
            return null;
        const numbers = getShiftRestaurantNumbers({
            workspace: "w2",
            w2: {
                tips: form.tips,
                reportedCash: form.reportedCash,
                tipOut: visibility.showTipOut ? parseMoney(effectiveTipOut) : 0,
                tipIn: visibility.showTipIn ? parseMoney(form.tipIn) : 0,
                sales: visibility.showSales ? form.sales : "",
                covers: visibility.showCovers ? form.covers : "",
            },
        });
        const made = parseMoney(form.tips) + parseMoney(form.reportedCash);
        if (!(made > 0) || (numbers.tipPercent == null && numbers.tipsPerCover == null))
            return null;
        return numbers;
    })();
    const [submitting, setSubmitting] = useState(false);
    const [success, setSuccess] = useState(false);
    const [expanded, setExpanded] = useState(false);
    // Which single income source (if any) is marked recurring. A recurring
    // rule can only carry one number with one category, so only one field's
    // Repeats switch can be on at a time — see isFieldRecurringEligible below.
    const [repeatSourceField, setRepeatSourceField] = useState<RecurringIncomeSource | null>(null);
    const [repeatCadence, setRepeatCadence] = useState<RecurringCadence>({ freq: "monthly" });
    const [repeatEndDate, setRepeatEndDate] = useState("");
    const submitTraceRef = useRef<ReturnType<typeof createProfileTrace> | null>(null);
    // Only the payment field being worked on shows its full category split;
    // the rest collapse to a one-line summary so the form stays readable.
    const [openBreakdownField, setOpenBreakdownField] = useState<PaymentField | null>(null);
    // Display only: the payment sources tapped open from the "How were you
    // paid?" chips. A source with an amount always shows, opened or not, so
    // nothing typed can end up hidden.
    const [openSources, setOpenSources] = useState<ReadonlySet<PaymentField | "personalCash">>(() => new Set());
    const openSource = useCallback((source: PaymentField | "personalCash") => {
        setOpenSources((prev) => new Set(prev).add(source));
        const inputId = source === "personalCash" ? "independentUnreportedCash" : source;
        window.setTimeout(() => document.getElementById(inputId)?.focus(), 0);
    }, []);
    const closeSource = useCallback((source: PaymentField | "personalCash") => {
        setOpenSources((prev) => {
            const next = new Set(prev);
            next.delete(source);
            return next;
        });
    }, []);
    useEffect(() => {
        if (!openBreakdownField)
            return;
        // pointerdown as well as focusin: iOS WebKit doesn't focus buttons
        // (the category checkboxes) on tap, so focus alone can't tell a tap
        // inside the panel from one outside it.
        //
        // Buttons and switches outside the panel collapse it on click, not on
        // press: collapsing on press shortens the form under the pointer, so
        // a button below the panel (Add entry) moves before the release and
        // its click never fires — it took a second press. Text fields and
        // blank space still collapse it right away.
        const CLICK_TARGETS = "button, a, label, [role='button'], [role='switch'], [role='checkbox']";
        const isOutside = (target: Element | null) =>
            !target?.closest?.(`[data-breakdown-field="${openBreakdownField}"]`);
        const collapseOnPressOrFocus = (event: Event) => {
            const target = event.target as Element | null;
            if (!isOutside(target) || target?.closest?.(CLICK_TARGETS))
                return;
            setOpenBreakdownField(null);
        };
        const collapseOnClick = (event: Event) => {
            if (isOutside(event.target as Element | null))
                setOpenBreakdownField(null);
        };
        document.addEventListener("pointerdown", collapseOnPressOrFocus);
        document.addEventListener("focusin", collapseOnPressOrFocus);
        document.addEventListener("click", collapseOnClick);
        return () => {
            document.removeEventListener("pointerdown", collapseOnPressOrFocus);
            document.removeEventListener("focusin", collapseOnPressOrFocus);
            document.removeEventListener("click", collapseOnClick);
        };
    }, [openBreakdownField]);
    debugRender("entry-form", {
        workspaceId: activeWorkspaceId,
        workspaceType: activeWorkspace?.type ?? null,
        hasSettings: settings !== null,
        visibilityMode: visibility?.mode ?? null,
        expanded,
        submitting,
    });
    const updateCategorizedPaymentAmount = useCallback((field: PaymentField, value: string) => {
        const config = paymentCategoryConfig[field];
        setForm((prev) => {
            const previousDraft = prev.paymentBreakdowns[field];
            const nextDraft = parseMoney(value) <= 0
                ? emptyBreakdownDraft()
                : previousDraft.selected.length === 0
                    ? {
                        ...emptyBreakdownDraft(),
                        selected: [config.defaultCategory],
                        [config.defaultCategory]: value,
                    }
                    : rebalanceBreakdownDraft(previousDraft, parseMoney(value), getSplitCategories(field, tipsEnabledRef.current));
            return {
                ...prev,
                [field]: value,
                paymentBreakdowns: {
                    ...prev.paymentBreakdowns,
                    [field]: nextDraft,
                },
            };
        });
    }, []);
    const toggleBreakdownCategory = useCallback((field: PaymentField, category: IncomeCategory, checked: boolean) => {
        setForm((prev) => {
            const draft = prev.paymentBreakdowns[field];
            const selected = checked
                ? [...draft.selected, category]
                : draft.selected.filter((item) => item !== category);
            const nextDraft = rebalanceBreakdownDraft({
                ...draft,
                selected,
                [category]: checked ? draft[category] : "",
            }, parseMoney(prev[field]), getSplitCategories(field, tipsEnabledRef.current), checked ? category : undefined);
            return {
                ...prev,
                paymentBreakdowns: {
                    ...prev.paymentBreakdowns,
                    [field]: nextDraft,
                },
            };
        });
    }, []);
    const updateBreakdownAmount = useCallback((field: PaymentField, category: IncomeCategory, value: string) => {
        setForm((prev) => {
            const total = parseMoney(prev[field]);
            const draft = prev.paymentBreakdowns[field];
            const nextDraft = rebalanceBreakdownDraft({
                ...draft,
                [category]: value,
            }, total, getSplitCategories(field, tipsEnabledRef.current), category);
            return {
                ...prev,
                paymentBreakdowns: {
                    ...prev.paymentBreakdowns,
                    [field]: nextDraft,
                },
            };
        });
    }, []);
    const renderPaymentBreakdownFields = (field: PaymentField) => {
        const config = paymentCategoryConfig[field];
        const splitCategories = getSplitCategories(field, tipsEnabled);
        const total = parseMoney(form[field]);
        const draft = form.paymentBreakdowns[field];
        if (total <= 0)
            return null;
        if (openBreakdownField !== field) {
            const summary = draft.selected
                .map((category) => `${categoryLabels[category]} ${formatCurrency(parseMoney(draft[category]))}`)
                .join(" · ");
            return (<button type="button" onClick={() => setOpenBreakdownField(field)} className="mt-2 flex w-full items-center justify-between gap-2 text-left text-xs text-muted-foreground">
          <span className="truncate">{summary || "No categories selected"}</span>
          <span className="shrink-0 font-medium text-primary">Edit split</span>
        </button>);
        }
        const splitMatches = Math.abs(draftSum(draft) - total) <= 0.009;
        return (<div className="mt-3 space-y-3 border-t border-border/70 pt-3">
        <div className="text-xs font-medium text-muted-foreground">
          What was the {config.entryStyle === "salesPlusTips" ? `${config.label.replace(/ Sales$/, "").toLowerCase()} sales` : config.label} for?
        </div>

        <div className="flex flex-wrap gap-2" role="group" aria-label={`${config.label} categories`}>
          {splitCategories.map((category) => {
                const selected = draft.selected.includes(category);
                return (<button key={`${field}-${category}`} type="button" aria-pressed={selected} onClick={() => toggleBreakdownCategory(field, category, !selected)} className={`rounded-full px-3 py-1.5 text-sm transition-colors ${selected ? "bg-foreground text-background" : "bg-card text-foreground hover:bg-secondary"}`}>
                {categoryLabels[category]}
              </button>);
            })}
        </div>

        {draft.selected.length > 1 && (<div className="space-y-1.5">
            {splitCategories
                    .filter((category) => draft.selected.includes(category))
                    .map((category) => (<div key={`${field}-${category}-amount`} className="flex items-center justify-between gap-3 rounded-xl bg-card px-3 py-1.5">
                  <Label htmlFor={`${field}-${category}`} className="text-sm font-normal">
                    {categoryLabels[category]}
                  </Label>
                  <div className="flex items-baseline gap-0.5">
                    <span className="text-sm text-muted-foreground">$</span>
                    <input id={`${field}-${category}`} type="number" step="0.01" inputMode="decimal" placeholder="0.00" style={{ width: amountWidth(draft[category]) }} value={draft[category]} onChange={(e) => updateBreakdownAmount(field, category, e.target.value)} className="max-w-28 bg-transparent text-right text-base tabular-nums outline-none placeholder:text-muted-foreground/50"/>
                  </div>
                </div>))}
          </div>)}

        {draft.selected.length > 1 ? (<p className={`text-xs tabular-nums ${splitMatches ? "text-muted-foreground" : "text-amber-500"}`}>
            Split {formatCurrency(draftSum(draft))} of {formatCurrency(total)}
          </p>) : null}
      </div>);
    };
    /** POS and Cash ("salesPlusTips"): tips entered on top of sales, with the
     * source total shown so it can be checked against the POS report or
     * drawer count. $1,200 sales + $300 tips = $1,500, sales untouched. */
    const renderSalesTipsField = (field: "posSales" | "cashSales") => {
        if (!tipsEnabled || !showNonSourceIncomeField)
            return null;
        const tipsKey = field === "posSales" ? "posTips" : "cashTips";
        const sales = parseMoney(form[field]);
        const tips = parseMoney(form[tipsKey]);
        return (<div className="mt-3 space-y-1 border-t border-border/70 pt-3">
        <div className="flex items-center justify-between gap-3">
          <Label htmlFor={`${field}-tips`} className="text-sm font-normal text-muted-foreground">
            + Tips <span className="text-xs">(on top of sales)</span>
          </Label>
          <div className="flex items-baseline gap-0.5">
            <span className="text-sm text-muted-foreground">$</span>
            <input id={`${field}-tips`} type="number" step="0.01" inputMode="decimal" placeholder="0.00" style={{ width: amountWidth(form[tipsKey]) }} value={form[tipsKey]} onChange={(e) => setForm((prev) => ({ ...prev, [tipsKey]: e.target.value }))} className="max-w-28 bg-transparent text-right text-base tabular-nums outline-none placeholder:text-muted-foreground/50"/>
          </div>
        </div>
        {sales > 0 && tips > 0 ? (<p className="text-right text-xs text-muted-foreground">
            {paymentCategoryConfig[field].label} total{" "}
            <span className="font-medium text-foreground tabular-nums">{formatCurrency(sales + tips)}</span>
          </p>) : null}
      </div>);
    };
    /** Card / POS, Cash App and Venmo with "Track processing fees" on: the
     * fee the processor kept, under the full sale, and what actually landed.
     * $100 sale − $3 fee = $97 received. */
    const renderProcessingFeeField = (field: PaymentField) => {
        if (!feesEnabled || !isFeeField(field))
            return null;
        const tipsOnTop = field === "posSales" && tipsEnabled ? parseMoney(form.posTips) : 0;
        const gross = parseMoney(form[field]) + tipsOnTop;
        const fee = parseMoney(form.fees[field]);
        return (<div className="mt-3 space-y-1 border-t border-border/70 pt-3">
        <div className="flex items-center justify-between gap-3">
          <Label htmlFor={`${field}-fee`} className="text-sm font-normal text-muted-foreground">
            − Processing fee <span className="text-xs">(what they kept)</span>
          </Label>
          <div className="flex items-baseline gap-0.5">
            <span className="text-sm text-muted-foreground">$</span>
            <input id={`${field}-fee`} type="number" step="0.01" min="0" inputMode="decimal" placeholder="0.00" style={{ width: amountWidth(form.fees[field]) }} value={form.fees[field]} onChange={(e) => setForm((prev) => ({ ...prev, fees: { ...prev.fees, [field]: e.target.value } }))} className="max-w-28 bg-transparent text-right text-base tabular-nums outline-none placeholder:text-muted-foreground/50"/>
          </div>
        </div>
        {gross > 0 && fee > 0 ? (<p className={`text-right text-xs tabular-nums ${fee > gross ? "text-amber-500" : "text-muted-foreground"}`}>
            {fee > gross
                ? "The fee is more than the payment"
                : (<>You received{" "}<span className="font-medium text-foreground">{formatCurrency(gross - fee)}</span></>)}
          </p>) : null}
      </div>);
    };
    /** ------------------------------------------------
     * VOICE ENTRY — say the entry, check the filled form, tap Add entry.
     * Only the typed-out words go to the server (lib/api/voiceEntryApi.ts);
     * nothing is saved until the person taps Add entry themselves.
     * ------------------------------------------------ */
    const [voicePhase, setVoicePhase] = useState<"idle" | "thinking">("idle");
    const [voiceQuestions, setVoiceQuestions] = useState<VoiceQuestion[]>([]);
    const [voiceNotes, setVoiceNotes] = useState<string[]>([]);
    const [voiceFilled, setVoiceFilled] = useState(false);
    // The words the phone heard, shown with the filled form so a mishearing is easy to spot.
    const [voiceHeard, setVoiceHeard] = useState("");
    const voiceRunRef = useRef(0);
    // The form as it was before voice first filled it, for the note's undo (X).
    const voiceUndoRef = useRef<typeof form | null>(null);
    // This recording fixes what voice already filled ("make that PM").
    const voiceFixingRef = useRef(false);
    // What the review's voice button asked for ("amount"), sent with that fix.
    const voiceAskingRef = useRef<string[]>([]);
    const formRef = useRef(form);
    formRef.current = form;
    const voiceQuestionsRef = useRef(voiceQuestions);
    voiceQuestionsRef.current = voiceQuestions;
    /** Puts one amount in its field. "add" keeps what's already there. */
    const applyVoiceAmount = useCallback((prev: typeof form, field: VoiceAmountField, category: IncomeCategory | null, amount: number, mode: "set" | "add"): typeof form => {
        const asText = (n: number) => String(Math.round(n * 100) / 100);
        if ((PAYMENT_REPEAT_FIELDS as readonly string[]).includes(field)) {
            const source = field as PaymentField;
            const config = paymentCategoryConfig[source];
            const total = (mode === "add" ? parseMoney(prev[source]) : 0) + amount;
            const draft: BreakdownDraft = mode === "add" ? { ...prev.paymentBreakdowns[source], selected: [...prev.paymentBreakdowns[source].selected] } : emptyBreakdownDraft();
            const allowed = getSplitCategories(source, tipsEnabledRef.current);
            const target = category && allowed.includes(category) ? category : config.defaultCategory;
            draft[target] = asText(parseMoney(draft[target]) + amount);
            if (!draft.selected.includes(target))
                draft.selected.push(target);
            return {
                ...prev,
                [source]: asText(total),
                paymentBreakdowns: { ...prev.paymentBreakdowns, [source]: draft },
            };
        }
        if (field === "tipOut") {
            // A said tip-out wins over the settings rule's fill-in.
            const base = mode === "add" ? parseMoney(prev.tipOutTouched ? prev.tipOut : "") : 0;
            return { ...prev, tipOut: asText(base + amount), tipOutTouched: true, keptCharge: "" };
        }
        if (field === "covers") {
            // A count of guests: whole numbers only.
            const covers = Math.round((mode === "add" ? parseMoney(prev.covers) : 0) + amount);
            return { ...prev, covers: covers > 0 ? String(covers) : "" };
        }
        if (field === "keptCharge") {
            // The kept box decides the tip-out from here on.
            const base = mode === "add" ? parseMoney(prev.keptCharge) : 0;
            return { ...prev, keptCharge: asText(base + amount), tipOut: "", tipOutTouched: false };
        }
        const simple = field as "tips" | "reportedCash" | "unreportedCash" | "posTips" | "cashTips" | "tipIn" | "sales";
        return { ...prev, [simple]: asText((mode === "add" ? parseMoney(prev[simple]) : 0) + amount) };
    }, []);
    /** Empties one amount box (a fix like "no cash"). */
    const clearVoiceAmount = useCallback((prev: typeof form, field: VoiceAmountField): typeof form => {
        if ((PAYMENT_REPEAT_FIELDS as readonly string[]).includes(field)) {
            const source = field as PaymentField;
            return { ...prev, [source]: "", paymentBreakdowns: { ...prev.paymentBreakdowns, [source]: emptyBreakdownDraft() } };
        }
        // "No tip-out": empty, and the rule doesn't fill it back in.
        if (field === "tipOut")
            return { ...prev, tipOut: "", tipOutTouched: true, keptCharge: "" };
        return { ...prev, [field]: "" };
    }, []);
    /** Outlines the filled boxes for a moment so it's clear what changed. */
    const flashVoiceFields = useCallback((ids: string[]) => {
        window.setTimeout(() => {
            for (const id of ids) {
                const input = id.startsWith("[") ? document.querySelector<HTMLElement>(id) : document.getElementById(id);
                const row = input?.parentElement;
                if (!row)
                    continue;
                row.style.outline = "2px solid #2FA866";
                row.style.outlineOffset = "-2px";
                window.setTimeout(() => {
                    row.style.outline = "";
                    row.style.outlineOffset = "";
                }, 2600);
            }
        }, 60);
    }, []);
    const handleVoiceTranscript = useCallback(async (transcript: string) => {
        if (!visibility || !activeWorkspace)
            return;
        const run = ++voiceRunRef.current;
        const fixing = voiceFixingRef.current;
        const openQuestions = fixing ? voiceQuestionsRef.current : [];
        setVoicePhase("thinking");
        setVoiceHeard(transcript);
        setVoiceNotes([]);
        if (!fixing) {
            setVoiceQuestions([]);
            setVoiceFilled(false);
        }
        try {
            const current = formRef.current;
            const result = await parseVoiceEntry({
                transcript,
                today,
                workspaceType: activeWorkspace.type,
                fields: voiceFieldsFor(visibility, Boolean(tipsEnabled)),
                positions: visibility.mode === "w2" && visibility.showRate
                    ? rateOptions.filter((o) => o.id !== null).map((o) => ({ id: o.id as string, title: o.title }))
                    : [],
                ...(fixing ? {
                    asking: voiceAskingRef.current.length > 0 ? voiceAskingRef.current : undefined,
                    current: voiceCurrentFor({
                        date: current.date,
                        today,
                        inTime: current.inTime,
                        inPeriod: current.inPeriod,
                        outTime: current.outTime,
                        outPeriod: current.outPeriod,
                        hours: visibility.mode === "w2" ? current.hours : current.independentHours,
                        positionId: current.positionId,
                        amounts: {
                            ...Object.fromEntries([...VOICE_SOURCE_FIELDS, "posTips", "cashTips", "tips", "reportedCash", "unreportedCash", "tipIn", "sales", "covers", "keptCharge"]
                                .map((field) => [field, String((current as Record<string, unknown>)[field] ?? "")])),
                            // The tip-out box shows the rule's fill-in until it's typed in.
                            tipOut: current.tipOutTouched
                                ? current.tipOut
                                : suggestTipOut(visibility.mode === "w2" && visibility.showTipOut ? settings?.w2?.tipOutRule ?? null : null, { tips: current.tips, reportedCash: current.reportedCash, sales: visibility.mode === "w2" && visibility.showSales ? current.sales : "" })?.toFixed(2) ?? "",
                        },
                    }, openQuestions, { visibility, tipsEnabled: Boolean(tipsEnabled) }),
                } : {}),
            });
            if (run !== voiceRunRef.current)
                return;
            const plan = planVoiceFill(result, {
                visibility,
                tipsEnabled: Boolean(tipsEnabled),
                dateBounds: dateInputBounds ? { start: dateInputBounds.start, end: dateInputBounds.end } : null,
            });
            const nothingFilled = !plan.date && !plan.hours && !plan.inOut && !plan.positionId && plan.amounts.length === 0 && plan.questions.length === 0 && !plan.notes && plan.cleared.length === 0;
            if (!result.isEntry || nothingFilled) {
                setVoiceNotes([...plan.skipped, fixing
                        ? "Didn't catch a change in that. Try again, like \u201cmake that 2:47 PM to 11:21 PM.\u201d"
                        : "Didn't catch an entry in that. Try again, like \u201c270 today, 9 to 5.\u201d"]);
                return;
            }
            const flash: string[] = [];
            setForm((prev) => {
                if (!voiceUndoRef.current)
                    voiceUndoRef.current = prev;
                let next = { ...prev };
                for (const field of plan.cleared)
                    next = clearVoiceAmount(next, field);
                if (plan.date) {
                    next.date = plan.date;
                    flash.push("date");
                }
                if (plan.inOut) {
                    next = { ...next, ...plan.inOut };
                    flash.push('[aria-label="In time"]', '[aria-label="Out time"]');
                }
                if (plan.hours) {
                    if (visibility.mode === "w2") {
                        next.hours = plan.hours;
                        flash.push("hours");
                    }
                    else {
                        next.independentHours = plan.hours;
                        flash.push("independentHours");
                    }
                }
                if (plan.positionId && settings) {
                    next = { ...next, ...resolvePositionRate(settings, plan.positionId, next.rate) };
                    flash.push("position");
                }
                // Each field this reply fills starts fresh, then takes every amount said for it.
                const touched = new Set<VoiceAmountField>();
                for (const item of plan.amounts) {
                    next = applyVoiceAmount(next, item.field, item.category, item.amount, touched.has(item.field) ? "add" : "set");
                    touched.add(item.field);
                }
                for (const field of touched) {
                    flash.push(field === "posTips" ? "posSales-tips"
                        : field === "cashTips" ? "cashSales-tips"
                            : field === "unreportedCash" && visibility.mode === "independent" ? "independentUnreportedCash"
                                : field);
                }
                if (plan.notes) {
                    next.notes = plan.notes;
                    flash.push("notes");
                }
                return next;
            });
            setExpanded(true);
            // New questions get ids from this run so they never clash with ones still open.
            const newQuestions = plan.questions.map((q) => ({ ...q, id: `${run}-${q.id}` }));
            // On a fix, an open question stays unless the fix placed or re-asked that amount.
            const said = new Set([...plan.amounts, ...plan.questions].map((item) => item.amount));
            setVoiceQuestions(fixing
                ? [...openQuestions.filter((q) => !said.has(q.amount)), ...newQuestions]
                : newQuestions);
            setVoiceNotes(plan.skipped);
            setVoiceFilled(true);
            flashVoiceFields(flash);
            scrollToVoiceReview("voice-entry-review");
        }
        catch (error) {
            if (run !== voiceRunRef.current)
                return;
            console.warn("[VoiceEntry] fill failed", error);
            // 429 = today's voice limit (server message says so); anything else is a plain failure.
            const limited = (error as { status?: number })?.status === 429;
            setVoiceNotes([limited && error instanceof Error ? error.message : "Couldn't fill in the form just now. Try again or type it in."]);
        }
        finally {
            if (run === voiceRunRef.current)
                setVoicePhase("idle");
        }
    }, [visibility, activeWorkspace, today, tipsEnabled, rateOptions, dateInputBounds, settings, applyVoiceAmount, clearVoiceAmount, flashVoiceFields]);
    const speech = useSpeechCapture((transcript) => void handleVoiceTranscript(transcript));
    /** With the filled-in note showing, the mic fixes what voice filled
     * ("make that PM") instead of starting over. */
    const startVoice = useCallback((ask?: VoiceAsk | null) => {
        wakeVoiceEntry();
        setExpanded(true);
        setVoiceNotes([]);
        voiceFixingRef.current = voiceFilled;
        voiceAskingRef.current = voiceFilled && ask ? ask.asking : [];
        if (!voiceFilled) {
            setVoiceQuestions([]);
            voiceUndoRef.current = null;
        }
        speech.resetStatus();
        void speech.start(visibility
            ? voiceHintsFor(visibility, Boolean(tipsEnabled), visibility.mode === "w2" ? rateOptions.filter((o) => o.id !== null).map((o) => o.title) : [])
            : []);
    }, [speech, visibility, tipsEnabled, rateOptions, voiceFilled]);
    /** The note's X: puts the form back as it was before voice filled it. */
    const undoVoiceFill = useCallback(() => {
        const before = voiceUndoRef.current;
        if (before)
            setForm(before);
        voiceUndoRef.current = null;
        voiceFixingRef.current = false;
        setVoiceFilled(false);
        setVoiceQuestions([]);
        setVoiceNotes([]);
        setVoiceHeard("");
    }, []);
    const answerVoiceQuestion = useCallback((question: VoiceQuestion, choice: { field: VoiceAmountField; category: IncomeCategory | null } | null) => {
        if (choice) {
            setForm((prev) => applyVoiceAmount(prev, choice.field, choice.category, question.amount, "add"));
            flashVoiceFields([choice.field === "posTips" ? "posSales-tips"
                    : choice.field === "cashTips" ? "cashSales-tips"
                        : choice.field === "unreportedCash" && visibility?.mode === "independent" ? "independentUnreportedCash"
                            : choice.field]);
        }
        setVoiceQuestions((prev) => prev.filter((q) => q.id !== question.id));
    }, [applyVoiceAmount, flashVoiceFields, visibility]);
    // A leave-work reminder for this workspace: open the form, and with
    // "Say it" start listening right away.
    const voiceRequest = useVoiceEntryStore((s) => s.request);
    const clearVoiceRequest = useVoiceEntryStore((s) => s.clear);
    useEffect(() => {
        if (!voiceRequest || voiceRequest.workspaceId !== activeWorkspaceId || !visibility || !speech.checked)
            return;
        clearVoiceRequest(voiceRequest.nonce);
        setExpanded(true);
        window.setTimeout(() => document.querySelector('[data-tour="entry-form"]')?.scrollIntoView({ behavior: "smooth", block: "start" }), 150);
        if (voiceRequest.listen && speech.supported)
            startVoice();
    }, [voiceRequest, activeWorkspaceId, visibility, speech.checked, speech.supported, clearVoiceRequest, startVoice]);
    // Said to Ask 521 on Home ("made 270 today, 9 to 5"): fill from those words.
    const voiceHandoff = useVoiceHandoffStore((s) => s.request);
    const takeVoiceHandoff = useVoiceHandoffStore((s) => s.take);
    useEffect(() => {
        if (voiceHandoff?.target !== "entry" || !visibility || !activeWorkspace || (voiceHandoff.listen && !speech.checked))
            return;
        const taken = takeVoiceHandoff(["entry"], activeWorkspaceId);
        if (!taken)
            return;
        voiceFixingRef.current = false;
        voiceUndoRef.current = null;
        setVoiceFilled(false);
        setExpanded(true);
        window.setTimeout(() => document.querySelector('[data-tour="entry-form"]')?.scrollIntoView({ behavior: "smooth", block: "start" }), 120);
        if (taken.listen) {
            if (speech.supported)
                startVoice();
            return;
        }
        void handleVoiceTranscript(taken.transcript);
    }, [voiceHandoff, visibility, activeWorkspace, activeWorkspaceId, takeVoiceHandoff, handleVoiceTranscript, speech.checked, speech.supported, startVoice]);
    /** A recurring rule can only carry one number with one category. `field`
     * is eligible only when: it (or, for "custom", the single custom income
     * row) has a positive amount; a payment field has at most one category
     * selected in its breakdown draft (a multi-category split can't collapse
     * into one recurring template); and every OTHER income-affecting field
     * — the other payment fields, custom income, hours, tips, reported/
     * unreported cash — is empty. A recurring submission carries only that
     * one number forward; anything else typed today would otherwise be
     * silently dropped from future occurrences.
     *
     * Returns the specific reason a field isn't eligible (or null when it
     * is) so the UI can tell "you haven't entered an amount yet" apart from
     * "clear the other fields first" — those call for different messages,
     * and showing the wrong one before the user has typed anything is
     * confusing. */
    const getRecurringIneligibilityReason = useCallback((f: typeof form, field: RecurringIncomeSource): "no_amount" | "multi_category" | "has_tips" | "has_fee" | "other_fields_populated" | null => {
        if (field === "custom") {
            const item = (f.customIncome ?? [])[0];
            if ((f.customIncome ?? []).length !== 1 || !item || !(Number(item.amount ?? 0) > 0) || !item.label?.trim()) {
                return "no_amount";
            }
        } else {
            const amount = parseMoney(f[field]);
            if (amount <= 0) return "no_amount";
            const draft = f.paymentBreakdowns[field];
            if (draft.selected.length > 1) return "multi_category";
            // Tips on top belong to this same source, so "clear the other
            // income fields" would point at the wrong thing.
            if ((field === "posSales" && parseMoney(f.posTips)) || (field === "cashSales" && parseMoney(f.cashTips))) {
                return "has_tips";
            }
            // A repeat books the same amount each time; it has no fee to carry.
            if (isFeeField(field) && parseMoney(f.fees[field])) {
                return "has_fee";
            }
        }
        if (parseMoney(f.tips) || parseMoney(f.reportedCash) || parseMoney(f.unreportedCash) || parseMoney(f.independentHours) ||
            parseMoney(f.posTips) || parseMoney(f.cashTips)) {
            return "other_fields_populated";
        }
        if (field === "custom") {
            if (!PAYMENT_REPEAT_FIELDS.every((pf) => !parseMoney(f[pf]))) return "other_fields_populated";
        } else {
            const otherPaymentFieldsEmpty = PAYMENT_REPEAT_FIELDS
                .filter((pf) => pf !== field)
                .every((pf) => !parseMoney(f[pf]));
            if (!otherPaymentFieldsEmpty || (f.customIncome ?? []).length > 0) return "other_fields_populated";
        }
        return null;
    }, []);
    const recurringIneligibilityMessage = (reason: "no_amount" | "multi_category" | "has_tips" | "has_fee" | "other_fields_populated") => {
        switch (reason) {
            case "no_amount":
                return "Please enter an amount for this field before turning on Repeats.";
            case "multi_category":
                return "This field is split across multiple categories — Repeats needs a single category. Uncheck the extra categories first.";
            case "has_tips":
                return "Repeats can only carry the sales amount — clear the tips for this entry first.";
            case "has_fee":
                return "Repeats can only carry the sales amount — clear the processing fee for this entry first.";
            case "other_fields_populated":
                return "Recurring income can only apply to one income source per entry — clear the other income fields first.";
        }
    };
    const isFieldRecurringEligible = useCallback((f: typeof form, field: RecurringIncomeSource): boolean => {
        return getRecurringIneligibilityReason(f, field) === null;
    }, [getRecurringIneligibilityReason]);
    useEffect(() => {
        if (repeatSourceField && !isFieldRecurringEligible(form, repeatSourceField)) {
            setRepeatSourceField(null);
        }
    }, [form, repeatSourceField, isFieldRecurringEligible]);
    const handleRepeatSwitchChange = useCallback((field: RecurringIncomeSource, checked: boolean) => {
        if (!checked) {
            setRepeatSourceField((current) => (current === field ? null : current));
            return;
        }
        const reason = getRecurringIneligibilityReason(form, field);
        if (reason) {
            alert(recurringIneligibilityMessage(reason));
            return;
        }
        setRepeatSourceField(field);
    }, [form, getRecurringIneligibilityReason]);
    function renderRepeatSwitch(field: RecurringIncomeSource) {
        return (<div className="mt-3 flex items-center justify-between gap-2 border-t border-border/70 pt-3">
        <Label htmlFor={`${field}-repeat`} className="text-sm font-normal text-muted-foreground">Repeats</Label>
        <Switch id={`${field}-repeat`} checked={repeatSourceField === field} onCheckedChange={(checked) => handleRepeatSwitchChange(field, checked)}/>
      </div>);
    }
    /** Once a field is marked recurring, every other income-affecting field is
     * hidden rather than just blocked — a recurring rule can only carry one
     * number with one category (see getRecurringIneligibilityReason above),
     * so leaving fields visible that the user can't actually use is confusing.
     * `source` fields (payment methods + custom) stay visible only when they
     * ARE the active recurring field; non-source fields (hours/tips/cash) hide
     * unconditionally once any field is recurring, since they block
     * eligibility no matter which source is selected. */
    const showIncomeSource = useCallback((source: RecurringIncomeSource) => !repeatSourceField || repeatSourceField === source, [repeatSourceField]);
    const showNonSourceIncomeField = !repeatSourceField;
    const addCustomIncomeRow = useCallback((label: string = "") => {
        setForm((prev) => ({
            ...prev,
            customIncome: [...(prev.customIncome ?? []), { label, amount: "", category: "other" as IncomeCategory }],
        }));
    }, []);
    /** Shared by the post-submit reset and the manual "Clear Form" button —
     * clears every entered field back to its default, but preserves the
     * settings-derived defaults (rate, custom deduction toggles) and the
     * in/out AM/PM period selectors the same way a successful submit does. */
    const buildClearedFormState = useCallback((prev: typeof form) => {
        const nowIso = new Date().toISOString();
        return {
            ...prev,
            date: getLocalDateInputValue(),
            tips: "",
            reportedCash: "",
            unreportedCash: "",
            tipOut: "",
            tipOutTouched: false,
            keptCharge: "",
            tipIn: "",
            sales: "",
            covers: "",
            hours: "",
            inTime: "",
            inPeriod: prev.inPeriod,
            outTime: "",
            outPeriod: prev.outPeriod,
            rate: settings?.w2?.defaultHourlyRate?.toString() ?? "",
            positionId: null,
            notes: "",
            appliedCustomDeductions: settings?.w2?.customDeductions
                ? settings.w2?.customDeductions.map((d: { label: string; amount: number }) => d.label)
                : [],
            independentHours: "",
            venmo: "",
            appleCash: "",
            zelle: "",
            checks: "",
            cashApp: "",
            posSales: "",
            cashSales: "",
            posTips: "",
            cashTips: "",
            fees: emptyFees(),
            paymentBreakdowns: {
                venmo: emptyBreakdownDraft(),
                appleCash: emptyBreakdownDraft(),
                zelle: emptyBreakdownDraft(),
                checks: emptyBreakdownDraft(),
                cashApp: emptyBreakdownDraft(),
                posSales: emptyBreakdownDraft(),
                cashSales: emptyBreakdownDraft(),
            },
            customIncome: [],
            createdAtLocal: nowIso,
            updatedAtLocal: nowIso,
        };
    }, [settings]);
    const handleClearForm = useCallback(() => {
        setForm((prev) => buildClearedFormState(prev));
        setVoiceFilled(false);
        setVoiceQuestions([]);
        setVoiceNotes([]);
        setVoiceHeard("");
        voiceUndoRef.current = null;
        setOpenSources(new Set());
        setRepeatSourceField(null);
        setRepeatCadence({ freq: "monthly" });
        setRepeatEndDate("");
    }, [buildClearedFormState]);
    /** ------------------------------------------------
     * SUBMISSION HANDLER
     * ------------------------------------------------ */
    // Tip sheet saves (TipSheetImport): who's waiting for the result, the id
    // of the entry just made, and a note shown above the form.
    const tipSheetSaveRef = useRef<((id: string | null) => void) | null>(null);
    const createdEntryIdRef = useRef<string | null>(null);
    const handleSubmitRef = useRef<((e: React.FormEvent) => Promise<void>) | null>(null);
    const [tipSheetSubmitNonce, setTipSheetSubmitNonce] = useState(0);
    const [tipSheetNote, setTipSheetNote] = useState<string | null>(null);
    const handleSubmit = useCallback(async (e: React.FormEvent) => {
        e.preventDefault();
        if (submitting || !settings || !visibility || !activeWorkspace)
            return;
        // An amount voice heard but hasn't placed yet isn't in any box, so the
        // form's own checks can't see it. Don't save without it.
        if (voiceQuestions.length > 0) {
            setVoiceNotes(["Pick where each amount goes above, or tap Skip, then add the entry."]);
            document.getElementById(`voice-question-${voiceQuestions[0].id}`)?.scrollIntoView({ behavior: "smooth", block: "center" });
            return;
        }
        if (keptTooMuch) {
            document.getElementById("keptCharge")?.scrollIntoView({ behavior: "smooth", block: "center" });
            return;
        }
        submitTraceRef.current = createProfileTrace("entry_create", {
            workspaceId: activeWorkspaceId ?? "unknown",
            workspaceType: activeWorkspace.type,
        });
        submitTraceRef.current.mark("entry_create.tap");
        setSubmitting(true);
        setSuccess(false);
        try {
            const parseNum = (v: string) => v === "" || v == null ? undefined : Number(v);
            let hours: number | undefined;
            let rate: number | undefined;
            if (visibility.mode === "w2" && visibility.showHoursSection) {
                rate = parseNum(form.rate);
                if (rate === undefined) {
                    alert("Hourly rate is required.");
                    setSubmitting(false);
                    return;
                }
                if (visibility.showHoursManual) {
                    hours = parseNum(form.hours);
                    if (hours === undefined) {
                        alert("Hours are required.");
                        setSubmitting(false);
                        return;
                    }
                }
                if (visibility.showInOutTimes) {
                    if (!form.inTime || !form.outTime) {
                        alert("In and Out times are required.");
                        setSubmitting(false);
                        return;
                    }
                }
            }
            // Insert timestamp generation (per user request)
            const nowIso = new Date().toISOString();
            // Historical break deduction amount
            const breakDeductionAmount = form.breakDeduction && visibility.mode === "w2" && visibility.showBreakDeduction
                ? (() => {
                    const minutes = form.breakMinutes ?? 0;
                    const r = parseNum(form.rate) ?? 0;
                    return (minutes / 60) * r;
                })()
                : 0;
            // Convert labels → full objects
            const appliedCustomDeductions = settings.w2?.customDeductions
                ?.filter((d: {
                label: string;
                amount: number;
            }) => form.appliedCustomDeductions.includes(d.label))
                .map((d: {
                label: string;
                amount: number;
            }) => ({ label: d.label, amount: d.amount })) ?? [];
            // CHANGE: build workspace-aware nested payload (root fields + w2/independent blocks) for EntrySchema
            const payload: any = {
                workspace: activeWorkspace.type,
                date: form.date,
                notes: form.notes.trim(),
                createdAtLocal: nowIso,
                updatedAtLocal: nowIso,
            };
            // W2 block (continues to use W-2 visibility flags)
            if (activeWorkspace.type === "w2") {
                payload.w2 = {
                    tips: parseNum(form.tips) ?? 0,
                    reportedCash: parseNum(form.reportedCash) ?? 0,
                    unreportedCash: parseNum(form.unreportedCash) ?? 0,
                    // Only when the box shows and has an amount: shifts
                    // without tip-outs keep no tipOut/tipIn field at all.
                    ...(visibility.mode === "w2" && visibility.showTipOut && parseMoney(effectiveTipOut) > 0 && {
                        tipOut: parseMoney(effectiveTipOut),
                    }),
                    ...(visibility.mode === "w2" && visibility.showTipIn && parseMoney(form.tipIn) > 0 && {
                        tipIn: parseMoney(form.tipIn),
                    }),
                    // Blank stays absent: "not recorded" is never 0 sales.
                    ...(visibility.mode === "w2" && visibility.showSales && parseMoney(form.sales) > 0 && {
                        sales: parseMoney(form.sales),
                    }),
                    ...(visibility.mode === "w2" && visibility.showCovers && Math.round(parseMoney(form.covers)) > 0 && {
                        covers: Math.round(parseMoney(form.covers)),
                    }),
                    breakDeduction: form.breakDeduction,
                    breakMinutes: form.breakMinutes,
                    appliedCustomDeductions,
                    ...(visibility.mode === "w2" && visibility.showHoursManual && { hours }),
                    ...(visibility.mode === "w2" && visibility.showRate && { rate }),
                    ...(visibility.mode === "w2" && visibility.showRate && form.positionId && {
                        positionId: form.positionId,
                        positionTitle: form.positionId === CUSTOM_POSITION_ID
                            ? CUSTOM_POSITION_TITLE
                            : rateOptions.find((o) => o.id === form.positionId)?.title ?? CUSTOM_POSITION_TITLE,
                    }),
                    ...(visibility.mode === "w2" && visibility.showInOutTimes && {
                        inTime: `${form.inTime} ${form.inPeriod}`,
                        outTime: `${form.outTime} ${form.outPeriod}`,
                    }),
                };
            }
            const repeatIneligibilityReason = activeWorkspace.type === "independent" && repeatSourceField
                ? getRecurringIneligibilityReason(form, repeatSourceField)
                : null;
            if (repeatIneligibilityReason) {
                alert(recurringIneligibilityMessage(repeatIneligibilityReason));
                setSubmitting(false);
                return;
            }
            // Independent block (uses new Independent visibility flags)
            if (activeWorkspace.type === "independent") {
                const incomeBreakdowns: Array<{
                    paymentMethod: PaymentMethod;
                    services?: number;
                    tips?: number;
                    products?: number;
                    other?: number;
                    fee?: number;
                }> = [];
                // tipsOnTop: POS / Cash tips, added to the same breakdown on
                // top of the sales split (which must still add up to sales).
                const buildCategorizedBreakdown = (field: PaymentField, tipsOnTop = 0) => {
                    const total = parseNum(form[field]) ?? 0;
                    const config = paymentCategoryConfig[field];
                    // The fee covers the whole line (sales plus tips on top).
                    const fee = feesEnabled && isFeeField(field) ? parseNum(form.fees[field]) ?? 0 : 0;
                    if (fee > 0 && fee > total + tipsOnTop + 0.009) {
                        throw new Error(total + tipsOnTop > 0
                            ? `The ${config.label} processing fee can't be more than the payment.`
                            : `Enter the ${config.label} amount before its processing fee.`);
                    }
                    const withFee = <T extends object>(line: T) => (fee > 0 ? { ...line, fee } : line);
                    if (total <= 0) {
                        if (tipsOnTop > 0)
                            incomeBreakdowns.push(withFee({ paymentMethod: config.paymentMethod, tips: tipsOnTop }));
                        return;
                    }
                    const draft = form.paymentBreakdowns[field];
                    const splitCategories = getSplitCategories(field, tipsEnabled);
                    const selectedCategories = draft.selected.filter((category) => splitCategories.includes(category));
                    if (selectedCategories.length === 0) {
                        throw new Error(`Select at least one ${config.label} income category.`);
                    }
                    const breakdownCandidate = {
                        paymentMethod: config.paymentMethod,
                        services: selectedCategories.includes("services")
                            ? parseMoney(draft.services)
                            : undefined,
                        tips: selectedCategories.includes("tips")
                            ? parseMoney(draft.tips)
                            : undefined,
                        products: selectedCategories.includes("products")
                            ? parseMoney(draft.products)
                            : undefined,
                        other: selectedCategories.includes("other")
                            ? parseMoney(draft.other)
                            : undefined,
                    };
                    const parsedBreakdown = IncomeBreakdownSchema.safeParse(breakdownCandidate);
                    if (!parsedBreakdown.success) {
                        throw new Error(parsedBreakdown.error.issues[0]?.message ?? `Invalid ${config.label} breakdown.`);
                    }
                    const sum = draftSum(draft);
                    if (Math.abs(sum - total) > 0.009) {
                        throw new Error(`${config.label} category amounts must add up to ${formatCurrency(total)}.`);
                    }
                    incomeBreakdowns.push(withFee(tipsOnTop > 0 ? { ...parsedBreakdown.data, tips: tipsOnTop } : parsedBreakdown.data));
                };
                buildCategorizedBreakdown("venmo");
                buildCategorizedBreakdown("appleCash");
                buildCategorizedBreakdown("zelle");
                buildCategorizedBreakdown("checks");
                buildCategorizedBreakdown("cashApp");
                // Card tips are stored under POS now (no separate "card" tips
                // line), cash tips under Cash — as before, just entered here.
                buildCategorizedBreakdown("posSales", tipsEnabled ? parseNum(form.posTips) ?? 0 : 0);
                buildCategorizedBreakdown("cashSales", tipsEnabled ? parseNum(form.cashTips) ?? 0 : 0);
                const unreportedCashTips = parseNum(form.unreportedCash) ?? 0;
                // Other income needs a name (who paid you) — that's what makes
                // per-payer totals checkable against 1099s. Names are snapped
                // to the saved spelling when they only differ by case.
                const savedIncomeNames = getSavedIncomeNames(settings);
                const namedCustomIncome = (form.customIncome ?? [])
                    .filter((item) => item && Number(item.amount ?? 0) > 0)
                    .map((item) => ({ ...item, label: canonicalIncomeName(item.label ?? "", savedIncomeNames) }));
                if (namedCustomIncome.some((item) => !item.label)) {
                    throw new Error("Add who paid you for each Other income line.");
                }
                for (const item of namedCustomIncome) {
                    incomeBreakdowns.push({
                        paymentMethod: "other",
                        [item.category]: Number(item.amount ?? 0),
                    });
                }
                payload.independent = {
                    hours: parseNum(form.independentHours) ?? 0,
                    incomeBreakdowns,
                    unreportedCash: unreportedCashTips,
                    unreportedCashTips,
                    customIncome: namedCustomIncome,
                };
            }
            // ---------------------------------------------------------
            // ZOD VALIDATION — Entire Entry (FullEntrySchema)
            // ---------------------------------------------------------
            submitTraceRef.current.start("entry_create.validation");
            const parseResult = EntrySchema.safeParse(payload);
            if (!parseResult.success) {
                submitTraceRef.current.error("entry_create.validation", parseResult.error);
                // Extract first readable error message (if any)
                const firstError = parseResult.error.issues[0]?.message ??
                    "Some required fields are missing or invalid.";
                alert(firstError);
                setSubmitting(false);
                return;
            }
            submitTraceRef.current.end("entry_create.validation");
            if (!activeWorkspaceId) {
                throw new Error("No active workspace selected");
            }
            if (activeWorkspace.type === "independent" && repeatSourceField) {
                const incomeTemplate = repeatSourceField === "custom"
                    ? {
                        source: "custom" as const,
                        amount: Number(form.customIncome[0].amount),
                        category: form.customIncome[0].category,
                        label: canonicalIncomeName(form.customIncome[0].label, getSavedIncomeNames(settings)),
                    }
                    : (() => {
                        const draft = form.paymentBreakdowns[repeatSourceField];
                        const category = draft.selected[0] ?? paymentCategoryConfig[repeatSourceField].defaultCategory;
                        return {
                            source: repeatSourceField,
                            amount: parseMoney(form[repeatSourceField]),
                            category,
                        };
                    })();
                await recurringRulesService.createRecurringRule(activeWorkspaceId, {
                    type: "income" as const,
                    cadence: repeatCadence,
                    anchorDate: form.date,
                    endDate: repeatEndDate || null,
                    notes: form.notes.trim(),
                    incomeTemplate,
                });
            } else {
                const created = await entriesService.createEntry(activeWorkspaceId, parseResult.data, {
                    trace: submitTraceRef.current
                        ? {
                            traceId: submitTraceRef.current.traceId,
                            flow: submitTraceRef.current.flow,
                        }
                        : null,
                });
                createdEntryIdRef.current = created?.id ?? null;
            }
            setSuccess(true);
            submitTraceRef.current.mark("entry_create.ui_success");
            // A tip sheet's shift (TipSheetImport) waits for the new entry's id for Undo.
            if (tipSheetSaveRef.current && createdEntryIdRef.current) {
                tipSheetSaveRef.current(createdEntryIdRef.current);
                tipSheetSaveRef.current = null;
            }
            setTipSheetNote(null);
            // New names join the shared list (Settings → Other income names)
            // so they're suggested next time, here and in the bank review.
            if (activeWorkspace.type === "independent") {
                const usedNames = (form.customIncome ?? [])
                    .filter((item) => Number(item.amount ?? 0) > 0 && item.label?.trim())
                    .map((item) => item.label);
                if (usedNames.length > 0)
                    void saveNewIncomeNames(activeWorkspaceId, usedNames);
            }
            /** Reset raw form fields */
            setForm((prev) => buildClearedFormState(prev));
            setVoiceFilled(false);
            setVoiceQuestions([]);
            setVoiceNotes([]);
            setVoiceHeard("");
            voiceUndoRef.current = null;
            setOpenSources(new Set());
            setExpanded(false);
            setRepeatSourceField(null);
            setRepeatCadence({ freq: "monthly" });
            setRepeatEndDate("");
            submitTraceRef.current.mark("entry_create.form_reset");
        }
        catch (error) {
            submitTraceRef.current?.error("entry_create.failed", error);
            // Offline already surfaced its own toast — avoid a redundant alert.
            const isOfflineRecurringError = error instanceof Error && error.message.startsWith("Offline —");
            if (!isOfflineRecurringError) {
                alert(error instanceof Error
                    ? error.message
                    : "Failed to save entry. Please try again.");
            }
        }
        finally {
            submitTraceRef.current?.mark("entry_create.complete");
            setSubmitting(false);
            // Didn't save (a check stopped it, or it failed): the tip sheet shows the form instead.
            if (tipSheetSaveRef.current) {
                tipSheetSaveRef.current(null);
                tipSheetSaveRef.current = null;
            }
        }
    }, [form, submitting, visibility, settings, activeWorkspace, activeWorkspaceId, repeatSourceField, repeatCadence, repeatEndDate, getRecurringIneligibilityReason, buildClearedFormState, rateOptions, voiceQuestions, keptTooMuch]);
    handleSubmitRef.current = handleSubmit;
    // A tip sheet (TipSheetImport): fill the W-2 boxes, then save through the
    // same handleSubmit as a tap on Add entry, once the filled form renders.
    const fillFromTipSheet = useCallback((fill: Partial<TipSheetFill> & { date: string }) => {
        const text = (n: number | null | undefined) => (n != null && n > 0 ? String(n) : "");
        setVoiceQuestions([]);
        setRepeatSourceField(null);
        setForm((prev) => ({
            ...prev,
            date: fill.date,
            tips: text(fill.tips),
            reportedCash: text(fill.reportedCash),
            unreportedCash: text(fill.unreportedCash),
            tipOut: text(fill.tipOut),
            tipOutTouched: true,
            keptCharge: "",
            tipIn: "",
            sales: text(fill.sales),
            hours: fill.hours != null ? String(fill.hours) : prev.hours,
        }));
    }, []);
    const saveTipSheetShift = useCallback((fill: TipSheetFill) => new Promise<string | null>((resolve) => {
        if (submitting) {
            resolve(null);
            return;
        }
        fillFromTipSheet(fill);
        createdEntryIdRef.current = null;
        tipSheetSaveRef.current = (id) => {
            if (!id) {
                // Show what stopped it in the form, filled, rather than lose it.
                setExpanded(true);
                setTipSheetNote("This shift didn't save. Check it, then tap Add entry.");
            }
            resolve(id);
        };
        setTipSheetSubmitNonce((n) => n + 1);
    }), [fillFromTipSheet, submitting]);
    const fillFormFromTipSheet = useCallback((fill: Partial<TipSheetFill> & { date: string }, note: string) => {
        fillFromTipSheet(fill);
        setTipSheetNote(note);
        setExpanded(true);
        window.setTimeout(() => document.querySelector('[data-tour="entry-form"]')?.scrollIntoView({ behavior: "smooth", block: "start" }), 150);
    }, [fillFromTipSheet]);
    useEffect(() => {
        if (tipSheetSubmitNonce === 0 || !tipSheetSaveRef.current)
            return;
        void handleSubmitRef.current?.({ preventDefault() { } } as React.FormEvent);
    }, [tipSheetSubmitNonce]);
    /** ------------------------------------------------
     * FORM UI
     * ------------------------------------------------ */
    if (workspaceState.status !== "ready" || !activeWorkspaceId || !activeWorkspace) {
        return (<div className="p-4 text-center text-muted-foreground">
        Loading workspace…
      </div>);
    }
    if (!settings || !visibility) {
        return (<div className="p-4 text-center text-muted-foreground">
        Loading settings…
      </div>);
    }
    // Display only: what this entry adds up to across every source.
    const independentEntryTotal = visibility.mode === "independent"
        ? PAYMENT_REPEAT_FIELDS.reduce((sum, field) => sum + parseMoney(form[field]), 0)
            + (tipsEnabled ? parseMoney(form.posTips) + parseMoney(form.cashTips) : 0)
            + (form.customIncome ?? []).reduce((sum, item) => sum + parseMoney(item.amount ?? ""), 0)
        : 0;
    const independentPersonalCash = visibility.mode === "independent" ? parseMoney(form.unreportedCash) : 0;
    const voiceListening = speech.status === "listening";
    const voiceBusy = voiceListening || voicePhase === "thinking";
    // The review's voice button asks for the amount when none is on the form yet.
    const voiceAsk: VoiceAsk | null = visibility.mode === "independent" && independentEntryTotal <= 0 && independentPersonalCash <= 0
        ? { label: "Say how much you made", asking: ["amount"] }
        : null;
    return (<Card className={`relative overflow-hidden rounded-[22px] shadow-none ${expanded ? "gap-5 py-5" : "gap-0 py-4"}`}>
      <CardHeader className="flex flex-row items-center justify-between space-y-0 px-5">
        <button type="button" onClick={() => setExpanded((current) => !current)} disabled={submitting} className="flex min-w-0 flex-col items-start gap-0.5 text-left" aria-hidden="true" tabIndex={-1}>
          <CardTitle className="text-lg">Add entry</CardTitle>
          {!expanded ? (<span className="text-sm text-muted-foreground">Log income for any day</span>) : null}
        </button>

        <div className="flex shrink-0 items-center gap-2">
          {visibility.mode === "w2" && settings.w2?.isTippedEmployee && activeWorkspaceId ? (<TipSheetImport workspaceId={activeWorkspaceId} visibility={visibility} tipSheetName={settings.w2?.tipSheetName ?? null} disabled={submitting} saveShift={saveTipSheetShift} fillForm={fillFormFromTipSheet}/>) : null}
          {speech.supported ? (voiceListening
                ? (<Button type="button" size="icon" className={voiceDoneClass("size-10 shrink-0 animate-pulse rounded-full bg-[#2FA866] text-white hover:bg-[#2FA866]/90", speech.paused)} onClick={speech.done} aria-label="Stop and fill in">
                    <Square className="fill-current"/>
                  </Button>)
                : (<Button type="button" variant="secondary" size="icon" className="size-10 shrink-0 rounded-full" onClick={() => startVoice()} aria-label="Say your entry" disabled={submitting || voiceBusy}>
                    <Mic />
                  </Button>)) : null}
          <Button type="button" variant={expanded ? "ghost" : "default"} size="icon" className="size-10 shrink-0 rounded-full" onClick={() => setExpanded((current) => !current)} aria-label={expanded ? "Collapse entry form" : "Expand entry form"} disabled={submitting}>
            {expanded ? <Minus /> : <Plus />}
          </Button>
        </div>
      </CardHeader>

      {!expanded ? (<CardContent className="px-5 pt-0 pb-0"/>) : (<CardContent className="px-5">
        <form onSubmit={handleSubmit} className="space-y-4">
          {voiceListening ? (<div className="space-y-3 rounded-2xl bg-muted px-4 py-3" aria-live="polite">
              <div className="flex items-center gap-2 text-sm font-medium text-foreground">
                <span className="size-2.5 shrink-0 animate-pulse rounded-full bg-primary" aria-hidden="true"/>
                Listening…
              </div>
              <p className="text-base text-foreground">
                {speech.transcript || <span className="text-muted-foreground">Say it like “270 today, 9 to 5, 40 in tips.”</span>}
              </p>
              <VoicePauseHint paused={speech.paused} />
              <div className="flex gap-2">
                <Button type="button" size="sm" className={voiceDoneClass("rounded-full", speech.paused, "scale-105")} onClick={speech.done} disabled={!speech.transcript}>Done</Button>
                <Button type="button" size="sm" variant="ghost" className="rounded-full" onClick={speech.cancel}>Cancel</Button>
              </div>
            </div>) : null}

          {voicePhase === "thinking" ? (<p className="rounded-2xl bg-muted px-4 py-3 text-sm text-muted-foreground" aria-live="polite">
              Filling in the form…
            </p>) : null}

          {speech.status === "denied" ? (<p className="rounded-2xl bg-muted px-4 py-3 text-sm text-muted-foreground">
              The mic is off for 521. Turn on Microphone and Speech Recognition in Settings › 521, or type your entry below.
            </p>) : null}
          {speech.status === "error" ? (<p className="rounded-2xl bg-muted px-4 py-3 text-sm text-muted-foreground">
              Couldn&apos;t hear that. Tap the mic to try again, or type your entry below.
            </p>) : null}

          {voiceHeard && !voiceFilled && !voiceListening ? (<p className="px-1 text-sm text-muted-foreground">Heard: “{voiceHeard}”</p>) : null}

          {voiceFilled ? <VoiceReviewLabel id="voice-entry-review"/> : null}

          {tipSheetNote ? (<p className="rounded-2xl bg-muted px-4 py-3 text-sm text-foreground" aria-live="polite">{tipSheetNote}</p>) : null}

          {!voiceFilled ? (<>
            {voiceNotes.map((note) => (<p key={note} className="px-1 text-sm text-muted-foreground">{note}</p>))}
            </>) : null}

          {submitting ? (<p className="text-sm text-muted-foreground">
              Adding your entry and syncing in the background...
            </p>) : null}

          {/* Date */}
          <div className="flex items-center justify-between gap-3 rounded-2xl bg-muted px-4 py-1.5">
            <Label htmlFor="date" className="shrink-0 text-sm font-normal text-muted-foreground">Date</Label>
            <Input
              id="date"
              type="date"
              data-stackin-date-input="true"
              className="h-9 w-auto min-w-0 border-0 bg-transparent px-0 text-right font-medium shadow-none focus-visible:ring-0"
              value={form.date}
              onChange={(e) => setForm({ ...form, date: e.target.value })}
              min={dateInputBounds?.start}
              max={dateInputBounds?.end}
              required
            />
          </div>

          {/* W-2 Tips */}
          {/* W-2 UI continues to use legacy visibility flags */}
          {visibility?.mode === "w2" && (<>
          {visibility?.showTips && (<div className={W2_ROW}>
              {/* The label may wrap (the hint drops to its own line on a phone);
                  the amount box never shrinks, or "241.80" clips to "241.8". */}
              <Label htmlFor="tips" className="flex min-w-0 flex-wrap items-baseline gap-0 text-sm font-normal leading-snug text-muted-foreground">
                <span className="mr-1.5 whitespace-nowrap">Total charge tips</span>
                {visibility.showTipOut && (<span className="whitespace-nowrap text-xs">(before tipping out)</span>)}
              </Label>
              <Input id="tips" type="number" step="0.01" inputMode="decimal" placeholder="0.00" value={form.tips} onChange={(e) => setForm({ ...form, tips: e.target.value })} className={`${W2_INPUT} shrink-0`}/>
            </div>)}

          {/* W-2 Hours Section */}
          {visibility?.showHoursSection && (<>
              {visibility.showHoursManual && (<div className={W2_ROW}>
                  <Label htmlFor="hours" className={W2_LABEL}>Hours worked</Label>
                  <Input id="hours" type="number" step="0.01" inputMode="decimal" placeholder="0" value={form.hours} onChange={(e) => setForm({ ...form, hours: e.target.value })} required className={W2_INPUT}/>
                </div>)}

              {visibility.showInOutTimes && (<div className="space-y-2 rounded-2xl bg-muted px-4 py-3">
                  <Label className={W2_LABEL}>In / out times</Label>
                  <div className="grid grid-cols-2 gap-2">
                    <div className="flex items-center gap-1.5 rounded-xl bg-card px-2 py-1">
                      <Input placeholder="HH:MM" inputMode="numeric" aria-label="In time" value={form.inTime} onChange={(e) => setForm({
                            ...form,
                            inTime: enforceHHMM(e.target.value),
                        })} className="h-9 min-w-0 flex-1 border-0 bg-transparent px-1 text-center shadow-none focus-visible:ring-0" required/>
                      <select aria-label="In AM or PM" value={form.inPeriod} onChange={(e) => {
                            setForm({ ...form, inPeriod: e.target.value });
                            writeStoredTimePeriods(e.target.value, form.outPeriod);
                        }} className="rounded-full bg-muted px-2 py-1 text-sm">
                        <option>AM</option>
                        <option>PM</option>
                      </select>
                    </div>

                    <div className="flex items-center gap-1.5 rounded-xl bg-card px-2 py-1">
                      <Input placeholder="HH:MM" inputMode="numeric" aria-label="Out time" value={form.outTime} onChange={(e) => setForm({
                            ...form,
                            outTime: enforceHHMM(e.target.value),
                        })} className="h-9 min-w-0 flex-1 border-0 bg-transparent px-1 text-center shadow-none focus-visible:ring-0" required/>
                      <select aria-label="Out AM or PM" value={form.outPeriod} onChange={(e) => {
                            setForm({ ...form, outPeriod: e.target.value });
                            writeStoredTimePeriods(form.inPeriod, e.target.value);
                        }} className="rounded-full bg-muted px-2 py-1 text-sm">
                        <option>AM</option>
                        <option>PM</option>
                      </select>
                    </div>
                  </div>
                </div>)}

              {visibility.showRate && rateOptions.length > 1 && (<div className={W2_ROW}>
                  <Label htmlFor="position" className={W2_LABEL}>Position</Label>
                  <select id="position" value={form.positionId ?? ""} onChange={(e) => setForm({
                        ...form,
                        ...resolvePositionRate(settings, e.target.value === "" ? null : e.target.value, form.rate),
                    })} className="min-w-0 max-w-[65%] truncate rounded-full bg-card px-3 py-1.5 text-sm">
                    {rateOptions.map((o) => (<option key={o.id ?? ""} value={o.id ?? ""}>
                        {o.title} – ${o.rate.toFixed(2)}/hr
                      </option>))}
                    {form.positionId === CUSTOM_POSITION_ID && (<option value={CUSTOM_POSITION_ID}>{CUSTOM_POSITION_TITLE}</option>)}
                  </select>
                </div>)}

              {visibility.showRate && (<div className={W2_ROW}>
                  <Label htmlFor="rate" className={W2_LABEL}>Hourly rate</Label>
                  {/* Typing a rate by hand marks the entry Custom */}
                  <Input id="rate" type="number" step="0.01" inputMode="decimal" placeholder="0.00" value={form.rate} onChange={(e) => setForm({ ...form, rate: e.target.value, positionId: CUSTOM_POSITION_ID })} required className={W2_INPUT}/>
                </div>)}
            </>)}

          {/* W-2 Cash + Deductions */}
          {visibility?.showReportedCash && (<div className={W2_ROW}>
              <Label htmlFor="reportedCash" className={W2_LABEL}>Reported cash</Label>
              <Input id="reportedCash" type="number" step="0.01" inputMode="decimal" placeholder="0.00" value={form.reportedCash} onChange={(e) => setForm({ ...form, reportedCash: e.target.value })} className={W2_INPUT}/>
            </div>)}

          {visibility?.showUnreportedCash && (<div className={W2_ROW}>
              <Label htmlFor="unreportedCash" className={W2_LABEL}>Personal cash</Label>
              <Input id="unreportedCash" type="number" step="0.01" inputMode="decimal" placeholder="0.00" value={form.unreportedCash} onChange={(e) => setForm({ ...form, unreportedCash: e.target.value })} className={W2_INPUT}/>
            </div>)}

          {visibility?.showSales && (<div className={W2_ROW}>
              <Label htmlFor="sales" className={W2_LABEL}>Sales</Label>
              <Input id="sales" type="number" step="0.01" inputMode="decimal" placeholder="0.00" value={form.sales} onChange={(e) => setForm({ ...form, sales: e.target.value })} className={W2_INPUT}/>
            </div>)}

          {visibility?.showCovers && (<div className={W2_ROW}>
              <Label htmlFor="covers" className={W2_LABEL}>Covers</Label>
              <Input id="covers" type="number" step="1" min={0} inputMode="numeric" placeholder="0" value={form.covers} onChange={(e) => setForm({ ...form, covers: wholeNumberText(e.target.value) })} className={W2_INPUT}/>
            </div>)}

          {visibility?.showTipOut && visibility.tipOutFromKept && (<>
              <div className={W2_ROW}>
                <Label htmlFor="keptCharge" className={W2_LABEL}>Charge tips you kept</Label>
                <Input id="keptCharge" type="number" step="0.01" inputMode="decimal" placeholder="0.00" value={keptChargeShown} onChange={(e) => setForm({ ...form, keptCharge: e.target.value, tipOut: "", tipOutTouched: false })} aria-invalid={keptTooMuch || undefined} aria-describedby={keptTooMuch ? "keptChargeError" : undefined} className={W2_INPUT}/>
              </div>
              {keptTooMuch ? (<p id="keptChargeError" className="px-4 text-right text-xs text-destructive">
                  Can't be more than your total charge tips.
                </p>) : (<div className="flex items-baseline justify-between gap-3 px-4 text-sm">
                  <span className="text-muted-foreground">Tipped out</span>
                  <span className="font-medium tabular-nums text-foreground" aria-live="polite">{effectiveTipOut !== "" ? formatCurrency(parseMoney(effectiveTipOut)) : "—"}</span>
                </div>)}
            </>)}

          {visibility?.showTipOut && !visibility.tipOutFromKept && (<div className={W2_ROW}>
              <Label htmlFor="tipOut" className={W2_LABEL}>
                Tipped out
                {!form.tipOutTouched && suggestedTipOut != null && tipOutRule && (<span className="ml-1.5 text-xs">({formatRulePercent(tipOutRule.percent)}% of {tipOutRule.basis === "sales" ? "sales" : "tips"})</span>)}
              </Label>
              <Input id="tipOut" type="number" step="0.01" inputMode="decimal" placeholder="0.00" value={effectiveTipOut} onChange={(e) => setForm({ ...form, tipOut: e.target.value, tipOutTouched: true })} className={W2_INPUT}/>
            </div>)}

          {visibility?.showTipIn && (<div className={W2_ROW}>
              <Label htmlFor="tipIn" className={W2_LABEL}>Tips you got from others</Label>
              <Input id="tipIn" type="number" step="0.01" inputMode="decimal" placeholder="0.00" value={form.tipIn} onChange={(e) => setForm({ ...form, tipIn: e.target.value })} className={W2_INPUT}/>
            </div>)}

          {shiftNumbers && (<p className="px-4 text-right text-xs text-muted-foreground">
              {shiftNumbers.tipPercent != null && (<>
                  Tip % <span className="font-medium text-foreground tabular-nums">{shiftNumbers.tipPercent.toFixed(1)}%</span>
                </>)}
              {shiftNumbers.tipPercent != null && shiftNumbers.tipsPerCover != null && " · "}
              {shiftNumbers.tipsPerCover != null && (<>
                  <span className="font-medium text-foreground tabular-nums">{formatCurrency(shiftNumbers.tipsPerCover)}</span> tips per cover
                </>)}
            </p>)}

          {keptTipsNote && (<p className="px-4 text-right text-xs text-muted-foreground">
              You keep <span className="font-medium text-foreground tabular-nums">{formatCurrency(keptTipsNote.kept)}</span>
              {keptTipsNote.share != null ? <> of <span className="font-medium text-foreground tabular-nums">{formatCurrency(keptTipsNote.made)}</span> in tips (<span className="font-medium text-foreground tabular-nums">{keptTipsNote.share}%</span>)</> : " in tips"}
              {keptTipsNote.tipOut > 0 && <> after tipping out {formatCurrency(keptTipsNote.tipOut)}</>}
              {keptTipsNote.tipIn > 0 && <>{keptTipsNote.tipOut > 0 ? " and getting " : " with "}{formatCurrency(keptTipsNote.tipIn)} from others</>}
            </p>)}

          {visibility?.showBreakDeduction && settings.w2?.autoBreakDeduction && (<>
              <div className="flex items-center gap-3 rounded-2xl bg-muted px-4 py-3">
                <Checkbox id="breakDeduction" checked={form.breakDeduction} onCheckedChange={(checked) => setForm({
                        ...form,
                        breakDeduction: checked as boolean,
                        breakMinutes: checked
                            ? settings.w2?.breakMinutesDefault ?? 30
                            : 0,
                    })}/>
                <Label htmlFor="breakDeduction" className="text-sm font-normal">
                  Break deduction ({settings.w2?.breakMinutesDefault ?? 30} min)
                </Label>
              </div>
            </>)}

          {visibility?.showCustomDeductions && (settings.w2?.customDeductions ?? []).length > 0 && (<div className="space-y-2.5 rounded-2xl bg-muted px-4 py-3">
              {(settings.w2?.customDeductions ?? []).map((d: {
                        label: string;
                        amount: number;
                    }) => {
                        const checked = form.appliedCustomDeductions.includes(d.label);
                        return (<div key={d.label} className="flex items-center gap-3">
                    <Checkbox id={`custom-${d.label}`} checked={checked} onCheckedChange={(c) => {
                                setForm((prev) => {
                                    const next = new Set(prev.appliedCustomDeductions);
                                    if (c)
                                        next.add(d.label);
                                    else
                                        next.delete(d.label);
                                    return {
                                        ...prev,
                                        appliedCustomDeductions: [...next],
                                    };
                                });
                            }}/>
                    <Label htmlFor={`custom-${d.label}`} className="text-sm font-normal">{d.label}</Label>
                  </div>);
                    })}
            </div>)}  </>)}


          {/* Independent Section */}
          {/* CHANGE: Independent UI is now driven by visibility.mode === "independent"
                and uses the new independent visibility flags. */}
          {visibility?.mode === "independent" && (<>
              {/* Independent Hours */}
              {visibility.showHours && showNonSourceIncomeField && (<div className="flex items-center justify-between gap-3 rounded-2xl bg-muted px-4 py-1.5">
                  <Label htmlFor="independentHours" className="text-sm font-normal text-muted-foreground">Hours worked</Label>
                  <input id="independentHours" type="number" step="0.1" inputMode="decimal" placeholder="0" value={form.independentHours} onChange={(e) => setForm({ ...form, independentHours: e.target.value })} className="h-9 w-24 bg-transparent text-right text-base font-medium tabular-nums outline-none placeholder:text-muted-foreground/50"/>
                </div>)}

              {(() => {
                    // Settings decide which sources exist; the chips only decide
                    // which of those are open. Anything with an amount stays open.
                    const paymentSources = ([
                        { field: "venmo", enabled: visibility.showVenmo, label: "Venmo", chip: "Venmo" },
                        { field: "appleCash", enabled: visibility.showAppleCash, label: "Apple Pay", chip: "Apple Pay" },
                        { field: "zelle", enabled: visibility.showZelle, label: "Zelle", chip: "Zelle" },
                        { field: "cashApp", enabled: visibility.showCashApp, label: "Cash App", chip: "Cash App" },
                        { field: "checks", enabled: visibility.showChecks, label: "Checks", chip: "Checks" },
                        { field: "posSales", enabled: visibility.showPosSales, label: paymentCategoryConfig.posSales.label, chip: "Card / POS" },
                        { field: "cashSales", enabled: visibility.showCashSales, label: `${paymentCategoryConfig.cashSales.label} sales`, chip: paymentCategoryConfig.cashSales.label },
                    ] as const).filter((source) => source.enabled && showIncomeSource(source.field));
                    const showPersonalCash = visibility.showIndependentUnreportedCash && showNonSourceIncomeField;
                    const showCustom = visibility.showCustomIncome && showIncomeSource("custom");
                    const onlyOneSource = paymentSources.length + (showPersonalCash ? 1 : 0) === 1 && !showCustom;
                    const isPaymentShown = (field: PaymentField) => onlyOneSource || openSources.has(field) || repeatSourceField === field ||
                        parseMoney(form[field]) > 0 || (field === "posSales" && parseMoney(form.posTips) > 0) || (field === "cashSales" && parseMoney(form.cashTips) > 0) ||
                        (isFeeField(field) && parseMoney(form.fees[field]) > 0);
                    const isPersonalCashShown = onlyOneSource || openSources.has("personalCash") || parseMoney(form.unreportedCash) > 0;
                    const chipClass = (on: boolean) => `rounded-full px-3.5 py-2 text-sm font-medium transition-colors ${on ? "bg-foreground text-background" : "bg-muted text-foreground hover:bg-secondary"}`;
                    const amountInputClass = "min-w-[1ch] max-w-36 bg-transparent text-right text-2xl font-semibold tabular-nums outline-none placeholder:text-muted-foreground/40";
                    const removeButton = (label: string, onRemove: () => void) => (<button type="button" onClick={onRemove} aria-label={`Remove ${label}`} className="-mr-1 flex size-7 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-card hover:text-foreground">
                      <X className="size-4"/>
                    </button>);
                    return (<>
                  {!onlyOneSource && (paymentSources.length > 0 || showPersonalCash || showCustom) && (<div className="space-y-2">
                      <p className="text-sm font-medium">How were you paid?</p>
                      <div className="flex flex-wrap gap-2">
                        {paymentSources.map(({ field, chip }) => {
                                const shown = isPaymentShown(field);
                                return (<button key={field} type="button" aria-pressed={shown} className={chipClass(shown)} onClick={() => shown ? document.getElementById(field)?.focus() : openSource(field)}>
                              {chip}
                            </button>);
                            })}
                        {showPersonalCash && (<button type="button" aria-pressed={isPersonalCashShown} className={chipClass(isPersonalCashShown)} onClick={() => isPersonalCashShown ? document.getElementById("independentUnreportedCash")?.focus() : openSource("personalCash")}>
                            Personal Cash
                          </button>)}
                        {showCustom && (settings.independent?.customIncomeFields ?? []).map((field, idx) => (<button key={`${field.label}-${idx}`} type="button" className={chipClass(false)} onClick={() => addCustomIncomeRow(field.label)}>
                            + {field.label}
                          </button>))}
                        {showCustom && (<button type="button" className={chipClass(false)} onClick={() => addCustomIncomeRow()}>
                            + Other income
                          </button>)}
                      </div>
                    </div>)}

                  {paymentSources.filter(({ field }) => isPaymentShown(field)).map(({ field, label }) => (<div key={field} data-breakdown-field={field} className="rounded-2xl bg-muted px-4 py-3">
                      <div className="flex items-center justify-between gap-3">
                        <Label htmlFor={field} className="text-base font-medium">{label}</Label>
                        <div className="flex items-center gap-1">
                          <div className="flex items-baseline gap-0.5">
                            <span className="text-lg text-muted-foreground">$</span>
                            <input id={field} type="number" step="0.01" inputMode="decimal" placeholder="0.00" style={{ width: amountWidth(form[field]) }} value={form[field]} onFocus={() => setOpenBreakdownField(field)} onChange={(e) => updateCategorizedPaymentAmount(field, e.target.value)} className={amountInputClass}/>
                          </div>
                          {!onlyOneSource && removeButton(label, () => {
                                    updateCategorizedPaymentAmount(field, "");
                                    if (field === "posSales" || field === "cashSales") {
                                        const tipsKey = field === "posSales" ? "posTips" : "cashTips";
                                        setForm((prev) => ({ ...prev, [tipsKey]: "" }));
                                    }
                                    if (isFeeField(field)) {
                                        setForm((prev) => ({ ...prev, fees: { ...prev.fees, [field]: "" } }));
                                    }
                                    if (repeatSourceField === field)
                                        setRepeatSourceField(null);
                                    closeSource(field);
                                })}
                        </div>
                      </div>
                      {renderPaymentBreakdownFields(field)}
                      {(field === "posSales" || field === "cashSales") && renderSalesTipsField(field)}
                      {renderProcessingFeeField(field)}
                      {renderRepeatSwitch(field)}
                    </div>))}

                  {/* Personal Cash — its own option, no longer a kind of tip */}
                  {showPersonalCash && isPersonalCashShown && (<div className="flex items-center justify-between gap-3 rounded-2xl bg-muted px-4 py-3">
                      <Label htmlFor="independentUnreportedCash" className="text-base font-medium">Personal Cash</Label>
                      <div className="flex items-center gap-1">
                        <div className="flex items-baseline gap-0.5">
                          <span className="text-lg text-muted-foreground">$</span>
                          <input id="independentUnreportedCash" type="number" step="0.01" inputMode="decimal" placeholder="0.00" style={{ width: amountWidth(form.unreportedCash) }} value={form.unreportedCash} onChange={(e) => setForm({ ...form, unreportedCash: e.target.value })} className={amountInputClass}/>
                        </div>
                        {!onlyOneSource && removeButton("Personal Cash", () => {
                                setForm((prev) => ({ ...prev, unreportedCash: "" }));
                                closeSource("personalCash");
                            })}
                      </div>
                    </div>)}

                  {/* Independent Custom Income Repeater */}
                  {showCustom && (form.customIncome ?? []).map((item, idx) => (<div key={idx} className="space-y-2 rounded-2xl bg-muted px-4 py-3">
                      {/* Name on its own line — it's the part that matters for
                          matching 1099s, so it shouldn't be squeezed. */}
                      <IncomeNameInput className="h-10 rounded-xl border-0 bg-card shadow-none" value={item.label} savedNames={getSavedIncomeNames(settings)} aria-label="Who paid you?" onChange={(label) => {
                                const next = [...form.customIncome];
                                next[idx] = { ...next[idx], label };
                                setForm({ ...form, customIncome: next });
                            }}/>
                      <div className="flex items-center justify-between gap-3">
                        <select value={item.category} aria-label="Income category" onChange={(e) => {
                                const next = [...form.customIncome];
                                next[idx] = {
                                    ...next[idx],
                                    category: e.target.value as IncomeCategory,
                                };
                                setForm({ ...form, customIncome: next });
                            }} className="rounded-full border-0 bg-card px-3 py-1.5 text-sm">
                          <option value="services">Services</option>
                          {tipsEnabled || item.category === "tips" ? <option value="tips">Tips</option> : null}
                          <option value="products">Products</option>
                          <option value="other">Other</option>
                        </select>
                        <div className="flex items-baseline gap-0.5">
                          <span className="text-lg text-muted-foreground">$</span>
                          <input type="number" step="0.01" inputMode="decimal" placeholder="0.00" aria-label="Amount" style={{ width: amountWidth(item.amount) }} value={item.amount} onChange={(e) => {
                                const next = [...form.customIncome];
                                next[idx] = {
                                    ...next[idx],
                                    amount: e.target.value,
                                };
                                setForm({ ...form, customIncome: next });
                            }} className={amountInputClass}/>
                        </div>
                      </div>
                      {(form.customIncome ?? []).length === 1 ? renderRepeatSwitch("custom") : null}
                    </div>))}
                </>);
                })()}

              {repeatSourceField ? (<div className="space-y-3 rounded-2xl bg-accent px-4 py-3">
                  <div className="text-sm font-medium">
                    Repeats: {repeatSourceField === "custom"
                        ? (form.customIncome[0]?.label || "Custom Income")
                        : paymentCategoryConfig[repeatSourceField].label}
                  </div>
                  <RecurringCadenceFields idPrefix="income" cadence={repeatCadence} onCadenceChange={setRepeatCadence} endDate={repeatEndDate} onEndDateChange={setRepeatEndDate} minEndDate={form.date}/>
                </div>) : null}

              {independentEntryTotal > 0 || independentPersonalCash > 0 ? (<div className="flex items-baseline justify-between gap-3 px-1 pt-1">
                  <span className="text-sm text-muted-foreground">Entry total</span>
                  <span className="text-right">
                    <span className="text-2xl font-semibold tabular-nums">{formatCurrency(independentEntryTotal)}</span>
                    {independentPersonalCash > 0 ? (<span className="block text-xs text-muted-foreground tabular-nums">
                        + {formatCurrency(independentPersonalCash)} personal cash
                      </span>) : null}
                  </span>
                </div>) : null}
            </>)}

          {visibility?.showNotes && (<div className="flex items-center justify-between gap-3 rounded-2xl bg-muted px-4 py-1.5">
              <Label htmlFor="notes" className="shrink-0 text-sm font-normal text-muted-foreground">Notes</Label>
              <Input id="notes" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} placeholder="Optional" type="text" className="h-9 border-0 bg-transparent px-0 text-right shadow-none focus-visible:ring-0"/>
            </div>)}

          {voiceFilled && !voiceBusy ? (<VoiceReviewFooter heard={voiceHeard} ask={voiceAsk} onVoice={() => startVoice(voiceAsk)} onUndo={undoVoiceFill} disabled={submitting}>
            {voiceQuestions.map((question) => (<div key={question.id} id={`voice-question-${question.id}`} className="space-y-2 rounded-2xl bg-muted px-4 py-3">
                <p className="text-sm font-medium text-foreground">
                  {question.isTips ? "Where do the" : "Where does"} {formatCurrency(question.amount)}{question.isTips ? " in tips go?" : " go?"}
                </p>
                <div className="flex flex-wrap gap-2">
                  {question.options.map((option) => (<button key={`${option.field}-${option.category ?? ""}`} type="button" onClick={() => answerVoiceQuestion(question, option)} className="rounded-full bg-card px-3 py-1.5 text-sm text-foreground transition-colors hover:bg-secondary">
                      {option.label}
                    </button>))}
                  <button type="button" onClick={() => answerVoiceQuestion(question, null)} className="rounded-full px-3 py-1.5 text-sm text-muted-foreground transition-colors hover:bg-secondary">
                    {visibility.mode === "w2" && !question.isTips ? "Skip, it's my pay" : "Skip"}
                  </button>
                </div>
              </div>))}
              {voiceNotes.map((note) => (<p key={note} className="px-1 text-sm text-muted-foreground">{note}</p>))}
            </VoiceReviewFooter>) : null}

          <div className="flex gap-2 pt-1">
            <Button type="button" variant="ghost" className="h-12 rounded-2xl px-5 text-muted-foreground" onClick={handleClearForm} disabled={submitting}>
              Clear
            </Button>
            <Button type="submit" disabled={submitting} className="h-12 flex-1 rounded-2xl text-base font-semibold">
              {submitting ? "Saving..." : repeatSourceField ? "Add recurring income" : "Add entry"}
            </Button>
          </div>
        </form>
      </CardContent>)}
    </Card>);
}

/** 3 → "3", 2.5 → "2.5" for the "Tipped out (3% of tips)" hint. */
function formatRulePercent(percent: number): string {
    return String(Math.round(percent * 100) / 100);
}

/** Covers are whole guests: "12" stays, "2.5" → "2" (never "25"). */
function wholeNumberText(value: string): string {
    return value.split(/[.,]/)[0].replace(/\D/g, "");
}
