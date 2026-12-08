import { useQuery } from "@tanstack/react-query"
import { createFileRoute, Link } from "@tanstack/react-router"

import { PageHeader } from "@/components/Desk/Page"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Skeleton } from "@/components/ui/skeleton"
import { summaryQuery } from "@/lib/api"
import { cn } from "@/lib/utils"

export const Route = createFileRoute("/_layout/")({
  component: Overview,
})

function Stat({ label, value, hint, urgent }: { label: string; value: number; hint: string; urgent?: boolean }) {
  return (
    <Card className={cn("h-full transition-colors group-hover:border-ring", urgent && "border-destructive")}>
      <CardHeader>
        <CardDescription>{label}</CardDescription>
        <CardTitle className={cn("font-sans text-5xl font-normal tabular-nums tracking-tight", urgent && "text-destructive")}>{value}</CardTitle>
      </CardHeader>
      <CardContent className="text-sm text-muted-foreground">{hint}</CardContent>
    </Card>
  )
}

function Overview() {
  const { data: s } = useQuery(summaryQuery)
  return (
    <>
      <PageHeader title="Overview" description="What needs you today." />
      {!s ? (
        <div className="grid gap-4 sm:grid-cols-2">
          <Skeleton className="h-36" />
          <Skeleton className="h-36" />
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Link to="/removals/$state" params={{ state: "open" }} className="group rounded-xl">
            <Stat
              label="Open removal requests"
              value={s.removals.open}
              hint={s.removals.overdue ? `${s.removals.overdue} overdue` : "Handle within the target time"}
              urgent={s.removals.open > 0}
            />
          </Link>
          <Link to="/stories/$status" params={{ status: "pending" }} className="group rounded-xl">
            <Stat label="Waiting for review" value={s.counts.pending} hint="Not public until approved" />
          </Link>
          <Link to="/stories/$status" params={{ status: "approved" }} className="group rounded-xl">
            <Stat label="Published" value={s.counts.approved} hint="On the story wall" />
          </Link>
          <Link to="/stories/$status" params={{ status: "rejected" }} className="group rounded-xl">
            <Stat label="Declined" value={s.counts.rejected} hint="Kept for the retention period" />
          </Link>
        </div>
      )}
    </>
  )
}
