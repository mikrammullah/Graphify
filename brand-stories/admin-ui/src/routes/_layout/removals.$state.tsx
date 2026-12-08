import { useQuery } from "@tanstack/react-query"
import { createFileRoute, notFound } from "@tanstack/react-router"

import { ListState, PageHeader } from "@/components/Desk/Page"
import { RemovalCard } from "@/components/Desk/RemovalCard"
import { removalsQuery } from "@/lib/api"

export const Route = createFileRoute("/_layout/removals/$state")({
  params: {
    parse: ({ state }) => {
      if (state !== "open" && state !== "done") throw notFound()
      return { state: state as "open" | "done" }
    },
    stringify: ({ state }) => ({ state }),
  },
  loader: ({ context, params }) => context.queryClient.prefetchQuery(removalsQuery(params.state)),
  component: Removals,
})

function Removals() {
  const { state } = Route.useParams()
  const query = useQuery(removalsQuery(state))
  return (
    <>
      {state === "open" ? (
        <PageHeader
          title="Open removal requests"
          description="Each one is a legal obligation. Alerts repeat until it is marked done, and it can't be closed without a note."
        />
      ) : (
        <PageHeader title="Completed removals" description="Kept as a record of what was removed, when, and by whom." />
      )}
      <ListState query={query} empty={state === "open" ? "No open requests. Nothing urgent." : "No completed removals yet."}>
        {(items) => items.map((r) => <RemovalCard key={r.id} removal={r} />)}
      </ListState>
    </>
  )
}
