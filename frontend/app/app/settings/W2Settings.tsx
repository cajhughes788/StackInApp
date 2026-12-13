"use client";
import { useEffect, useRef, useState } from "react";
import { TaxProfile } from "@shared/schemas";
import { W2SettingsType } from "@shared/schemas/settings";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { SetupHint } from "@/components/onboarding/setup-guide";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue, } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Info } from "lucide-react";
import NextDynamic from "next/dynamic";
import { v4 as uuid } from "uuid";
import { useTaxProfileStore } from "@/lib/stores/useTaxProfileStore";
import { useWorkspaceStore } from "@/lib/stores/useWorkspaceStore";
const TaxForm = NextDynamic(() => import("@/components/tax/TaxForm"), {
    ssr: false,
});
export default function W2SettingsSection({ data, isInitialSetup = false, onChange, }: {
    data?: Partial<W2SettingsType>;
    isInitialSetup?: boolean;
    onChange: (patch: Partial<W2SettingsType>, behavior?: "immediate" | "deferred") => void;
}) {
    const [local, setLocal] = useState<Partial<W2SettingsType>>(data ?? {});
    const [editingRow, setEditingRow] = useState<number | null>(null);
    const [editingRateId, setEditingRateId] = useState<string | null>(null);
    const [showTaxForm, setShowTaxForm] = useState(false);
    const [isHourInputModeOpen, setIsHourInputModeOpen] = useState(false);
    const hourInputModeRef = useRef<HTMLDivElement | null>(null);
    const workspaceState = useWorkspaceStore((s) => s.state);
    const activeWorkspaceId = workspaceState.status === "ready"
        ? workspaceState.activeWorkspaceId
        : null;
    const hydrateTaxProfileFromCacheOnce = useTaxProfileStore((s) => s.hydrateFromCacheOnce);
    const taxEntry = useTaxProfileStore((s) => activeWorkspaceId ? s.byWorkspaceId[activeWorkspaceId] : undefined);
    const savedTaxProfile = (taxEntry?.taxProfile ?? null) as TaxProfile.Type | null;
    const [deductionErrors, setDeductionErrors] = useState<{
        label?: string;
        amount?: string;
    }[]>([]);
    const [deductionGlobalError, setDeductionGlobalError] = useState<string | null>(null);
    useEffect(() => {
        setLocal(data ?? {});
    }, [data]);
    // Typed text for the tip-out percent, so "3." or a cleared box can be
    // typed without the saved number snapping back mid-edit.
    const [tipOutPercentText, setTipOutPercentText] = useState(() => formatPercent(data?.tipOutRule?.percent));
    const savedTipOutPercent = data?.tipOutRule?.percent;
    useEffect(() => {
        setTipOutPercentText((text) => (Number(text) === (savedTipOutPercent ?? 0) && text.trim() !== "" ? text : formatPercent(savedTipOutPercent)));
    }, [savedTipOutPercent]);
    useEffect(() => {
        if (!activeWorkspaceId)
            return;
        hydrateTaxProfileFromCacheOnce(activeWorkspaceId).catch((error) => {
        });
    }, [activeWorkspaceId, hydrateTaxProfileFromCacheOnce]);
    function update<K extends keyof W2SettingsType>(field: K, value: W2SettingsType[K], behavior: "immediate" | "deferred" = "deferred") {
        setLocal((prev) => ({ ...prev, [field]: value }));
        onChange({ [field]: value }, behavior);
    }
    function updateDeductions(list: W2SettingsType["customDeductions"], behavior: "immediate" | "deferred" = "deferred") {
        update("customDeductions", list, behavior);
    }
    function updateAdditionalRates(list: NonNullable<W2SettingsType["additionalRates"]>, behavior: "immediate" | "deferred" = "deferred") {
        update("additionalRates", list, behavior);
    }
    function promptForHourInputMode() {
        if (!isInitialSetup || !local.useHours || !local.defaultHourlyRate || local.defaultHourlyRate <= 0 || local.workInputMode) {
            return;
        }
        hourInputModeRef.current?.scrollIntoView({
            behavior: "smooth",
            block: "center",
        });
        setIsHourInputModeOpen(true);
    }
    // Amount formatter — unchanged
    function formatCentsInput(raw: string): number {
        const digits = raw.replace(/\D/g, "");
        if (!digits)
            return 0;
        if (digits.length === 1)
            return Number("0.0" + digits);
        if (digits.length === 2)
            return Number("0." + digits);
        const dollars = digits.slice(0, -2);
        const cents = digits.slice(-2);
        return Number(`${dollars}.${cents}`);
    }
    return (<div className="space-y-5">
      <Card>
        <CardHeader>
          <CardTitle>Income goals</CardTitle>
          <SetupHint show={isInitialSetup} step={1}>
            Optional: what you want to earn each pay period or month. Home shows your progress.
          </SetupHint>
        </CardHeader>
        <CardContent className="space-y-2">
          <Label htmlFor="incomeTargetPerPeriod">Income goal per pay period ($)</Label>
          <Input id="incomeTargetPerPeriod" type="number" step="0.01" min="0" placeholder="Optional" value={local.incomeTargetPerPeriod ?? ""} onChange={(e) => {
            const raw = e.target.value;
            if (raw === "")
                return update("incomeTargetPerPeriod", undefined, "deferred");
            update("incomeTargetPerPeriod", Number(raw), "deferred");
        }}/>
          <p className="text-sm text-muted-foreground">
            Your home screen shows each pay period’s gross pay as a % of this goal.
          </p>
          <Label htmlFor="incomeTargetPerMonth" className="block pt-4">Income goal per month ($)</Label>
          <Input id="incomeTargetPerMonth" type="number" step="0.01" min="0" placeholder="Optional" value={local.incomeTargetPerMonth ?? ""} onChange={(e) => {
            const raw = e.target.value;
            if (raw === "")
                return update("incomeTargetPerMonth", undefined, "deferred");
            update("incomeTargetPerMonth", Number(raw), "deferred");
        }}/>
          <p className="text-sm text-muted-foreground">
            Home estimates your month from your usual shifts and shows how close it gets to this goal.
          </p>
        </CardContent>
      </Card>

      {/* Hourly Employee */}
      <Card>
        <CardHeader>
          <CardTitle>Hourly income</CardTitle>
          <SetupHint show={isInitialSetup} step={2}>
            Paid by the hour? Turn this on and add your rate so 521 can work out your pay.
          </SetupHint>
        </CardHeader>
        <CardContent className="space-y-6">
          <div className="flex items-center justify-between">
            <div className="space-y-0.5">
              <Label htmlFor="useHours">Do you have hourly income?</Label>
              <p className="text-sm text-muted-foreground">
                Enables hourly rate, input mode & deductions.
              </p>
            </div>
            <Switch id="useHours" checked={local.useHours ?? false} // FIX: optional boolean must default to false
     onCheckedChange={(v) => update("useHours", v, "immediate")}/>
          </div>

          {local.useHours && (<div className="space-y-6">
              {/* Default Hourly Rate */}
              <div className="space-y-2">
                <Label htmlFor="defaultHourlyRate">Default hourly rate ($)</Label>
                <Input id="defaultHourlyRate" type="number" step="0.01" placeholder="0.00" value={local.defaultHourlyRate ?? ""} // FIX: sparse optional numeric
         onChange={(e) => {
                const raw = e.target.value;
                // FIX: blank input should clear field (undefined), not force 0
                if (raw === "")
                    return update("defaultHourlyRate", undefined, "deferred");
                update("defaultHourlyRate", Number(raw), "deferred");
            }} onBlur={() => promptForHourInputMode()}/>
                {isInitialSetup &&
                    local.useHours &&
                    (local.defaultHourlyRate ?? 0) > 0 &&
                    !local.workInputMode ? (<p className="text-sm font-medium text-emerald-700 dark:text-emerald-400">
                    Next: choose how you want to enter your hours below.
                  </p>) : null}
                <div className="space-y-1 pt-1">
                  <Label htmlFor="defaultRateTitle" className="text-sm font-normal text-muted-foreground">
                    Default rate title
                  </Label>
                  <Input id="defaultRateTitle" placeholder="Default" maxLength={60} value={local.defaultRateTitle ?? ""} onChange={(e) => {
                const raw = e.target.value;
                update("defaultRateTitle", raw.trim() === "" ? undefined : raw, "deferred");
            }}/>
                </div>
              </div>

              {/* Additional Rates */}
              <div className="space-y-3">
                <Label>Additional rates</Label>
                <p className="text-xs text-muted-foreground">
                  Add other positions you work (like bartender or trainer). New
                  entries use your default rate, and you can pick one of these
                  from a dropdown when adding an entry.
                </p>

                {(local.additionalRates ?? []).map((r) => {
                const isEditing = editingRateId === r.id;
                const list = local.additionalRates ?? [];
                if (!isEditing) {
                    return (<div key={r.id} className="flex items-center justify-between rounded-2xl bg-muted px-4 py-3">
                        <div className="flex min-w-0 items-center space-x-3">
                          <Label className="truncate">{r.title}</Label>
                          <span className="text-sm text-muted-foreground">
                            ${r.rate.toFixed(2)}/hr
                          </span>
                        </div>

                        <div className="flex items-center space-x-2">
                          <Button size="sm" variant="outline" onClick={() => setEditingRateId(r.id)}>
                            Edit
                          </Button>
                          <Button size="sm" variant="destructive" onClick={() => updateAdditionalRates(list.filter((x) => x.id !== r.id), "immediate")}>
                            Remove
                          </Button>
                        </div>
                      </div>);
                }
                const patchRate = (next: Partial<typeof r>) => updateAdditionalRates(list.map((x) => x.id === r.id ? { ...x, ...next } : x), "deferred");
                return (<Card key={r.id} className="p-4 space-y-3">
                      <Input placeholder="Job title (e.g. Bartender)" maxLength={60} value={r.title} onChange={(e) => patchRate({ title: e.target.value })}/>
                      <Input placeholder="Hourly rate ($)" type="number" step="0.01" min="0" value={r.rate === 0 ? "" : r.rate} onChange={(e) => patchRate({ rate: e.target.value === "" ? 0 : Number(e.target.value) })}/>

                      <div className="flex justify-end space-x-2">
                        <Button variant="secondary" onClick={() => {
                        if (r.title.trim() === "" && r.rate === 0) {
                            updateAdditionalRates(list.filter((x) => x.id !== r.id), "immediate");
                        }
                        setEditingRateId(null);
                    }}>
                          Cancel
                        </Button>

                        <Button onClick={() => setEditingRateId(null)}>
                          Save
                        </Button>
                      </div>
                    </Card>);
            })}

                <Button type="button" variant="outline" onClick={() => {
                const id = uuid();
                updateAdditionalRates([...(local.additionalRates ?? []), { id, title: "", rate: 0 }], "immediate");
                setEditingRateId(id);
            }}>
                  + Add Rate
                </Button>
              </div>

              {/* Hour Input Mode */}
              <div ref={hourInputModeRef} className="space-y-2">
                <Label>Hour input mode</Label>
                <Select open={isHourInputModeOpen} onOpenChange={setIsHourInputModeOpen} value={local.workInputMode} onValueChange={(v) => {
                update("workInputMode", v as W2SettingsType["workInputMode"], "immediate");
                setIsHourInputModeOpen(false);
            }}>
                  <SelectTrigger>
                    <SelectValue placeholder="Choose hour input mode" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="enter_hours">Enter hours manually</SelectItem>
                    <SelectItem value="enter_in_out_times">
                      Enter in/out times
                    </SelectItem>
                  </SelectContent>
                </Select>
                {isInitialSetup && local.useHours && !local.workInputMode ? (<p className="text-sm text-emerald-700 dark:text-emerald-400 dark:text-emerald-300">
                    Pick one to finish your hourly income setup.
                  </p>) : null}
              </div>

              {/* Break Deduction */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <div>
                    <Label htmlFor="autoBreakDeduction">Break deduction</Label>
                    <p className="text-sm text-muted-foreground">
                      Automatically deduct selected break duration.
                    </p>
                  </div>
                  <Switch id="autoBreakDeduction" checked={local.autoBreakDeduction ?? false} // FIX: optional boolean
         onCheckedChange={(c) => update("autoBreakDeduction", c, "immediate")}/>
                </div>

                {local.autoBreakDeduction && (<div className="flex justify-end">
                    <select className="border rounded-md px-2 py-1 text-sm" value={local.breakMinutesDefault ?? 30} // UI fallback only
             onChange={(e) => update("breakMinutesDefault", Number(e.target.value), "immediate")}>
                      <option value={15}>15 min</option>
                      <option value={30}>30 min</option>
                      <option value={45}>45 min</option>
                      <option value={60}>60 min</option>
                    </select>
                  </div>)}
              </div>

              {/* Additional Deductions */}
              <div className="space-y-3 pt-2">
                <div className="flex items-center justify-between">
                  <Label>Additional deductions</Label>
                  <div className="text-sm text-muted-foreground cursor-default">
                    i
                  </div>
                </div>

                <p className="text-xs text-muted-foreground">
                  Create regular, customizable deductions (like uniforms or
                  meals). These will appear as checkboxes in your entry form so
                  you can include or skip them per shift.
                </p>

                {deductionGlobalError && (<p className="text-xs text-destructive">
                    {deductionGlobalError}
                  </p>)}

                {(local.customDeductions ?? []).map((d, index) => {
                const isEditing = editingRow === index;
                if (!isEditing) {
                    return (<div key={index} className="flex items-center justify-between rounded-2xl bg-muted px-4 py-3">
                        <div className="flex items-center space-x-3">
                          <Label>{d.label}</Label>
                          <span className="text-sm text-muted-foreground">
                            ${d.amount.toFixed(2)}
                          </span>
                        </div>

                        <div className="flex items-center space-x-2">
                          <Button size="sm" variant="outline" onClick={() => setEditingRow(index)}>
                            Edit
                          </Button>
                          <Button size="sm" variant="destructive" onClick={() => {
                            const updated = [
                                ...(local.customDeductions ?? []),
                            ];
                            updated.splice(index, 1);
                            updateDeductions(updated, "immediate");
                            const errCopy = [...deductionErrors];
                            errCopy.splice(index, 1);
                            setDeductionErrors(errCopy);
                        }}>
                            Remove
                          </Button>
                        </div>
                      </div>);
                }
                return (<Card key={index} className="p-4 space-y-3">
                      <div className="space-y-1">
                        <Input placeholder="Label" value={d.label} onChange={(e) => {
                        const updated = [
                            ...(local.customDeductions ?? []),
                        ];
                        updated[index] = {
                            ...updated[index],
                            label: e.target.value,
                        };
                        updateDeductions(updated, "deferred");
                    }}/>
                      </div>

                      <div className="space-y-1">
                        <Input placeholder="Amount" value={d.amount === 0 ? "" : d.amount.toString()} onChange={(e) => {
                        const formatted = formatCentsInput(e.target.value);
                        const updated = [
                            ...(local.customDeductions ?? []),
                        ];
                        updated[index] = {
                            ...updated[index],
                            amount: formatted,
                        };
                        updateDeductions(updated, "deferred");
                    }}/>
                      </div>

                      <div className="flex justify-end space-x-2">
                        <Button variant="secondary" onClick={() => {
                        const arr = [...(local.customDeductions ?? [])];
                        const d = arr[index];
                        const isNewEmpty = (d.label ?? "").trim() === "" &&
                            (d.amount ?? 0) === 0;
                        if (isNewEmpty) {
                            arr.splice(index, 1);
                            updateDeductions(arr, "immediate");
                            const errCopy = [...deductionErrors];
                            errCopy.splice(index, 1);
                            setDeductionErrors(errCopy);
                        }
                        setEditingRow(null);
                    }}>
                          Cancel
                        </Button>

                        <Button onClick={() => setEditingRow(null)}>
                          Save
                        </Button>
                      </div>
                    </Card>);
            })}

                <Button type="button" variant="outline" onClick={() => {
                const arr = local.customDeductions ?? [];
                updateDeductions([...arr, { label: "", amount: 0 }], "immediate");
                setEditingRow(arr.length);
                setDeductionErrors((prev) => [...prev, {}]);
                setDeductionGlobalError(null);
            }}>
                  + Add Deduction
                </Button>
              </div>
            </div>)}
        </CardContent>
      </Card>

      {/* Tipped Employee */}
      <Card>
        <CardHeader>
          <CardTitle>Tip income</CardTitle>
        </CardHeader>
        <CardContent className="space-y-6">
          <div className="flex items-center justify-between">
            <div className="space-y-0.5">
              <Label htmlFor="isTippedEmployee">
                Do you have tip income?
              </Label>
              <p className="text-sm text-muted-foreground">
                Enables tracking of cash and credit tips.
              </p>
            </div>
            <Switch id="isTippedEmployee" checked={local.isTippedEmployee ?? false} // FIX: optional boolean
     onCheckedChange={(v) => update("isTippedEmployee", v, "immediate")}/>
          </div>

          {local.isTippedEmployee && (<div className="space-y-6">
              <p className="text-sm text-muted-foreground">
                Choose what you would like to track.
              </p>

              <div className="flex items-center justify-between">
                <Label htmlFor="askCardTips">Total charge tips</Label>
                <Switch id="askCardTips" checked={local.askCardTips ?? false} // FIX
         onCheckedChange={(v) => update("askCardTips", v, "immediate")}/>
              </div>

              <div className="flex items-center justify-between">
                <Label htmlFor="askReportedCash">Reported cash</Label>
                <Switch id="askReportedCash" checked={local.askReportedCash ?? false} // FIX
         onCheckedChange={(v) => update("askReportedCash", v, "immediate")}/>
              </div>

              <div className="flex items-center justify-between">
                <div>
                  <Label htmlFor="askUnreportedCash">
                    Personal cash
                  </Label>
                  <p className="text-xs text-muted-foreground">
                    For personal tracking only — your data stays yours.
                  </p>
                </div>
                <Switch id="askUnreportedCash" checked={local.askUnreportedCash ?? false} // FIX
         onCheckedChange={(v) => update("askUnreportedCash", v, "immediate")}/>
              </div>

              {local.askUnreportedCash && (<div className="flex items-center justify-between pl-2">
                  <div>
                    <Label htmlFor="includeUnreportedInUI">
                      Include personal cash in income totals?
                    </Label>
                    <p className="text-xs text-muted-foreground">
                      Does not affect tax estimations; appears in totals +
                      averages.
                    </p>
                  </div>
                  <Switch id="includeUnreportedInUI" checked={local.includeUnreportedInUI ?? false} // FIX
             onCheckedChange={(v) => update("includeUnreportedInUI", v, "immediate")}/>
                </div>)}

              {/* Restaurant numbers: sales (tip %) and covers */}
              <div className="flex items-center justify-between gap-4">
                <div>
                  <Label htmlFor="askSales">Sales</Label>
                  <p className="text-xs text-muted-foreground">
                    Your sales for the shift, to see your tip %.
                  </p>
                </div>
                <Switch id="askSales" checked={local.askSales ?? false} onCheckedChange={(v) => update("askSales", v, "immediate")}/>
              </div>

              <div className="flex items-center justify-between gap-4">
                <div>
                  <Label htmlFor="askCovers">Covers</Label>
                  <p className="text-xs text-muted-foreground">
                    How many guests you served, to see your tips per guest.
                  </p>
                </div>
                <Switch id="askCovers" checked={local.askCovers ?? false} onCheckedChange={(v) => update("askCovers", v, "immediate")}/>
              </div>

              {/* Tip-outs */}
              <div className="flex items-center justify-between gap-4">
                <div>
                  <Label htmlFor="askTipOut">Tip-outs</Label>
                  <p className="text-xs text-muted-foreground">
                    Tips you hand to bussers, the bar, the host or a tip pool.
                    They come out of what you keep.
                  </p>
                </div>
                <Switch id="askTipOut" checked={local.askTipOut ?? false} onCheckedChange={(v) => update("askTipOut", v, "immediate")}/>
              </div>

              {local.askTipOut && (<div className="space-y-2 pl-2">
                  <div className="flex items-center justify-between gap-4">
                    <Label htmlFor="tipOutRule" className="font-normal">
                      Fill in the tip-out for me
                    </Label>
                    <select id="tipOutRule" className="border rounded-md px-2 py-1 text-sm bg-background" value={local.tipOutRule ? local.tipOutRule.basis : "none"} onChange={(e) => {
                    const basis = e.target.value;
                    if (basis === "none") {
                        update("tipOutRule", null, "immediate");
                        setTipOutPercentText("");
                        return;
                    }
                    if (basis === "kept") {
                        update("tipOutRule", { basis: "kept", percent: 0 }, "immediate");
                        setTipOutPercentText("");
                        return;
                    }
                    update("tipOutRule", { basis: basis as "tips" | "sales", percent: local.tipOutRule?.basis === "kept" ? 0 : local.tipOutRule?.percent ?? 0 }, "immediate");
                }}>
                      <option value="none">No, I'll type it</option>
                      <option value="tips">A % of my tips</option>
                      {/* Needs the Sales box; kept while chosen so the picker never shows blank. */}
                      {(local.askSales || local.tipOutRule?.basis === "sales") && (<option value="sales">A % of my sales</option>)}
                      <option value="kept">From the charge tips I kept</option>
                    </select>
                  </div>

                  {local.tipOutRule && local.tipOutRule.basis !== "kept" && (<div className="flex items-center justify-between gap-4">
                      <Label htmlFor="tipOutPercent" className="font-normal">
                        Percent
                      </Label>
                      <div className="flex items-center gap-1">
                        <Input id="tipOutPercent" type="number" inputMode="decimal" step="0.1" min={0} max={100} placeholder="0" className="w-20 text-right" value={tipOutPercentText} onChange={(e) => {
                        const text = e.target.value;
                        setTipOutPercentText(text);
                        const n = Number(text);
                        if (text.trim() === "" || !Number.isFinite(n))
                            return;
                        const percent = Math.min(Math.max(n, 0), 100);
                        update("tipOutRule", { basis: local.tipOutRule!.basis, percent }, "deferred");
                    }} onBlur={() => setTipOutPercentText(formatPercent(local.tipOutRule?.percent))}/>
                        <span className="text-sm text-muted-foreground">%</span>
                      </div>
                    </div>)}

                  {local.tipOutRule && (<p className="text-xs text-muted-foreground">
                      {local.tipOutRule.basis === "kept"
                        ? "Each shift asks for your total charge tips and the charge tips you kept. Tipped out is the difference, worked out for you."
                        : local.tipOutRule.basis === "sales" && !local.askSales
                        ? "Turn on Sales above so there's a sales amount to work from."
                        : (local.tipOutRule.percent ?? 0) > 0
                        ? `Each shift's tip-out starts at ${formatPercent(local.tipOutRule.percent)}% of your ${local.tipOutRule.basis === "sales" ? "sales" : "card and cash tips"}. You can always change it.`
                        : "Enter a percent to have each shift's tip-out filled in."}
                    </p>)}
                </div>)}

              {/* Tips from others */}
              <div className="flex items-center justify-between gap-4">
                <div>
                  <Label htmlFor="askTipIn">Tips you get from others</Label>
                  <p className="text-xs text-muted-foreground">
                    Tips shared with you, like a tip pool or servers tipping out
                    the bar. They add to what you keep.
                  </p>
                </div>
                <Switch id="askTipIn" checked={local.askTipIn ?? false} onCheckedChange={(v) => update("askTipIn", v, "immediate")}/>
              </div>

              {/* Tip sheet (Add entry → receipt button, or the Safari Shortcut) */}
              <div className="space-y-1.5">
                <Label htmlFor="tipSheetName">Name on tip-out sheet</Label>
                <Input id="tipSheetName" placeholder="Picked the first time you log a tip sheet" value={local.tipSheetName ?? ""} maxLength={120} onChange={(e) => update("tipSheetName", e.target.value.trim() === "" ? null : e.target.value, "deferred")}/>
                <p className="text-xs text-muted-foreground">
                  Your line on your restaurant&apos;s tip-out sheet, as it&apos;s printed
                  (your name, or your employee number). A screenshot of the sheet then logs your shift for you.
                </p>
              </div>
            </div>)}
        </CardContent>
      </Card>

      {/* Paycheck Preview */}
      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <CardTitle>Paycheck preview</CardTitle>
            <Popover>
              <PopoverTrigger asChild>
                <button type="button" className="text-muted-foreground hover:text-foreground" aria-label="Paycheck preview info">
                  <Info className="h-4 w-4" />
                </button>
              </PopoverTrigger>
              <PopoverContent className="w-72 text-sm" align="start" sideOffset={6}>
                We use these settings to estimate your take-home pay for this workspace.
              </PopoverContent>
            </Popover>
          </div>
          <p className="text-sm text-muted-foreground">
            This is a paycheck preview, not a filed tax return.
          </p>
        </CardHeader>
        <CardContent className="space-y-6">
          <div className="flex items-center justify-between">
            <Switch id="autoTaxCalculation" checked={local.autoTaxCalculation ?? false} // FIX: optional boolean safety
     onCheckedChange={(checked) => {
            update("autoTaxCalculation", checked, "immediate");
            if (checked && !savedTaxProfile) {
                setShowTaxForm(true);
                return;
            }
            setShowTaxForm(false);
        }}/>
          </div>

          {local.autoTaxCalculation && (<>
              {showTaxForm ? (<div className="mt-4 space-y-4">
                  <TaxForm onClose={() => setShowTaxForm(false)}/>
                </div>) : savedTaxProfile ? (<div className="mt-4 flex flex-col gap-3 rounded-2xl bg-muted p-4 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0">
                    <p className="font-medium">Paycheck estimate profile saved</p>
                    <p className="text-sm text-muted-foreground">
                      {(savedTaxProfile.state || "No state selected")} • {savedTaxProfile.filingStatus === "marriedJoint"
                        ? "Married filing jointly"
                        : savedTaxProfile.filingStatus === "marriedSeparate"
                            ? "Married filing separately"
                            : savedTaxProfile.filingStatus === "headOfHousehold"
                                ? "Head of household"
                                : "Single"} • {savedTaxProfile.dependents ?? 0} dependents
                    </p>
                  </div>
                  <Button variant="outline" size="sm" className="w-full sm:w-auto" onClick={() => setShowTaxForm(true)}>
                    Edit Details
                  </Button>
                </div>) : (<div className="mt-4 flex flex-col gap-3 rounded-2xl bg-muted p-4 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0">
                    <p className="font-medium">Paycheck estimate details needed</p>
                    <p className="text-sm text-muted-foreground">
                      Add your filing status, work state, and any paycheck deductions you want reflected.
                    </p>
                  </div>
                  <Button variant="outline" size="sm" className="w-full sm:w-auto" onClick={() => setShowTaxForm(true)}>
                    Set Up Estimate
                  </Button>
                </div>)}
            </>)}
        </CardContent>
      </Card>

      {/* Pay Schedule */}
      <Card>
        <CardHeader>
          <CardTitle>Pay schedule</CardTitle>
          <SetupHint show={isInitialSetup} step={3}>
            Pick how often you&rsquo;re paid so your totals line up with your paychecks.
          </SetupHint>
        </CardHeader>
        <CardContent className="space-y-6">
          <div className="space-y-2">
            <Label htmlFor="payFrequency">Pay frequency</Label>
            <Select value={local.payFrequency} onValueChange={(v) => update("payFrequency", v as W2SettingsType["payFrequency"], "immediate")}>
              <SelectTrigger id="payFrequency">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="weekly">Weekly</SelectItem>
                <SelectItem value="biweekly">Biweekly</SelectItem>
                <SelectItem value="semi-monthly">Semi-monthly</SelectItem>
                <SelectItem value="monthly">Monthly</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-2">
            <Label htmlFor="payPeriodStartDate">
              Pay period start date
            </Label>
            <Input id="payPeriodStartDate" type="date" value={local.payPeriodStartDate} onChange={(e) => update("payPeriodStartDate", e.target.value, "deferred")}/>
            <p className="text-sm text-muted-foreground">
              The first day of your current or most recent pay period.
            </p>
          </div>
        </CardContent>
      </Card>
    </div>);
}

/** 3 → "3", 2.5 → "2.5"; blank when there's no percent yet. */
function formatPercent(percent: number | null | undefined): string {
    if (percent == null || !(percent > 0))
        return "";
    return String(Math.round(percent * 100) / 100);
}
