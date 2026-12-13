"use client"

import { useEffect } from "react"
import { usePathname, useRouter } from "next/navigation"
import { registerPushNotifications } from "@/lib/push/registerPush"

import AppLoader from "@/components/app-loader"
import { NativePermissionGuideDialog } from "@/components/mobile/NativePermissionGuideDialog"
import { LocationRemindersOffDialog } from "@/components/mobile/LocationRemindersOffDialog"
import { Toaster } from "@/components/ui/toaster"
import { useGeofenceReminderEvents } from "@/hooks/useGeofenceReminderEvents"
import { useNotificationDiagnostics } from "@/hooks/useNotificationDiagnostics"
import { useOfflineReplay } from "@/hooks/useOfflineReplay"
import { useWorkspaceSettingsSync } from "@/hooks/useWorkspaceSettingsSync"
import * as settingsService from "@/lib/domain/settingsService"
import { useNotificationWorkspaceOpen } from "@/hooks/useNotificationWorkspaceOpen"
import { useAuxiliaryWorkspaceRefresh } from "@/hooks/useAuxiliaryWorkspaceRefresh"
import { useAppOpenRefresh } from "@/hooks/useAppOpenRefresh"
import { debugError, debugLog } from "@/lib/debugLoop"
import { reportCrash } from "@/lib/crashReports"
import { reportFailure } from "@/lib/observability/failureReports"
import { useAppBootstrap } from "@/hooks/useAppBootstrap"
import { AppBootstrapProvider } from "@/contexts/app-bootstrap-context"
import DeepLinkHandler from "@/components/deep-link-handler"
import VoiceLaunchHandler from "@/components/voice-launch-handler"
import TipSheetLinkHandler from "@/components/tip-sheet-link-handler"
import KeepServersWarm from "@/components/keep-servers-warm"
import AskFocusLayer from "@/components/ask-focus-layer"

export default function AppLayout({
  children,
}: {
  children: React.ReactNode
}) {
  const router = useRouter()
  const {
    status,
    user,
    workspaceState,
    canRenderCachedWorkspace,
    contextReady,
    authorityStatus,
    authority,
    refreshAuthority,
    lastBootstrapAtRef,
  } = useAppBootstrap()

  const activeWorkspaceId =
    workspaceState.status === "ready" ? workspaceState.activeWorkspaceId : null
  const allWorkspaceIds =
    workspaceState.status === "ready"
      ? workspaceState.workspaces.map((w) => w.id)
      : []

  useAppOpenRefresh({ lastBootstrapAtRef })
  useAuxiliaryWorkspaceRefresh({ enabled: contextReady })
  useGeofenceReminderEvents()
  useNotificationDiagnostics()
  useNotificationWorkspaceOpen(status)
  useOfflineReplay()
  useWorkspaceSettingsSync(activeWorkspaceId, allWorkspaceIds, settingsService)

  // Push notifications start once a workspace is open (so after paying).
  // The "Allow notifications?" question waits for Home; anyone who already
  // answered it is registered on whatever screen the app opens to.
  const pathname = usePathname()
  const onHome = pathname?.replace(/\/$/, "") === "/app/home"
  useEffect(() => {
    if (!contextReady) return
    void registerPushNotifications({ allowPrompt: onHome })
  }, [contextReady, onHome])

  useEffect(() => {
    debugLog("app-layout", "render_state", {
      status,
      uid: user?.uid ?? null,
      workspaceStatus: workspaceState.status,
      activeWorkspaceId:
        workspaceState.status === "ready"
          ? workspaceState.activeWorkspaceId
          : null,
      activeWorkspaceType:
        workspaceState.status === "ready"
          ? workspaceState.activeWorkspace.type
          : null,
    })
  }, [status, user?.uid, workspaceState.status, workspaceState.status === "ready" ? workspaceState.activeWorkspaceId : null])

  useEffect(() => {
    const handleError = (event: ErrorEvent) => {
      reportCrash("window_error", event.error ?? event.message)
      reportFailure({
        kind: "app_error",
        step: "window_error",
        where: window.location.pathname,
        error: event.error ?? event.message,
        workspaceId: workspaceState.status === "ready" ? workspaceState.activeWorkspaceId : null,
      })
      debugError("app-layout", "window_error", {
        message: event.message,
        filename: event.filename,
        lineno: event.lineno,
        colno: event.colno,
        errorMessage: event.error?.message ?? null,
        errorStack: event.error?.stack ?? null,
        status,
        uid: user?.uid ?? null,
        workspaceStatus: workspaceState.status,
        activeWorkspaceId:
          workspaceState.status === "ready"
            ? workspaceState.activeWorkspaceId
            : null,
      })
    }

    const handleUnhandledRejection = (event: PromiseRejectionEvent) => {
      const reason = event.reason
      reportCrash("unhandled_rejection", reason)
      reportFailure({
        kind: "app_error",
        step: "unhandled_rejection",
        where: window.location.pathname,
        error: reason,
        workspaceId: workspaceState.status === "ready" ? workspaceState.activeWorkspaceId : null,
      })
      debugError("app-layout", "unhandled_rejection", {
        message:
          reason instanceof Error
            ? reason.message
            : typeof reason === "string"
            ? reason
            : null,
        stack: reason instanceof Error ? reason.stack : null,
        reason,
        status,
        uid: user?.uid ?? null,
        workspaceStatus: workspaceState.status,
        activeWorkspaceId:
          workspaceState.status === "ready"
            ? workspaceState.activeWorkspaceId
            : null,
      })
    }

    window.addEventListener("error", handleError)
    window.addEventListener("unhandledrejection", handleUnhandledRejection)
    return () => {
      window.removeEventListener("error", handleError)
      window.removeEventListener("unhandledrejection", handleUnhandledRejection)
    }
  }, [status, user?.uid, workspaceState])

  useEffect(() => {
    if (
      status === "auth-loading" ||
      status === "workspace-loading"
    ) {
      return
    }

    if (status === "no-user") {
      router.replace("/login")
      return
    }

    if (status === "no-workspace") {
      router.replace("/welcome")
    }
  }, [status, router])
	
  // ------------------------------------------------------------
  // Blocking states — only block if we have nothing cached to show
  // ------------------------------------------------------------
  const shouldBlock =
    status === "auth-loading" ||
    ((status === "workspace-loading" || status === "no-user" || status === "no-workspace") &&
      !canRenderCachedWorkspace)

  return (
    <AppBootstrapProvider
      value={{
        status,
        canRenderCachedWorkspace,
        contextReady,
        authorityStatus,
        authority,
        refreshAuthority,
      }}
    >
      <NativePermissionGuideDialog />
      <LocationRemindersOffDialog />
      <Toaster />
      <DeepLinkHandler />
      <VoiceLaunchHandler />
      <TipSheetLinkHandler />
      <KeepServersWarm />
      <AskFocusLayer />
      {shouldBlock ? <AppLoader label="Loading your workspace..." /> : children}
    </AppBootstrapProvider>
  )
}
