import { useQuery } from "@tanstack/react-query"
import { createFileRoute, notFound } from "@tanstack/react-router"

import { ListState, PageHeader } from "@/components/Desk/Page"
import { StoryCard } from "@/components/Desk/StoryCard"
import { type StoryStatus, storiesQuery } from "@/lib/api"
import { STATUS_LABEL } from "@/lib/format"

const INTRO: Record<StoryStatus, string> = {
  pending: "New stories waiting for review. Nothing is public until you approve it.",
  approved: "Live on the story wall. Unpublish to take one down without deleting it.",
  rejected: "Declined or unpublished. Declined stories are deleted automatically after the retention period.",
}

export const Route = createFileRoute("/_layout/stories/$status")({
  params: {
    parse: ({ status }) => {
      if (status !== "pending" && status !== "approved" && status !== "rejected") throw notFound()
      return { status: status as StoryStatus }
    },
    stringify: ({ status }) => ({ status }),
  },
  loader: ({ context, params }) => context.queryClient.prefetchQuery(storiesQuery(params.status)),
  component: Stories,
})

function Stories() {
  const { status } = Route.useParams()
  const query = useQuery(storiesQuery(status))
  return (
    <>
      <PageHeader title={STATUS_LABEL[status]} description={INTRO[status]} />
      <ListState query={query} empty="Nothing here.">
        {(stories) => stories.map((s) => <StoryCard key={s.id} story={s} />)}
      </ListState>
    </>
  )
}
