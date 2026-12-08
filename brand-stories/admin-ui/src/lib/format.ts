import type { StoryStatus } from "./api"

export const STATUS_LABEL: Record<StoryStatus, string> = { pending: "Pending", approved: "Published", rejected: "Declined" }

export const fmt = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : ""

export function timeLeft(iso: string, now = Date.now()) {
  const h = Math.round((Date.parse(iso) - now) / 3_600_000)
  if (h < 0) return `${-h}h overdue`
  return h < 48 ? `${h}h left` : `${Math.round(h / 24)} days left`
}
