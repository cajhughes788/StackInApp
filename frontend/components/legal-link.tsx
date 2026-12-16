"use client"

import { useState, type MouseEvent, type ReactNode } from "react"
import Link from "next/link"
import { Capacitor } from "@capacitor/core"

import PrivacyPolicyContent from "@/components/privacy-policy-content"
import TermsContent from "@/components/terms-content"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"

const TITLES = { "/terms": "Terms of Use", "/privacy": "Privacy Policy" } as const

// A link to /terms or /privacy. In the native app it shows the text that
// ships with the app in a sheet over the current screen, so it opens at once,
// works offline, and a half-filled sign-up or login form keeps what was
// typed. It used to open the hosted page in a browser pop-up, which is a
// blank white box until the page loads: App Review saw that on an iPad and
// rejected 2.2.8 for not having working links (3.1.2(c)). On the web it's an
// ordinary link.
export function LegalLink({
  href,
  className,
  children,
}: {
  href: keyof typeof TITLES
  className?: string
  children: ReactNode
}) {
  const [open, setOpen] = useState(false)

  const handleClick = (event: MouseEvent<HTMLAnchorElement>) => {
    if (!Capacitor.isNativePlatform()) return
    event.preventDefault()
    // Keep the tap from also toggling a surrounding <label>'s checkbox.
    event.stopPropagation()
    setOpen(true)
  }

  return (
    <>
      <Link href={href} className={className} onClick={handleClick}>
        {children}
      </Link>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent
          aria-describedby={undefined}
          className="flex h-[80vh] flex-col gap-0 overflow-hidden rounded-2xl p-0 text-left sm:max-w-2xl"
        >
          <DialogTitle className="shrink-0 border-b px-6 py-4 pr-12 text-lg font-semibold">
            {TITLES[href]}
          </DialogTitle>
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
            {href === "/terms" ? (
              <TermsContent />
            ) : (
              <div className="px-6 py-6">
                <PrivacyPolicyContent />
              </div>
            )}
          </div>
          <div className="shrink-0 border-t px-6 py-4">
            <Button type="button" className="w-full" onClick={() => setOpen(false)}>
              Done
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  )
}
