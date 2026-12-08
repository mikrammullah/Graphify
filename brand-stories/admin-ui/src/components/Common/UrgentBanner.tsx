import { Link } from "@tanstack/react-router"
import { TriangleAlertIcon } from "lucide-react"

import { buttonVariants } from "@/components/ui/button"
import type { Summary } from "@/lib/api"
import { fmt, timeLeft } from "@/lib/format"

// Shown on every screen while any removal request is open.
export function UrgentBanner({ summary }: { summary: Summary }) {
  const { open, overdue, nextTargetAt, nextLegalDueAt } = summary.removals
  if (!open) return null
  return (
    <section
      role="alert"
      data-testid="urgent"
      className="flex flex-col gap-4 rounded-md border border-destructive bg-destructive p-4 text-white sm:flex-row sm:items-center sm:justify-between"
    >
      <div className="flex gap-3">
        <TriangleAlertIcon className="mt-0.5 size-5 shrink-0" aria-hidden />
        <div>
          <p className="font-medium">
            Urgent: {open} removal request{open > 1 ? "s" : ""} waiting.{overdue ? ` ${overdue} overdue.` : ""}
          </p>
          {nextTargetAt && nextLegalDueAt && (
            <p className="text-sm text-white/90">
              Next target: {fmt(nextTargetAt)} ({timeLeft(nextTargetAt)}). Legal deadline: {fmt(nextLegalDueAt)}. Reminders repeat until
              each is completed.
            </p>
          )}
        </div>
      </div>
      <Link
        to="/removals/$state"
        params={{ state: "open" }}
        className={buttonVariants({ variant: "outline", className: "shrink-0 border-white bg-transparent text-white hover:bg-white hover:text-destructive" })}
      >
        Handle now
      </Link>
    </section>
  )
}
