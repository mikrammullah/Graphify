import { useState } from "react"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { LoadingButton } from "@/components/ui/loading-button"
import { useAdminAction } from "@/hooks/useAdminAction"
import type { Story } from "@/lib/api"
import { fmt, STATUS_LABEL } from "@/lib/format"
import { ConfirmDialog } from "./ConfirmDialog"

export function StoryCard({ story: s }: { story: Story }) {
  const [note, setNote] = useState(s.reviewNote ?? "")
  const action = useAdminAction()
  const run = (verb: "approve" | "reject" | "delete", done: string) =>
    action.mutateAsync({ path: `/api/admin/stories/${s.id}/${verb}`, note, done })
  const busy = (verb: string) => action.isPending && action.variables?.path.endsWith(`/${verb}`)

  return (
    <Card data-testid="story-card">
      <CardHeader className="gap-2">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <CardTitle className="font-serif text-2xl font-normal">{s.title || "(untitled)"}</CardTitle>
          <Badge variant={s.consent.social ? "secondary" : "outline"}>
            {s.consent.social ? "Social media: allowed" : "Social media: not allowed"}
          </Badge>
        </div>
        <p className="text-sm text-muted-foreground">
          @{s.username} · submitted {fmt(s.createdAt)}
          {s.reviewedBy && ` · ${STATUS_LABEL[s.status].toLowerCase()} by ${s.reviewedBy} ${fmt(s.publishedAt)}`}
        </p>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {s.hasAudio && (
          <audio controls preload="none" src={`/api/stories/${s.id}/audio`} className="w-full max-w-md" aria-label={`Recording by @${s.username}`} />
        )}
        {s.body && <p className="whitespace-pre-line leading-relaxed">{s.body}</p>}
        <p className="rounded-sm border bg-muted/60 p-3 text-xs text-muted-foreground">
          Consent {s.consent.version}, {fmt(s.consent.at)}: “{s.consent.text}”
          {s.consent.social && s.consent.socialText ? ` + “${s.consent.socialText}”` : ""}
        </p>
        <div className="flex flex-wrap items-center gap-2 border-t pt-4">
          {s.status !== "approved" && (
            <LoadingButton loading={busy("approve")} disabled={action.isPending} onClick={() => run("approve", `@${s.username}'s story is published.`)}>
              Approve & publish
            </LoadingButton>
          )}
          {s.status !== "rejected" && (
            <LoadingButton
              variant="outline"
              loading={busy("reject")}
              disabled={action.isPending}
              onClick={() => run("reject", s.status === "approved" ? `@${s.username}'s story is unpublished.` : `@${s.username}'s story is declined.`)}
            >
              {s.status === "approved" ? "Unpublish" : "Decline"}
            </LoadingButton>
          )}
          <Input
            className="h-9 min-w-48 flex-1"
            placeholder="Internal note (optional)"
            maxLength={300}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            aria-label={`Review note for @${s.username}`}
          />
          <ConfirmDialog
            trigger={
              <Button variant="ghost" className="text-destructive hover:bg-destructive/10 hover:text-destructive" disabled={action.isPending}>
                Delete
              </Button>
            }
            title={`Delete @${s.username}'s story?`}
            description="The story and its recording are permanently deleted. This cannot be undone."
            confirmLabel="Delete permanently"
            onConfirm={() => run("delete", `@${s.username}'s story is deleted.`)}
          />
        </div>
      </CardContent>
    </Card>
  )
}
