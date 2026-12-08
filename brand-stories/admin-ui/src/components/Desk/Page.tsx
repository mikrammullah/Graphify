import { type UseQueryResult, useQuery } from "@tanstack/react-query"

import { Skeleton } from "@/components/ui/skeleton"
import { summaryQuery } from "@/lib/api"

// Owns the tab title (one <title> per screen), prefixed while removal requests are open.
export function PageHeader({ title, description }: { title: string; description?: string }) {
  const open = useQuery(summaryQuery).data?.removals.open ?? 0
  return (
    <div className="flex flex-col gap-1">
      <title>{`${open ? `(${open}) URGENT · ` : ""}${title} · Moderation desk`}</title>
      <h1 className="font-serif text-4xl">{title}</h1>
      {description && <p className="text-muted-foreground">{description}</p>}
    </div>
  )
}

// Loading, error and empty states for a list, so each page only renders items.
export function ListState<T>({ query, empty, children }: { query: UseQueryResult<T[]>; empty: string; children: (items: T[]) => React.ReactNode }) {
  if (query.isPending)
    return (
      <div className="flex flex-col gap-4" aria-busy="true" aria-label="Loading">
        <Skeleton className="h-40 w-full" />
        <Skeleton className="h-40 w-full" />
      </div>
    )
  if (query.isError)
    return (
      <p role="alert" className="text-destructive">
        {query.error.message}
      </p>
    )
  if (!query.data.length) return <p className="rounded-md border border-dashed p-10 text-center text-muted-foreground">{empty}</p>
  return <div className="flex flex-col gap-4">{children(query.data)}</div>
}
