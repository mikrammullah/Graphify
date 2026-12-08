import { useQuery } from "@tanstack/react-query"
import { createFileRoute, Outlet, redirect } from "@tanstack/react-router"

import { UrgentBanner } from "@/components/Common/UrgentBanner"
import AppSidebar from "@/components/Sidebar/AppSidebar"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { SidebarInset, SidebarProvider, SidebarTrigger } from "@/components/ui/sidebar"
import { meQuery, summaryQuery } from "@/lib/api"

export const Route = createFileRoute("/_layout")({
  beforeLoad: async ({ context, location }) => {
    try {
      await context.queryClient.ensureQueryData(meQuery)
    } catch {
      throw redirect({ to: "/login", search: { redirect: location.href } })
    }
  },
  component: Layout,
})

function Layout() {
  const { data: summary } = useQuery(summaryQuery)

  return (
    <SidebarProvider>
      <AppSidebar />
      <SidebarInset>
        <header className="sticky top-0 z-10 flex h-14 shrink-0 items-center gap-2 border-b bg-background/95 px-4 backdrop-blur">
          <SidebarTrigger className="-ml-1 text-muted-foreground" />
          <span className="font-serif text-lg md:hidden">Moderation desk</span>
        </header>
        <main className="flex-1 p-4 md:p-8">
          <div className="mx-auto flex max-w-5xl flex-col gap-6">
            {summary && <UrgentBanner summary={summary} />}
            {summary && summary.alertChannels.length === 0 && (
              <Alert>
                <AlertDescription>
                  No alert channel is set up, so urgent requests only appear here. Set NOTIFY_WEBHOOK_URL (Slack/Discord) or SMTP_URL +
                  ALERT_EMAIL_TO.
                </AlertDescription>
              </Alert>
            )}
            <Outlet />
          </div>
        </main>
      </SidebarInset>
    </SidebarProvider>
  )
}
