"use client"

import { useEffect } from "react"
import { App } from "@capacitor/app"
import { Capacitor } from "@capacitor/core"

import { parseTipSheetLink } from "@shared/tipSheet"
import { useDeepLinkStore } from "@/lib/push/deepLinkStore"
import { useTipSheetStore } from "@/lib/stores/useTipSheetStore"
import { useWorkspaceStore } from "@/lib/stores/useWorkspaceStore"
import { wakeVoiceEntry } from "@/lib/api/voiceEntryApi"
import { toast } from "@/hooks/use-toast"

// The Safari Shortcut "Log shift to 521" (docs/tip-sheet-shortcut.md) reads
// the tip-out sheet off the page and opens stackin://tip-sheet?d=…. This
// takes that sheet to Home in the person's W-2 workspace, where the Add
// entry form turns it into a shift (components/tip-sheet-import.tsx).
export default function TipSheetLinkHandler() {
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return
    let cancelled = false
    let handle: { remove: () => Promise<void> } | null = null
    let waiting: (() => void) | null = null
    let lastUrl = ""
    let lastAt = 0

    const open = (url: string) => {
      if (cancelled || !url.startsWith("stackin://tip-sheet")) return
      // A cold start can report the same link twice.
      if (url === lastUrl && Date.now() - lastAt < 5000) return
      lastUrl = url
      lastAt = Date.now()
      const sheet = parseTipSheetLink(url)
      if (!sheet) {
        toast({ title: "Couldn't read that tip sheet", description: "Try the Shortcut again once the page has loaded, or use a screenshot." })
        return
      }
      wakeVoiceEntry()
      const handOver = () => {
        const state = useWorkspaceStore.getState().state
        if (state.status !== "ready") return false
        const active = state.activeWorkspace
        const w2 = active?.type === "w2" ? active : state.workspaces.find((w) => w.type === "w2")
        if (!w2) {
          toast({ title: "Tip sheets go in a W-2 job", description: "Add your restaurant job as a W-2 workspace first." })
          return true
        }
        useTipSheetStore.getState().give(sheet, w2.id, "shortcut")
        useDeepLinkStore.getState().request({ workspaceId: w2.id, route: "/app/home", review: null })
        return true
      }
      if (handOver()) return
      waiting?.()
      waiting = useWorkspaceStore.subscribe(() => {
        if (!handOver()) return
        waiting?.()
        waiting = null
      })
    }

    void (async () => {
      try {
        handle = await App.addListener("appUrlOpen", (event) => open(event.url))
        const launch = await App.getLaunchUrl()
        if (launch?.url) open(launch.url)
      } catch {
        // No app URL support on this build.
      }
    })()

    return () => {
      cancelled = true
      waiting?.()
      void handle?.remove()
    }
  }, [])
  return null
}
