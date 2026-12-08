import { useQuery } from "@tanstack/react-query"
import type { ColumnDef } from "@tanstack/react-table"
import { createFileRoute } from "@tanstack/react-router"

import { DataTable, type DataTableFeatures } from "@/components/Common/DataTable"
import { PageHeader } from "@/components/Desk/Page"
import { Skeleton } from "@/components/ui/skeleton"
import { type AuditEntry, auditQuery } from "@/lib/api"
import { fmt } from "@/lib/format"

const text = (v: unknown) => (typeof v === "string" ? v : "")
const columns: ColumnDef<DataTableFeatures, AuditEntry>[] = [
  { accessorKey: "at", header: "When", cell: (c) => <span className="whitespace-nowrap">{fmt(text(c.getValue()))}</span> },
  { accessorKey: "actor", header: "Who" },
  { accessorKey: "action", header: "Action" },
  { accessorKey: "username", header: "Story", cell: (c) => (text(c.getValue()) ? `@${text(c.getValue())}` : "") },
  { accessorKey: "note", header: "Note", cell: (c) => <span className="block max-w-xs whitespace-normal">{text(c.getValue())}</span> },
]

export const Route = createFileRoute("/_layout/activity")({
  loader: ({ context }) => context.queryClient.prefetchQuery(auditQuery),
  component: Activity,
})

function Activity() {
  const query = useQuery(auditQuery)
  return (
    <>
      <PageHeader title="Activity log" description="Every moderation action, most recent first (latest 200)." />
      {query.isPending ? (
        <Skeleton className="h-64 w-full" />
      ) : query.isError ? (
        <p role="alert" className="text-destructive">
          {query.error.message}
        </p>
      ) : (
        <div className="rounded-md border bg-card">
          <DataTable columns={columns} data={query.data} />
        </div>
      )}
    </>
  )
}
