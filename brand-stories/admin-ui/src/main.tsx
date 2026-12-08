import { MutationCache, QueryCache, QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { createRouter, RouterProvider } from "@tanstack/react-router"
import { setNonce } from "get-nonce"
import { StrictMode } from "react"
import ReactDOM from "react-dom/client"

import { Toaster } from "./components/ui/toaster"
import { ApiError } from "./lib/api"
import "./index.css"
import { routeTree } from "./routeTree.gen"

// The server puts a fresh nonce on this page; Radix's scroll lock tags its <style> with it so the CSP allows it.
const nonce = document.querySelector<HTMLMetaElement>('meta[property="csp-nonce"]')?.nonce
if (nonce) setNonce(nonce)

// A 401 anywhere means the session ended: back to sign-in, then return here.
const onError = (error: Error) => {
  if (error instanceof ApiError && error.status === 401 && router.state.location.pathname !== "/login") {
    queryClient.clear()
    router.navigate({ to: "/login", search: { expired: true, redirect: router.state.location.href } })
  }
}
const queryClient = new QueryClient({
  queryCache: new QueryCache({ onError }),
  mutationCache: new MutationCache({ onError }),
  defaultOptions: {
    queries: { retry: (n, e) => !(e instanceof ApiError && e.status < 500) && n < 2 },
  },
})

const router = createRouter({
  routeTree,
  basepath: "/admin",
  context: { queryClient },
  defaultPreload: "intent",
  defaultPreloadStaleTime: 0,
})
declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router
  }
}

ReactDOM.createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
      <Toaster />
    </QueryClientProvider>
  </StrictMode>,
)
