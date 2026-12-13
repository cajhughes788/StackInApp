import { create } from "zustand"

import type { TipSheet } from "@shared/tipSheet"

// A tip-out sheet waiting to become a shift (shared/tipSheet.ts): read from
// a screenshot, or handed over by the Safari Shortcut's stackin://tip-sheet
// link (components/tip-sheet-link-handler.tsx). Kept until the Add entry
// form of that workspace takes it, so a cold start still sees it.

export type TipSheetRequest = {
  sheet: TipSheet
  workspaceId: string | null
  source: "screenshot" | "shortcut"
  nonce: number
}

type TipSheetState = {
  request: TipSheetRequest | null
  give: (sheet: TipSheet, workspaceId: string | null, source: TipSheetRequest["source"]) => void
  take: (workspaceId: string) => TipSheetRequest | null
}

let nonce = 0

export const useTipSheetStore = create<TipSheetState>((set, get) => ({
  request: null,
  give: (sheet, workspaceId, source) => {
    nonce += 1
    set({ request: { sheet, workspaceId, source, nonce } })
  },
  take: (workspaceId) => {
    const request = get().request
    if (!request || (request.workspaceId && request.workspaceId !== workspaceId)) return null
    set({ request: null })
    return request
  },
}))
