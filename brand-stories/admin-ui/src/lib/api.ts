// Typed calls to the Node server's /api/admin endpoints. Same-origin, cookie session (HttpOnly).
import { queryOptions } from "@tanstack/react-query"

export type StoryStatus = "pending" | "approved" | "rejected"
export type Story = {
  id: string
  username: string
  title: string
  body: string
  hasAudio: boolean
  publishedAt: string | null
  status: StoryStatus
  createdAt: string
  reviewedBy: string | null
  reviewNote: string | null
  consent: { version: string; text: string; at: string; social: boolean; socialText: string | null }
}
export type RemovalKind = "lost_link" | "social_takedown"
export type Removal = {
  id: string
  kind: RemovalKind
  username: string
  contactEmail: string
  message: string
  storyId: string | null
  createdAt: string
  targetAt: string
  legalDueAt: string
  status: "open" | "done"
  resolvedAt: string | null
  resolvedBy: string | null
  resolutionNote: string | null
  overdue: boolean
  matches?: Pick<Story, "id" | "username" | "title" | "status" | "createdAt">[]
}
export type Summary = {
  counts: Record<StoryStatus, number>
  removals: { open: number; overdue: number; nextTargetAt: string | null; nextLegalDueAt: string | null }
  alertChannels: string[]
}
export type AuditEntry = { at: string; actor: string; action: string; story_id: string | null; username: string | null; note: string }

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message)
  }
}

export async function api<T>(path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method: body === undefined ? "GET" : "POST",
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    credentials: "same-origin",
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new ApiError(res.status, data.error || "Request failed. Please try again.")
  return data as T
}

export const meQuery = queryOptions({
  queryKey: ["me"],
  queryFn: () => api<{ email: string }>("/api/admin/me"),
  retry: false,
  staleTime: 5 * 60_000,
})
// Polled so the urgent banner stays current while the desk is left open.
export const summaryQuery = queryOptions({
  queryKey: ["summary"],
  queryFn: () => api<Summary>("/api/admin/summary"),
  refetchInterval: 60_000,
})
export const storiesQuery = (status: StoryStatus) =>
  queryOptions({
    queryKey: ["stories", status],
    queryFn: () => api<{ stories: Story[] }>(`/api/admin/stories?status=${status}`).then((d) => d.stories),
  })
export const removalsQuery = (state: "open" | "done") =>
  queryOptions({
    queryKey: ["removals", state],
    queryFn: () => api<{ removals: Removal[] }>(`/api/admin/removals?status=${state}`).then((d) => d.removals),
  })
export const auditQuery = queryOptions({
  queryKey: ["audit"],
  queryFn: () => api<{ entries: AuditEntry[] }>("/api/admin/audit").then((d) => d.entries),
})
