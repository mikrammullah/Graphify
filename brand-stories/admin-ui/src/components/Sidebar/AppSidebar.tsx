import { useQuery } from "@tanstack/react-query"
import { Link, type RegisteredRouter, type ValidateLinkOptions } from "@tanstack/react-router"
import { CheckCheck, CircleSlash, Inbox, LayoutDashboard, ListChecks, ScrollText, ShieldAlert } from "lucide-react"

import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from "@/components/ui/sidebar"
import { summaryQuery } from "@/lib/api"
import { cn } from "@/lib/utils"
import { User } from "./User"

interface NavItemProps<TRouter extends RegisteredRouter = RegisteredRouter, TOptions = unknown> {
  title: string
  icon: React.ComponentType
  link: ValidateLinkOptions<TRouter, TOptions>
  count?: number
  urgent?: boolean
}

// Overloads keep `link` type-checked against the route tree at each call site.
function NavItem<TRouter extends RegisteredRouter, TOptions>(props: NavItemProps<TRouter, TOptions>): React.ReactNode
function NavItem({ title, icon: Icon, link, count, urgent }: NavItemProps) {
  const { isMobile, setOpenMobile } = useSidebar()
  const hot = urgent && (count ?? 0) > 0
  return (
    <SidebarMenuItem>
      <SidebarMenuButton asChild tooltip={title}>
        <Link
          {...link}
          activeOptions={{ exact: true, includeSearch: false }}
          activeProps={{ "data-active": true, "aria-current": "page" }}
          onClick={() => isMobile && setOpenMobile(false)}
        >
          <Icon />
          <span>{title}</span>
        </Link>
      </SidebarMenuButton>
      {count !== undefined && (
        <SidebarMenuBadge className={cn(hot && "bg-destructive text-white")}>
          {hot && <span className="sr-only">urgent: </span>}
          {count}
        </SidebarMenuBadge>
      )}
    </SidebarMenuItem>
  )
}

function NavGroup({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <SidebarGroup>
      <SidebarGroupLabel>{label}</SidebarGroupLabel>
      <SidebarGroupContent>
        <SidebarMenu>{children}</SidebarMenu>
      </SidebarGroupContent>
    </SidebarGroup>
  )
}

export function AppSidebar() {
  const { data: s } = useQuery(summaryQuery)
  return (
    <Sidebar collapsible="icon">
      <SidebarHeader className="px-4 py-5 group-data-[collapsible=icon]:px-2">
        <a href="/" className="font-serif text-xl leading-none group-data-[collapsible=icon]:hidden" title="Open the public site">
          Moderation desk
        </a>
      </SidebarHeader>
      <SidebarContent>
        <NavGroup label="Desk">
          <NavItem title="Overview" icon={LayoutDashboard} link={{ to: "/" }} />
        </NavGroup>
        <NavGroup label="Stories">
          <NavItem title="Pending" icon={Inbox} link={{ to: "/stories/$status", params: { status: "pending" } }} count={s?.counts.pending} />
          <NavItem title="Published" icon={CheckCheck} link={{ to: "/stories/$status", params: { status: "approved" } }} count={s?.counts.approved} />
          <NavItem title="Declined" icon={CircleSlash} link={{ to: "/stories/$status", params: { status: "rejected" } }} count={s?.counts.rejected} />
        </NavGroup>
        <NavGroup label="Removals">
          <NavItem
            title="Open requests"
            icon={ShieldAlert}
            link={{ to: "/removals/$state", params: { state: "open" } }}
            count={s?.removals.open}
            urgent
          />
          <NavItem title="Completed" icon={ListChecks} link={{ to: "/removals/$state", params: { state: "done" } }} />
        </NavGroup>
        <NavGroup label="Records">
          <NavItem title="Activity log" icon={ScrollText} link={{ to: "/activity" }} />
        </NavGroup>
      </SidebarContent>
      <SidebarFooter>
        <User />
      </SidebarFooter>
    </Sidebar>
  )
}

export default AppSidebar
