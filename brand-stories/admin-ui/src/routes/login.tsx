import { useMutation, useQueryClient } from "@tanstack/react-query"
import { createFileRoute, redirect, useNavigate } from "@tanstack/react-router"
import { useState } from "react"

import { AuthLayout } from "@/components/Common/AuthLayout"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { LoadingButton } from "@/components/ui/loading-button"
import { PasswordInput } from "@/components/ui/password-input"
import { api, meQuery } from "@/lib/api"

type Search = { redirect?: string; expired?: boolean }

export const Route = createFileRoute("/login")({
  validateSearch: (s: Record<string, unknown>): Search => ({
    // Only same-app paths, so the link can't bounce a moderator to another site.
    redirect: typeof s.redirect === "string" && /^\/(?!\/)/.test(s.redirect) ? s.redirect : undefined,
    expired: s.expired === true || s.expired === "true" || undefined,
  }),
  beforeLoad: async ({ context }) => {
    const me = await context.queryClient.fetchQuery(meQuery).catch(() => null)
    if (me) throw redirect({ to: "/" })
  },
  component: Login,
})

function Login() {
  const { redirect: back, expired } = Route.useSearch()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")

  const login = useMutation({
    mutationFn: () => api<{ email: string }>("/api/admin/login", { email, password }),
    onSuccess: ({ email }) => {
      setPassword("")
      queryClient.setQueryData(meQuery.queryKey, { email })
      if (back) navigate({ href: back })
      else navigate({ to: "/" })
    },
  })

  return (
    <AuthLayout>
      <title>Sign in · Moderation desk</title>
      <form
        className="flex flex-col gap-6"
        onSubmit={(e) => {
          e.preventDefault()
          login.mutate()
        }}
      >
        <div className="flex flex-col gap-1">
          <h1 className="font-serif text-3xl">Sign in</h1>
          <p className="text-sm text-muted-foreground">Moderators only.</p>
        </div>
        {expired && !login.error && (
          <Alert>
            <AlertDescription>Your session has ended. Please sign in again.</AlertDescription>
          </Alert>
        )}
        <div className="grid gap-2">
          <Label htmlFor="email">Email</Label>
          <Input id="email" type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </div>
        <div className="grid gap-2">
          <Label htmlFor="password">Password</Label>
          <PasswordInput id="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
        </div>
        {login.error && (
          <p role="alert" className="text-sm text-destructive">
            {login.error.message}
          </p>
        )}
        <LoadingButton type="submit" loading={login.isPending} className="w-full">
          Sign in
        </LoadingButton>
      </form>
    </AuthLayout>
  )
}
