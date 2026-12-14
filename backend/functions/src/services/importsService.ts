import { z } from "zod"

import { db } from "../admin"
import { findBankVenmoPayments, reconcileVenmoCashoutsWithImport } from "./plaidService"
import { readPayerMemories, recordPayerDecision } from "./payerMemoryService"
import { isAppPayerSource, normalizeAppPayerKey } from "@shared/plaidClassification"
import { payerMemoryEffect } from "@shared/payerMemory"
import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
} from "../lib/httpErrors"
import {
  CreateImportBatchSchema,
  ImportBatchSchema,
  ImportItemPatchSchema,
  ImportItemSchema,
  type ImportBatch,
  type ImportItem,
  type ImportItemInput,
} from "@shared/schemas/import"

const ImportBatchArraySchema = z.array(ImportBatchSchema)
const ImportItemArraySchema = z.array(ImportItemSchema)

function stripUndefinedDeep<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((entry) => stripUndefinedDeep(entry)) as T
  }

  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, entryValue]) => entryValue !== undefined)
      .map(([key, entryValue]) => [key, stripUndefinedDeep(entryValue)])

    return Object.fromEntries(entries) as T
  }

  return value
}

async function assertWorkspaceMembership(
  workspaceId: string,
  uid: string
): Promise<void> {
  const memberSnap = await db.doc(`users/${uid}/memberships/${workspaceId}`).get()
  if (!memberSnap.exists) {
    throw new ForbiddenError("Forbidden")
  }
}

function summarizeBatch(
  items: ImportItem[]
): Pick<
  ImportBatch,
  "itemCount" | "pendingCount" | "acceptedCount" | "rejectedCount" | "committedCount"
> {
  return items.reduce(
    (acc, item) => {
      acc.itemCount += 1
      if (item.status === "pending" || item.status === "needs_review") {
        acc.pendingCount += 1
      }
      if (item.status === "accepted") {
        acc.acceptedCount += 1
      }
      if (item.status === "rejected") {
        acc.rejectedCount += 1
      }
      if (item.status === "committed") {
        acc.committedCount += 1
      }
      return acc
    },
    {
      itemCount: 0,
      pendingCount: 0,
      acceptedCount: 0,
      rejectedCount: 0,
      committedCount: 0,
    }
  )
}

function resolveBatchStatus(summary: ReturnType<typeof summarizeBatch>): ImportBatch["status"] {
  if (summary.itemCount === 0) {
    return "pending"
  }
  if (summary.pendingCount > 0) {
    return "in_review"
  }
  return "completed"
}

function normalizeImportItem(
  workspaceId: string,
  batchId: string,
  itemId: string,
  raw: ImportItemInput,
  nowIso: string
): ImportItem {
  const parsed = ImportItemSchema.parse({
    id: itemId,
    workspaceId,
    batchId,
    kind: raw.kind ?? "unknown",
    source: raw.source,
    status: raw.status ?? "pending",
    importedAt: raw.importedAt ?? nowIso,
    occurredAt: raw.occurredAt ?? null,
    amount: raw.amount ?? null,
    fee: raw.fee ?? null,
    currency: raw.currency ?? null,
    description: raw.description ?? null,
    counterparty: raw.counterparty ?? null,
    rawRow: raw.rawRow ?? {},
    parseWarnings: raw.parseWarnings ?? [],
    confidence: raw.confidence ?? null,
    suggestedDirection: raw.suggestedDirection ?? null,
    suggestedIncomeCategory: raw.suggestedIncomeCategory ?? null,
    suggestedExpenseAccount: raw.suggestedExpenseAccount ?? null,
    userDecision: {
      isBusiness: raw.userDecision?.isBusiness ?? null,
      finalKind: raw.userDecision?.finalKind ?? null,
    },
    completion: {
      missingFields: raw.completion?.missingFields ?? [],
      readyToCommit: raw.completion?.readyToCommit ?? false,
    },
    notes: raw.notes ?? "",
    duplicateSignals: raw.duplicateSignals,
    // Who paid, for payer memory — app statement income only.
    payerKey: raw.kind !== "expense" ? normalizeAppPayerKey(raw.source, raw.counterparty) : null,
    createdAt: nowIso,
    updatedAt: nowIso,
    version: 1,
  })

  return parsed
}

// Applies what the user told us about each payer (shared/payerMemory.ts):
// "always personal" payments arrive already sorted as personal, "always
// business" ones arrive with the remembered category, and anyone else gets a
// hint of last time's choice. Never marks anything business by itself.
// Best-effort: if memory can't be read the import goes ahead as before.
async function applyPayerMemoryToItems(
  workspaceId: string,
  items: ImportItem[]
): Promise<ImportItem[]> {
  const keys = items
    .filter((item) => item.status === "pending" && item.payerKey)
    .map((item) => item.payerKey as string)
  if (keys.length === 0) return items
  let memories: Awaited<ReturnType<typeof readPayerMemories>>
  try {
    memories = await readPayerMemories(workspaceId, keys)
  } catch (error) {
    console.error("importsService.applyPayerMemoryToItems: read failed", error)
    return items
  }
  return items.map((item) => {
    if (item.status !== "pending" || !item.payerKey) return item
    const effect = payerMemoryEffect(memories.get(item.payerKey) ?? null)
    if (effect.action === "sort_personal") {
      return {
        ...item,
        status: "rejected",
        userDecision: { isBusiness: false, finalKind: "income" },
        completion: { missingFields: [], readyToCommit: false },
        notes: "Sorted as personal (you asked us to)",
        payerMemory: { applied: "always_personal", lastOutcome: "personal", incomeCategory: null },
      }
    }
    if (effect.action === "prefill_business") {
      return {
        ...item,
        suggestedIncomeCategory: effect.incomeCategory ?? item.suggestedIncomeCategory ?? null,
        payerMemory: { applied: "always_business", lastOutcome: "business", incomeCategory: effect.incomeCategory },
      }
    }
    if (effect.action === "hint") {
      return {
        ...item,
        payerMemory: { applied: null, lastOutcome: effect.lastOutcome, incomeCategory: effect.incomeCategory },
      }
    }
    return item
  })
}

async function recomputeAndPersistBatch(
  workspaceId: string,
  batchId: string
): Promise<ImportBatch> {
  const batchRef = db.doc(`workspaces/${workspaceId}/importBatches/${batchId}`)
  const itemsSnap = await batchRef.collection("items").get()
  const items = ImportItemArraySchema.parse(itemsSnap.docs.map((doc) => doc.data()))
  const summary = summarizeBatch(items)
  const existingSnap = await batchRef.get()
  if (!existingSnap.exists) {
    throw new NotFoundError("Import batch not found")
  }
  const existing = ImportBatchSchema.parse({
    id: existingSnap.id,
    ...existingSnap.data(),
  })
  const nextBatch = ImportBatchSchema.parse({
    ...existing,
    ...summary,
    status: resolveBatchStatus(summary),
    updatedAt: new Date().toISOString(),
  })
  await batchRef.set(nextBatch)
  return nextBatch
}

export async function createImportBatch(
  workspaceId: string,
  uid: string,
  input: unknown
): Promise<{ batch: ImportBatch; items: ImportItem[] }> {
  await assertWorkspaceMembership(workspaceId, uid)

  const parsed = CreateImportBatchSchema.safeParse(input)
  if (!parsed.success) {
    throw new BadRequestError("Invalid import batch payload", parsed.error.format())
  }

  const nowIso = new Date().toISOString()
  const batchRef = db.collection(`workspaces/${workspaceId}/importBatches`).doc()
  const isVenmo = parsed.data.batch.source === "venmo_csv"

  // The same Venmo payment comes in again when a file is uploaded twice or
  // two downloads cover the same days: leave out the ones already handled.
  let inputItems = parsed.data.items
  let skippedAlreadyImported = 0
  if (isVenmo) {
    const handled = await findHandledVenmoIds(workspaceId, inputItems.map(venmoIdOf))
    if (handled.size > 0) {
      inputItems = inputItems.filter((item) => {
        const id = venmoIdOf(item)
        return !id || !handled.has(id)
      })
      skippedAlreadyImported = parsed.data.items.length - inputItems.length
      if (inputItems.length === 0) {
        throw new ConflictError(
          "Everything in this file was already imported, so there's nothing new to review."
        )
      }
    }
  }

  let items = await applyPayerMemoryToItems(
    workspaceId,
    inputItems.map((item) =>
      normalizeImportItem(workspaceId, batchRef.id, batchRef.collection("items").doc().id, item, nowIso)
    )
  )
  if (isVenmo) items = await markBankFundedVenmoPayments(workspaceId, items)
  const summary = summarizeBatch(items)

  const batch = ImportBatchSchema.parse({
    id: batchRef.id,
    workspaceId,
    source: parsed.data.batch.source,
    label: parsed.data.batch.label,
    fileName: parsed.data.batch.fileName,
    notes: parsed.data.batch.notes,
    status: parsed.data.batch.status ?? resolveBatchStatus(summary),
    ...summary,
    ...(skippedAlreadyImported > 0 ? { skippedAlreadyImported } : {}),
    createdAt: nowIso,
    updatedAt: nowIso,
  })

  const writer = db.batch()
  writer.set(batchRef, stripUndefinedDeep(batch))
  for (const item of items) {
    writer.set(batchRef.collection("items").doc(item.id), stripUndefinedDeep(item))
  }
  await writer.commit()

  if (batch.source === "venmo_csv") {
    return { batch: await reconcileBankVenmoCashouts(workspaceId, batchRef, batch, items), items }
  }
  return { batch, items }
}

// Venmo's own ID for a statement row (csvImportParsers keeps it as
// rawRow.externalId).
function venmoIdOf(item: { rawRow?: Record<string, unknown> }): string | null {
  const id = item.rawRow?.externalId
  return typeof id === "string" && id.trim() ? id.trim() : null
}

// Which of these Venmo IDs were already imported and still count: waiting for
// review, sorted personal, or saved. A saved one whose entry or expense was
// later deleted doesn't count, so the payment can be brought back.
async function findHandledVenmoIds(workspaceId: string, ids: Array<string | null>): Promise<Set<string>> {
  const wanted = new Set(ids.filter((id): id is string => Boolean(id)))
  const handled = new Set<string>()
  if (wanted.size === 0) return handled

  const batchesSnap = await db
    .collection(`workspaces/${workspaceId}/importBatches`)
    .where("source", "==", "venmo_csv")
    .get()
  const itemSnaps = await Promise.all(batchesSnap.docs.map((doc) => doc.ref.collection("items").get()))

  const savedChecks: Array<{ id: string; ref: FirebaseFirestore.DocumentReference }> = []
  for (const snap of itemSnaps) {
    for (const doc of snap.docs) {
      const data = doc.data() as Partial<ImportItem>
      const id = venmoIdOf(data)
      if (!id || !wanted.has(id) || handled.has(id)) continue
      if (data.status === "committed") {
        if (data.committedEntryId) {
          savedChecks.push({ id, ref: db.doc(`workspaces/${workspaceId}/entries/${data.committedEntryId}`) })
        } else if (data.committedExpenseId) {
          savedChecks.push({ id, ref: db.doc(`workspaces/${workspaceId}/expenses/${data.committedExpenseId}`) })
        }
        continue
      }
      handled.add(id)
    }
  }

  if (savedChecks.length > 0) {
    const docs = await db.getAll(...savedChecks.map((check) => check.ref))
    docs.forEach((doc, index) => {
      if (doc.exists) handled.add(savedChecks[index].id)
    })
  }
  return handled
}

// A Venmo payment paid straight from a bank or card ("Funding Source" isn't
// the Venmo balance) can also arrive from that linked bank. Note the bank's
// copy on the row so the user saves it once. Best-effort: on failure the
// import goes ahead without the notes.
async function markBankFundedVenmoPayments(workspaceId: string, items: ImportItem[]): Promise<ImportItem[]> {
  const candidates = items.filter((item) => {
    if (item.kind !== "expense" || item.status !== "pending" || !item.occurredAt || !item.amount) return false
    const funding = String(item.rawRow?.["Funding Source"] ?? "").trim()
    return funding !== "" && !/venmo balance/i.test(funding)
  })
  if (candidates.length === 0) return items
  try {
    const matches = await findBankVenmoPayments(
      workspaceId,
      candidates.map((item) => ({
        key: item.id,
        date: (item.occurredAt as string).slice(0, 10),
        amount: Math.abs(item.amount as number),
      }))
    )
    if (matches.size === 0) return items
    return items.map((item) => (matches.has(item.id) ? { ...item, bankMatch: matches.get(item.id) } : item))
  } catch (error) {
    console.error("importsService.markBankFundedVenmoPayments: bank lookup failed", error)
    return items
  }
}

// A Venmo statement and a linked bank both see Venmo money — the statement
// as individual payments, the bank as cash-outs — so the first statement
// import switches Venmo income over to the statement side (see
// reconcileVenmoCashoutsWithImport). Best-effort: the import itself is
// already saved, and a failure here only loses the overlap warning.
async function reconcileBankVenmoCashouts(
  workspaceId: string,
  batchRef: FirebaseFirestore.DocumentReference,
  batch: ImportBatch,
  items: ImportItem[]
): Promise<ImportBatch> {
  const dates = items
    .map((item) => item.occurredAt?.slice(0, 10))
    .filter((date): date is string => typeof date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(date))
    .sort()
  const period = dates.length > 0 ? { start: dates[0], end: dates[dates.length - 1] } : null
  try {
    const overlap = await reconcileVenmoCashoutsWithImport(workspaceId, period)
    if (overlap.count === 0) return batch
    await batchRef.set({ bankCashoutOverlap: overlap }, { merge: true })
    return { ...batch, bankCashoutOverlap: overlap }
  } catch (error) {
    console.error("importsService.createImportBatch: Venmo cash-out reconciliation failed", error)
    return batch
  }
}

export async function getImportBatches(
  workspaceId: string,
  uid: string
): Promise<ImportBatch[]> {
  await assertWorkspaceMembership(workspaceId, uid)

  const snap = await db
    .collection(`workspaces/${workspaceId}/importBatches`)
    .orderBy("updatedAt", "desc")
    .limit(100)
    .get()

  return ImportBatchArraySchema.parse(
    snap.docs.map((doc) => ({
      id: doc.id,
      ...doc.data(),
    }))
  )
}

export async function getImportItems(
  workspaceId: string,
  uid: string,
  batchId: string
): Promise<ImportItem[]> {
  await assertWorkspaceMembership(workspaceId, uid)

  const batchRef = db.doc(`workspaces/${workspaceId}/importBatches/${batchId}`)
  const batchSnap = await batchRef.get()
  if (!batchSnap.exists) {
    throw new NotFoundError("Import batch not found")
  }

  const itemsSnap = await batchRef.collection("items").orderBy("createdAt", "asc").get()
  return ImportItemArraySchema.parse(itemsSnap.docs.map((doc) => doc.data()))
}

export async function updateImportItem(
  workspaceId: string,
  uid: string,
  batchId: string,
  itemId: string,
  patch: unknown
): Promise<{
  batch: ImportBatch
  item: ImportItem
  // Set once per payer: offer "Always treat <displayName> as personal?".
  payerSuggestion: { payerKey: string; displayName: string } | null
}> {
  await assertWorkspaceMembership(workspaceId, uid)

  const parsedPatch = ImportItemPatchSchema.safeParse(patch)
  if (!parsedPatch.success) {
    throw new BadRequestError("Invalid import item patch", parsedPatch.error.format())
  }
  const { rememberPayer, ...itemPatch } = parsedPatch.data

  const itemRef = db.doc(
    `workspaces/${workspaceId}/importBatches/${batchId}/items/${itemId}`
  )
  const itemSnap = await itemRef.get()
  if (!itemSnap.exists) {
    throw new NotFoundError("Import item not found")
  }

  const existing = ImportItemSchema.parse(itemSnap.data())
  const nowIso = new Date().toISOString()
  const next = ImportItemSchema.parse({
    ...existing,
    ...itemPatch,
    userDecision: {
      ...existing.userDecision,
      ...(itemPatch.userDecision ?? {}),
    },
    completion: {
      ...existing.completion,
      ...(itemPatch.completion ?? {}),
    },
    updatedAt: nowIso,
    version: (existing.version ?? 1) + 1,
  })

  await itemRef.set(stripUndefinedDeep(next))
  const batch = await recomputeAndPersistBatch(workspaceId, batchId)

  const payerSuggestion = rememberPayer
    ? await rememberPayerDecision(workspaceId, existing, next)
    : null

  return { batch, item: next, payerSuggestion }
}

// A one-by-one business/personal decision on an app statement payment
// updates that payer's memory. Best-effort: the item itself is already saved.
async function rememberPayerDecision(
  workspaceId: string,
  before: ImportItem,
  after: ImportItem
): Promise<{ payerKey: string; displayName: string } | null> {
  const isBusiness = after.userDecision.isBusiness
  if (after.kind === "expense" || isBusiness === null) return null
  if (before.userDecision.isBusiness === isBusiness) return null
  if (!isAppPayerSource(after.source)) return null
  const payerKey = after.payerKey ?? normalizeAppPayerKey(after.source, after.counterparty)
  if (!payerKey || !after.counterparty) return null
  try {
    const displayName = after.counterparty.trim()
    const { suggestAlwaysPersonal } = await recordPayerDecision({
      workspaceId,
      payerKey,
      displayName,
      source: after.source,
      outcome: isBusiness ? "business" : "personal",
      incomeCategory: isBusiness ? after.suggestedIncomeCategory ?? null : null,
      nowIso: new Date().toISOString(),
    })
    return suggestAlwaysPersonal ? { payerKey, displayName } : null
  } catch (error) {
    console.error("importsService.rememberPayerDecision failed", error)
    return null
  }
}
