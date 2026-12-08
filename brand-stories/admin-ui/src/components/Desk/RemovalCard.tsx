import { useState } from "react"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { LoadingButton } from "@/components/ui/loading-button"
import { useAdminAction } from "@/hooks/useAdminAction"
import type { Removal } from "@/lib/api"
import { fmt, STATUS_LABEL, timeLeft } from "@/lib/format"
import { cn } from "@/lib/utils"
import { ConfirmDialog } from "./ConfirmDialog"

const steps = (r: Removal) =>
  r.kind === "social_takedown"
    ? [
        "The author withdrew. Their story and recording are already deleted from this website.",
        "Delete every post of this story on your social media accounts.",
        "Mark done with a note of what you removed.",
      ]
    : [
        "Check the story below is theirs: compare their message with the story, or email them a question only the author could answer.",
        "Delete the story.",
        `Email ${r.contactEmail} to confirm, then mark done.`,
      ]

export function RemovalCard({ removal: r }: { removal: Removal }) {
  const done = r.status === "done"
  const [note, setNote] = useState("")
  const [error, setError] = useState("")
  // Completion errors show next to the note field, where the fix is.
  const resolve = useAdminAction({ toastErrors: false })
  const del = useAdminAction()

  const markDone = () => {
    setError("")
    if (!note.trim()) return setError("Write what you did before marking this done.")
    resolve.mutate(
      { path: `/api/admin/removals/${r.id}/resolve`, note, done: `Removal request for @${r.username} is completed.` },
      { onError: (e) => setError(e.message) },
    )
  }

  return (
    <Card data-testid="removal-card" className={cn(!done && "border-destructive/50", !done && r.overdue && "border-destructive border-2")}>
      <CardHeader className="gap-2">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <CardTitle className="font-serif text-2xl font-normal">
            {r.kind === "social_takedown" ? `Delete social media posts of @${r.username}'s story` : `Removal request for @${r.username}`}
          </CardTitle>
          {!done && <Badge variant={r.overdue ? "destructive" : "outline"}>{r.overdue ? "Overdue" : timeLeft(r.targetAt)}</Badge>}
        </div>
        <p className="text-sm text-muted-foreground">
          Received {fmt(r.createdAt)}
          {r.contactEmail && ` · from ${r.contactEmail}`}
        </p>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {done ? (
          <p className="text-sm">
            Completed {fmt(r.resolvedAt)} by {r.resolvedBy}: {r.resolutionNote}
          </p>
        ) : (
          <p className={cn("text-sm font-medium", r.overdue && "text-destructive")}>
            Target: {fmt(r.targetAt)} ({timeLeft(r.targetAt)}) · Legal deadline: {fmt(r.legalDueAt)}
          </p>
        )}
        {r.message && <p className="rounded-sm border bg-muted/60 p-3 text-sm">Their message: “{r.message}”</p>}
        {!done && (
          <ol className="list-decimal space-y-1 pl-5 text-sm">
            {steps(r).map((t) => (
              <li key={t}>{t}</li>
            ))}
          </ol>
        )}

        {!done && r.kind === "lost_link" && (
          <div className="rounded-sm border p-3">
            <p className="mb-2 text-sm font-medium">Stories currently under @{r.username}</p>
            {!r.matches?.length ? (
              <p className="text-sm text-muted-foreground">None. It may already be deleted or withdrawn. Tell the requester, then mark done.</p>
            ) : (
              <ul className="divide-y">
                {r.matches.map((s) => (
                  <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                    <span>
                      {s.title || "(untitled)"} · {STATUS_LABEL[s.status].toLowerCase()} · submitted {fmt(s.createdAt)}
                    </span>
                    <ConfirmDialog
                      trigger={
                        <Button size="sm" variant="ghost" className="text-destructive hover:bg-destructive/10 hover:text-destructive">
                          Delete this story
                        </Button>
                      }
                      title={`Delete “${s.title || "untitled"}” by @${s.username}?`}
                      description="The story and its recording are permanently deleted. This cannot be undone."
                      confirmLabel="Delete permanently"
                      onConfirm={() =>
                        del.mutateAsync({
                          path: `/api/admin/stories/${s.id}/delete`,
                          note: `removal request ${r.id.slice(0, 8)}`,
                          done: `“${s.title || "untitled"}” is deleted.`,
                        })
                      }
                    />
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        {!done && (
          <div className="flex flex-col gap-2 border-t pt-4">
            <div className="flex flex-wrap items-center gap-2">
              <Input
                className="h-9 min-w-56 flex-1"
                placeholder='What you did (required), e.g. "Deleted story, emailed confirmation"'
                maxLength={300}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                aria-label={`Completion note for @${r.username}`}
                aria-invalid={Boolean(error)}
              />
              <LoadingButton loading={resolve.isPending} onClick={markDone}>
                Mark done
              </LoadingButton>
            </div>
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  )
}
