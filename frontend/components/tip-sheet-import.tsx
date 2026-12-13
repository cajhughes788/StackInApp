"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { ReceiptText } from "lucide-react"

import {
  findMyLine,
  lineKey,
  linesAddUp,
  tipSheetDate,
  tipSheetToShift,
  TIP_SHEET_MAX_IMAGES,
  type TipSheet,
  type TipSheetLine,
  type TipSheetShift,
} from "@shared/tipSheet"
import type { W2FormVisibility } from "@shared/entryVisibility"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { ToastAction } from "@/components/ui/toast"
import { toast } from "@/hooks/use-toast"
import { formatCurrency } from "@/lib/helpers"
import { readTipSheet, wakeVoiceEntry } from "@/lib/api/voiceEntryApi"
import { useTipSheetStore } from "@/lib/stores/useTipSheetStore"
import { useEntriesStore } from "@/lib/stores/useEntriesStore"
import { useSettingsStore } from "@/lib/stores/useSettingsStore"
import * as settingsService from "@/lib/domain/settingsService"
import * as entriesService from "@/lib/domain/entriesService"

// A restaurant's nightly tip-out sheet → one W-2 shift (shared/tipSheet.ts).
// A screenshot is read by the server; the Safari Shortcut hands the sheet
// over by link (tip-sheet-link-handler.tsx). The first time, the person
// taps their own line; after that a sheet saves on its own unless the shift
// needs something the sheet can't show (hours, cash), which one short
// question asks. "Logged" then offers Undo and Edit.

export type TipSheetFill = TipSheetShift & {
  unreportedCash: number | null
  hours: number | null
}

type Props = {
  workspaceId: string
  visibility: W2FormVisibility
  tipSheetName: string | null
  disabled: boolean
  /** Fills the Add entry form and saves it; the new entry's id, or null if it didn't save. */
  saveShift: (fill: TipSheetFill) => Promise<string | null>
  /** Fills the Add entry form for the person to finish, with a note. */
  fillForm: (fill: Partial<TipSheetFill> & { date: string }, note: string) => void
}

type Step =
  | { kind: "idle" }
  | { kind: "reading" }
  | { kind: "pickLine"; sheet: TipSheet; savedMissing: boolean }
  | { kind: "duplicate"; sheet: TipSheet; line: TipSheetLine; existingId: string }
  | { kind: "ask"; sheet: TipSheet; line: TipSheetLine; replaceId: string | null }
  | { kind: "message"; title: string; text: string; retry: boolean }

const MAX_SIDE = 2000

/** A screenshot shrunk to a size the server takes, as JPEG base64. */
async function shrink(file: File): Promise<{ mediaType: "image/jpeg"; data: string }> {
  const url = URL.createObjectURL(file)
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image()
      el.onload = () => resolve(el)
      el.onerror = () => reject(new Error("image"))
      el.src = url
    })
    // Phone screenshots are tall: keep the text sharp, cap the long side.
    const scale = Math.min(1, 1200 / img.naturalWidth, MAX_SIDE * 1.4 / img.naturalHeight)
    const canvas = document.createElement("canvas")
    canvas.width = Math.round(img.naturalWidth * scale)
    canvas.height = Math.round(img.naturalHeight * scale)
    const ctx = canvas.getContext("2d")
    if (!ctx) throw new Error("canvas")
    ctx.fillStyle = "#fff"
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
    const dataUrl = canvas.toDataURL("image/jpeg", 0.85)
    return { mediaType: "image/jpeg", data: dataUrl.slice(dataUrl.indexOf(",") + 1) }
  } finally {
    URL.revokeObjectURL(url)
  }
}

function shortDate(dateKey: string): string {
  const [y, m, d] = dateKey.split("-").map(Number)
  return new Date(y, m - 1, d).toLocaleDateString(undefined, { month: "short", day: "numeric" })
}

function moneyText(n: number | null | undefined): string {
  return n == null ? "" : String(n)
}

export default function TipSheetImport({ workspaceId, visibility, tipSheetName, disabled, saveShift, fillForm }: Props) {
  const [step, setStep] = useState<Step>({ kind: "idle" })
  const [cash, setCash] = useState("")
  const [personalCash, setPersonalCash] = useState("")
  const [hours, setHours] = useState("")
  const [saving, setSaving] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)
  // The saved name, including one picked a moment ago (settings save async).
  const savedNameRef = useRef<string | null>(tipSheetName)
  useEffect(() => {
    savedNameRef.current = tipSheetName
  }, [tipSheetName])

  const close = () => {
    if (!saving) setStep({ kind: "idle" })
  }

  // The sheet's date already has a shift? Ask before adding a second one.
  const existingShiftOn = useCallback(
    (date: string): string | null => {
      const entries = useEntriesStore.getState().byWorkspaceId[workspaceId]?.entries ?? []
      const found = entries.find((e: any) => e?.date === date && e?.workspace === "w2" && e?.kind !== "refund")
      return (found?.id as string | undefined) ?? null
    },
    [workspaceId]
  )

  const fillFormFromSheet = useCallback(
    (sheet: TipSheet, note: string, line?: TipSheetLine | null) => {
      const date = tipSheetDate(sheet, new Date())
      const shift = line ? tipSheetToShift(sheet, line, { useTipOuts: visibility.showTipOut, now: new Date() }) : null
      fillForm(
        shift?.ok
          ? { ...shift.shift, unreportedCash: null, hours: null }
          : { date, ...(sheet.sales != null ? { sales: sheet.sales } : {}) },
        note
      )
      setStep({ kind: "idle" })
    },
    [fillForm, visibility.showTipOut]
  )

  const save = useCallback(
    async (sheet: TipSheet, line: TipSheetLine, replaceId: string | null, answers: { cash: string; personalCash: string; hours: string } | null) => {
      const now = new Date()
      const cashKept = answers && visibility.showReportedCash && answers.cash.trim() !== "" ? Number(answers.cash) : null
      const result = tipSheetToShift(sheet, line, { useTipOuts: visibility.showTipOut, cashKept, now })
      if (!result.ok) {
        fillFormFromSheet(sheet, "Some numbers on that sheet didn't add up. Check them, then tap Add entry.", null)
        return
      }
      const fill: TipSheetFill = {
        ...result.shift,
        unreportedCash: answers && visibility.showUnreportedCash && answers.personalCash.trim() !== "" ? Number(answers.personalCash) : null,
        hours: answers && visibility.showHoursManual && answers.hours.trim() !== "" ? Number(answers.hours) : null,
      }
      setSaving(true)
      try {
        if (replaceId) await entriesService.removeEntry(workspaceId, replaceId)
        const id = await saveShift(fill)
        if (!id) {
          setStep({ kind: "idle" })
          return
        }
        setStep({ kind: "idle" })
        const salesText = fill.sales != null && visibility.showSales ? `${formatCurrency(fill.sales)} sales, ` : ""
        const { dismiss } = toast({
          title: `Logged ${shortDate(fill.date)}`,
          description: `${salesText}${formatCurrency(fill.kept)} tips kept`,
          duration: 8000,
          action: (
            <div className="flex gap-2">
              <ToastAction
                altText="Edit this shift"
                onClick={() => {
                  dismiss()
                  void entriesService.removeEntry(workspaceId, id).then(() =>
                    fillForm(fill, "Change anything, then tap Add entry.")
                  )
                }}
              >
                Edit
              </ToastAction>
              <ToastAction
                altText="Undo this shift"
                onClick={() => {
                  dismiss()
                  void entriesService
                    .removeEntry(workspaceId, id)
                    .then(() => toast({ title: "Shift removed" }))
                    .catch(() => toast({ title: "Couldn't remove that shift", description: "Delete it from your records below.", variant: "destructive" }))
                }}
              >
                Undo
              </ToastAction>
            </div>
          ),
        })
      } catch {
        setStep({ kind: "message", title: "Couldn't save that shift", text: "Check your connection and try again.", retry: false })
      } finally {
        setSaving(false)
      }
    },
    [fillForm, fillFormFromSheet, saveShift, visibility, workspaceId]
  )

  // After the person's line is known: duplicate check, then the question or save.
  const continueWith = useCallback(
    (sheet: TipSheet, line: TipSheetLine, replaceId: string | null, checkedDuplicate: boolean) => {
      const date = tipSheetDate(sheet, new Date())
      if (!checkedDuplicate) {
        const existingId = existingShiftOn(date)
        if (existingId) {
          setStep({ kind: "duplicate", sheet, line, existingId })
          return
        }
      }
      if (visibility.showSales && (sheet.sales == null || sheet.sales <= 0)) {
        fillFormFromSheet(sheet, "Couldn't find total sales on that sheet. Add them, then tap Add entry.", line)
        return
      }
      // In and out times are too fiddly for one question: finish in the form.
      if (visibility.showInOutTimes) {
        fillFormFromSheet(sheet, "Add your in and out times, then tap Add entry.", line)
        return
      }
      if (visibility.showReportedCash || visibility.showUnreportedCash || visibility.showHoursManual) {
        setCash(line.cashTips > 0 ? moneyText(line.cashTips) : "")
        setPersonalCash("")
        setHours("")
        setStep({ kind: "ask", sheet, line, replaceId })
        return
      }
      void save(sheet, line, replaceId, null)
    },
    [existingShiftOn, fillFormFromSheet, save, visibility]
  )

  const start = useCallback(
    (sheet: TipSheet) => {
      if (sheet.lines.length === 0) {
        fillFormFromSheet(sheet, "Couldn't find the tip-out list on that sheet. Add your tips, then tap Add entry.", null)
        return
      }
      const mine = findMyLine(sheet, savedNameRef.current)
      if (!mine) {
        setStep({ kind: "pickLine", sheet, savedMissing: Boolean(savedNameRef.current) })
        return
      }
      continueWith(sheet, mine, null, false)
    },
    [continueWith, fillFormFromSheet]
  )

  const pickLine = useCallback(
    (sheet: TipSheet, line: TipSheetLine) => {
      const key = lineKey(line)
      savedNameRef.current = key
      // Remembered for next time (Settings → Tip income).
      const current = useSettingsStore.getState().byWorkspaceId[workspaceId]?.data
      if (current) {
        useSettingsStore.getState().setSettings(
          workspaceId,
          { ...current, w2: { ...(current.w2 ?? {}), tipSheetName: key } },
          { source: "optimistic", localUpdatedAt: Date.now() }
        )
      }
      void settingsService
        .save(workspaceId, { w2: { tipSheetName: key } })
        .then((saved) => {
          if (saved.source === "backend" && saved.data) {
            useSettingsStore.getState().setSettings(workspaceId, saved.data, {
              source: "backend",
              remoteMeta: saved.remoteMeta,
              lastSuccessfulSyncAt: saved.lastSuccessfulSyncAt,
              localUpdatedAt: saved.localUpdatedAt,
            })
          }
        })
        .catch(() => {})
      continueWith(sheet, line, null, false)
    },
    [continueWith, workspaceId]
  )

  // A sheet handed over by the Shortcut (or a screenshot read below).
  const request = useTipSheetStore((s) => s.request)
  useEffect(() => {
    if (!request || disabled) return
    const taken = useTipSheetStore.getState().take(workspaceId)
    if (taken) start(taken.sheet)
  }, [request, workspaceId, disabled, start])

  const onFiles = async (files: FileList | null) => {
    const list = Array.from(files ?? []).slice(0, TIP_SHEET_MAX_IMAGES)
    if (fileRef.current) fileRef.current.value = ""
    if (list.length === 0) return
    setStep({ kind: "reading" })
    try {
      const images = await Promise.all(list.map(shrink))
      const result = await readTipSheet(images)
      if (!result.isTipSheet || !result.sheet) {
        setStep({
          kind: "message",
          title: "That doesn't look like a tip sheet",
          text: "Take a screenshot of the summary after you tap Send, with the totals and the tip-out list showing.",
          retry: true,
        })
        return
      }
      setStep({ kind: "idle" })
      start(result.sheet)
    } catch (error) {
      const text = error instanceof Error && /voice a lot today/.test(error.message)
        ? "You've read a lot of sheets today. Type this one in, and it's back tomorrow."
        : "Check your connection and try again."
      setStep({ kind: "message", title: "Couldn't read that screenshot", text, retry: true })
    }
  }

  const chooseScreenshot = () => {
    wakeVoiceEntry()
    fileRef.current?.click()
  }

  const askValid =
    step.kind === "ask" &&
    (!visibility.showHoursManual || (hours.trim() !== "" && Number(hours) >= 0 && Number(hours) <= 24)) &&
    [cash, personalCash].every((v) => v.trim() === "" || Number(v) >= 0)

  return (
    <>
      <Button
        type="button"
        variant="secondary"
        size="icon"
        className="size-10 shrink-0 rounded-full"
        onClick={chooseScreenshot}
        aria-label="Log a shift from a tip sheet screenshot"
        disabled={disabled || step.kind === "reading" || saving}
      >
        <ReceiptText />
      </Button>
      <input
        ref={fileRef}
        type="file"
        accept="image/*"
        multiple
        className="hidden"
        onChange={(e) => void onFiles(e.target.files)}
      />

      <Dialog open={step.kind !== "idle"} onOpenChange={(open) => (!open ? close() : undefined)}>
        <DialogContent className="max-h-[85vh] overflow-y-auto rounded-[22px] sm:max-w-md">
          {step.kind === "reading" ? (
            <DialogHeader>
              <DialogTitle>Reading your tip sheet…</DialogTitle>
              <DialogDescription>This takes a few seconds.</DialogDescription>
            </DialogHeader>
          ) : null}

          {step.kind === "pickLine" ? (
            <>
              <DialogHeader>
                <DialogTitle>Which one is you?</DialogTitle>
                <DialogDescription>
                  {step.savedMissing
                    ? `Your line (${savedNameRef.current}) isn't on this sheet. Tap yours, or choose a screenshot that shows it.`
                    : "Tap your line. 521 remembers it for next time (Settings → Tip income)."}
                </DialogDescription>
              </DialogHeader>
              <div className="space-y-2">
                {step.sheet.lines.map((line, i) => (
                  <button
                    key={`${line.name}-${line.employeeId ?? ""}-${i}`}
                    type="button"
                    className="flex w-full items-center justify-between gap-3 rounded-2xl border border-card-border px-4 py-3 text-left hover:bg-muted/50"
                    onClick={() => pickLine(step.sheet, line)}
                  >
                    <span className="min-w-0">
                      <span className="block font-medium text-foreground">{line.name}</span>
                      {line.employeeId ? <span className="block text-xs text-muted-foreground">{line.employeeId}</span> : null}
                    </span>
                    <span className="tabular-nums text-sm text-muted-foreground">{formatCurrency(line.chargeTips)}</span>
                  </button>
                ))}
              </div>
              {!linesAddUp(step.sheet) ? (
                <p className="text-xs text-muted-foreground">Not everyone fit on this screenshot. If you&apos;re not listed, choose one that shows your line.</p>
              ) : null}
              <DialogFooter>
                <Button type="button" variant="ghost" className="rounded-full" onClick={chooseScreenshot}>Choose another screenshot</Button>
              </DialogFooter>
            </>
          ) : null}

          {step.kind === "duplicate" ? (
            <>
              <DialogHeader>
                <DialogTitle>You already have a shift on {shortDate(tipSheetDate(step.sheet, new Date()))}</DialogTitle>
                <DialogDescription>Replace it with this tip sheet, or keep both?</DialogDescription>
              </DialogHeader>
              <DialogFooter className="gap-2">
                <Button type="button" variant="ghost" className="rounded-full" onClick={close}>Cancel</Button>
                <Button type="button" variant="secondary" className="rounded-full" onClick={() => continueWith(step.sheet, step.line, null, true)}>Keep both</Button>
                <Button type="button" className="rounded-full" onClick={() => continueWith(step.sheet, step.line, step.existingId, true)}>Replace</Button>
              </DialogFooter>
            </>
          ) : null}

          {step.kind === "ask" ? (
            <form
              onSubmit={(e) => {
                e.preventDefault()
                if (askValid) void save(step.sheet, step.line, step.replaceId, { cash, personalCash, hours })
              }}
              className="space-y-4"
            >
              <DialogHeader>
                <DialogTitle>{shortDate(tipSheetDate(step.sheet, new Date()))}: {formatCurrency(step.line.chargeTips)} in card tips</DialogTitle>
                <DialogDescription>
                  {step.sheet.sales != null && visibility.showSales ? `${formatCurrency(step.sheet.sales)} in sales. ` : ""}
                  Just this, then it&apos;s logged.
                </DialogDescription>
              </DialogHeader>
              {visibility.showHoursManual ? (
                <div className="space-y-1.5">
                  <Label htmlFor="tipSheetHours">Hours worked</Label>
                  <Input id="tipSheetHours" type="number" step="0.01" inputMode="decimal" placeholder="0" value={hours} onChange={(e) => setHours(e.target.value)} autoFocus />
                </div>
              ) : null}
              {visibility.showReportedCash ? (
                <div className="space-y-1.5">
                  <Label htmlFor="tipSheetCash">Cash tips you kept</Label>
                  <Input id="tipSheetCash" type="number" step="0.01" inputMode="decimal" placeholder="0.00" value={cash} onChange={(e) => setCash(e.target.value)} autoFocus={!visibility.showHoursManual} />
                </div>
              ) : null}
              {visibility.showUnreportedCash ? (
                <div className="space-y-1.5">
                  <Label htmlFor="tipSheetPersonalCash">Personal cash</Label>
                  <Input id="tipSheetPersonalCash" type="number" step="0.01" inputMode="decimal" placeholder="0.00" value={personalCash} onChange={(e) => setPersonalCash(e.target.value)} />
                </div>
              ) : null}
              <DialogFooter className="gap-2">
                <Button type="button" variant="ghost" className="rounded-full" onClick={close} disabled={saving}>Cancel</Button>
                <Button type="submit" className="rounded-full" disabled={!askValid || saving}>{saving ? "Saving…" : "Log shift"}</Button>
              </DialogFooter>
            </form>
          ) : null}

          {step.kind === "message" ? (
            <>
              <DialogHeader>
                <DialogTitle>{step.title}</DialogTitle>
                <DialogDescription>{step.text}</DialogDescription>
              </DialogHeader>
              <DialogFooter className="gap-2">
                <Button type="button" variant="ghost" className="rounded-full" onClick={close}>Close</Button>
                {step.retry ? <Button type="button" className="rounded-full" onClick={chooseScreenshot}>Choose a screenshot</Button> : null}
              </DialogFooter>
            </>
          ) : null}
        </DialogContent>
      </Dialog>
    </>
  )
}
