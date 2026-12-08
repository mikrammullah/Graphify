import path from "node:path"
import tailwindcss from "@tailwindcss/vite"
import { tanstackRouter } from "@tanstack/router-plugin/vite"
import react from "@vitejs/plugin-react-swc"
import { defineConfig } from "vite"

const BACKEND = "http://localhost:3000"

// The Node server serves dist/ at /admin and swaps the nonce placeholder per request.
export default defineConfig({
  base: "/admin/",
  build: { outDir: "dist", emptyOutDir: true },
  html: { cspNonce: "__CSP_NONCE__" },
  resolve: { alias: { "@": path.resolve(import.meta.dirname, "./src") } },
  plugins: [tanstackRouter({ target: "react", autoCodeSplitting: true }), react(), tailwindcss()],
  // Dev only: `npm start` in brand-stories/ (port 3000, no PUBLIC_URL) + `npm run dev:admin`, then open :5173/admin/.
  // The server refuses cross-site POSTs, so the proxy presents the backend's own origin.
  server: {
    proxy: {
      "/api": {
        target: BACKEND,
        changeOrigin: true,
        configure: (proxy) => proxy.on("proxyReq", (req) => req.getHeader("origin") && req.setHeader("origin", BACKEND)),
      },
      "/fonts": BACKEND,
      "/favicon.svg": BACKEND,
    },
  },
})
