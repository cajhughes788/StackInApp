// While listening, voice keeps going through any pause until the person taps
// Done (they may be reading numbers off a tip sheet). After a few quiet
// seconds the Done buttons grow a ring and this line points to them.

export function VoicePauseHint({ paused, className = "" }: { paused: boolean; className?: string }) {
  return (
    <p className={`text-xs ${paused ? "font-medium text-foreground" : "text-muted-foreground"} ${className}`}>
      {paused ? "Tap Done when you've said it all." : "Take your time. Tap Done when you're done."}
    </p>
  )
}

// A Done button's classes: while paused, a steady green ring and a little
// bigger instead of the listening pulse.
export function voiceDoneClass(base: string, paused: boolean, grow = "scale-110"): string {
  if (!paused) return `${base} transition-transform`
  const steady = base.split(" ").filter((name) => name !== "animate-pulse").join(" ")
  return `${steady} ${grow} bg-[#2FA866] text-white ring-4 ring-[#2FA866]/40 transition-transform hover:bg-[#2FA866]/90`
}
