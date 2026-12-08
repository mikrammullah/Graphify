import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useNavigate } from "@tanstack/react-router"
import { LogOut } from "lucide-react"

import { SidebarMenu, SidebarMenuButton, SidebarMenuItem } from "@/components/ui/sidebar"
import { api, meQuery } from "@/lib/api"

export function User() {
  const { data: me } = useQuery(meQuery)
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const logout = useMutation({
    mutationFn: () => api("/api/admin/logout", {}),
    onSettled: () => {
      queryClient.clear()
      navigate({ to: "/login" })
    },
  })

  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <p className="truncate px-2 pb-1 text-xs text-muted-foreground group-data-[collapsible=icon]:hidden" data-testid="who">
          {me?.email}
        </p>
        <SidebarMenuButton tooltip="Sign out" onClick={() => logout.mutate()} disabled={logout.isPending}>
          <LogOut />
          <span>Sign out</span>
        </SidebarMenuButton>
      </SidebarMenuItem>
    </SidebarMenu>
  )
}
