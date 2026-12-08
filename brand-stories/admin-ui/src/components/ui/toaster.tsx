// Small toast area in place of Sonner, which injects a <style> tag the site's CSP blocks.
import { CircleCheckIcon, OctagonXIcon, XIcon } from "lucide-react"
import { useSyncExternalStore } from "react"

import { cn } from "@/lib/utils"

type Toast = { id: number; kind: "success" | "error"; title: string; description: string }
let toasts: Toast[] = []
let nextId = 1
const listeners = new Set<() => void>()
const emit = () => listeners.forEach((l) => l())

export function dismiss(id: number) {
  toasts = toasts.filter((t) => t.id !== id)
  emit()
}
export function toast(kind: Toast["kind"], title: string, description: string) {
  const id = nextId++
  toasts = [...toasts.slice(-1), { id, kind, title, description }]
  emit()
  // Errors stay until dismissed; they usually need reading.
  if (kind === "success") setTimeout(() => dismiss(id), 3500)
}

export function Toaster() {
  const list = useSyncExternalStore(
    (l) => (listeners.add(l), () => listeners.delete(l)),
    () => toasts,
  )
  return (
    <section
      aria-label="Notifications"
      aria-live="polite"
      className="pointer-events-none fixed right-4 bottom-4 z-[100] flex w-[min(380px,calc(100vw-2rem))] flex-col gap-2"
    >
      {list.map((t) => (
        <div
          key={t.id}
          role={t.kind === "error" ? "alert" : "status"}
          className={cn(
            "pointer-events-auto flex items-start gap-3 rounded-md border bg-popover p-4 text-sm text-popover-foreground shadow-lg animate-in fade-in slide-in-from-bottom-2",
            t.kind === "error" && "border-destructive/40",
          )}
        >
          {t.kind === "success" ? (
            <CircleCheckIcon className="mt-0.5 size-4 shrink-0 text-ring" aria-hidden />
          ) : (
            <OctagonXIcon className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden />
          )}
          <div className="min-w-0 flex-1">
            <p className="font-medium">{t.title}</p>
            <p className="text-muted-foreground">{t.description}</p>
          </div>
          <button type="button" onClick={() => dismiss(t.id)} className="text-muted-foreground hover:text-foreground" aria-label="Dismiss">
            <XIcon className="size-4" />
          </button>
        </div>
      ))}
    </section>
  )
}
