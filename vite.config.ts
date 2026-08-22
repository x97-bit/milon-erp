import { jsxLocPlugin } from "@builder.io/vite-plugin-jsx-loc";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import fs from "node:fs";
import path from "path";
import { defineConfig } from "vite";
import { vitePluginManusRuntime } from "vite-plugin-manus-runtime";
import type { Plugin, ViteDevServer } from "vite";
import { spawn, ChildProcess } from "child_process";

// Storage proxy plugin for /manus-storage/ paths
function vitePluginStorageProxy(): Plugin {
  return {
    name: "manus-storage-proxy",
    configureServer(server: ViteDevServer) {
      server.middlewares.use("/manus-storage", async (req, res) => {
        const key = req.url?.replace(/^\//, "");
        if (!key) {
          res.writeHead(400, { "Content-Type": "text/plain" });
          res.end("Missing storage key");
          return;
        }
        const forgeBaseUrl = (process.env.BUILT_IN_FORGE_API_URL || "").replace(/\/+$/, "");
        const forgeKey = process.env.BUILT_IN_FORGE_API_KEY;
        if (!forgeBaseUrl || !forgeKey) {
          res.writeHead(500, { "Content-Type": "text/plain" });
          res.end("Storage proxy not configured");
          return;
        }
        try {
          const forgeUrl = new URL("v1/storage/presign/get", forgeBaseUrl + "/");
          forgeUrl.searchParams.set("path", key);
          const forgeResp = await fetch(forgeUrl, {
            headers: { Authorization: `Bearer ${forgeKey}` },
          });
          if (!forgeResp.ok) {
            res.writeHead(502, { "Content-Type": "text/plain" });
            res.end("Storage backend error");
            return;
          }
          const { url } = (await forgeResp.json()) as { url: string };
          if (!url) {
            res.writeHead(502, { "Content-Type": "text/plain" });
            res.end("Empty signed URL");
            return;
          }
          res.writeHead(307, { Location: url, "Cache-Control": "no-store" });
          res.end();
        } catch {
          res.writeHead(502, { "Content-Type": "text/plain" });
          res.end("Storage proxy error");
        }
      });
    },
  };
}

// API plugin to start Express server and proxy requests
function apiPlugin(): Plugin {
  let serverProcess: ChildProcess | null = null;
  const API_PORT = 3001;

  return {
    name: "api-plugin",
    configureServer(server: ViteDevServer) {
      // Start the Express server as a separate process
      console.log("[API] Starting Express server on port", API_PORT);
      
      serverProcess = spawn("npx", ["tsx", "server/index.ts"], {
        cwd: process.cwd(),
        env: { ...process.env, PORT: String(API_PORT) },
        stdio: "inherit",
      });

      serverProcess.on("error", (err) => {
        console.error("[API] Failed to start server:", err);
      });

      // Proxy API requests to the Express server
      server.middlewares.use(async (req, res, next) => {
        if (!req.url?.startsWith("/api/")) {
          return next();
        }

        try {
          // Forward the request to the Express server
          const targetUrl = `http://localhost:${API_PORT}${req.url}`;
          
          // Collect request body
          const chunks: Buffer[] = [];
          req.on("data", (chunk) => chunks.push(chunk));
          
          await new Promise<void>((resolve) => {
            req.on("end", resolve);
          });
          
          const body = chunks.length > 0 ? Buffer.concat(chunks) : undefined;

          // Make the request to the Express server
          const headers: Record<string, string> = {};
          for (const [key, value] of Object.entries(req.headers)) {
            if (value && typeof value === "string") {
              headers[key] = value;
            } else if (Array.isArray(value)) {
              headers[key] = value.join(", ");
            }
          }

          const response = await fetch(targetUrl, {
            method: req.method,
            headers,
            body: body && req.method !== "GET" && req.method !== "HEAD" ? body : undefined,
          });

          // Forward the response
          res.statusCode = response.status;
          response.headers.forEach((value, key) => {
            res.setHeader(key, value);
          });

          const responseBody = await response.arrayBuffer();
          res.end(Buffer.from(responseBody));
        } catch (error) {
          console.error("[API] Proxy error:", error);
          res.statusCode = 502;
          res.end("Bad Gateway");
        }
      });
    },
    closeBundle() {
      if (serverProcess) {
        serverProcess.kill();
      }
    },
  };
}

const plugins = [
  react(),
  tailwindcss(),
  jsxLocPlugin(),
  vitePluginManusRuntime(),
  vitePluginStorageProxy(),
  apiPlugin(),
];

export default defineConfig({
  plugins,
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "client", "src"),
      "@shared": path.resolve(import.meta.dirname, "shared"),
      "@assets": path.resolve(import.meta.dirname, "attached_assets"),
    },
  },
  envDir: path.resolve(import.meta.dirname),
  root: path.resolve(import.meta.dirname, "client"),
  build: {
    outDir: path.resolve(import.meta.dirname, "dist/public"),
    emptyOutDir: true,
    // Reduce memory usage during build
    minify: "esbuild",
    sourcemap: false,
    modulePreload: false,
    // Split into smaller chunks to reduce peak memory during bundling
    rollupOptions: {
      output: {
        manualChunks(id) {
          // Vendor: React core
          if (id.includes("node_modules/react/") || id.includes("node_modules/react-dom/")) {
            return "vendor-react";
          }
          // Vendor: Radix UI
          if (id.includes("node_modules/@radix-ui/")) {
            return "vendor-radix";
          }
          // Vendor: Charts
          if (id.includes("node_modules/recharts") || id.includes("node_modules/d3-")) {
            return "vendor-recharts";
          }
          // Vendor: Export libraries (PDF, Excel)
          if (id.includes("node_modules/jspdf") || id.includes("node_modules/xlsx")) {
            return "vendor-export";
          }
          // Vendor: Animation
          if (id.includes("node_modules/framer-motion")) {
            return "vendor-motion";
          }
          // Vendor: tRPC + React Query
          if (id.includes("node_modules/@trpc/") || id.includes("node_modules/@tanstack/")) {
            return "vendor-trpc";
          }
          // Vendor: Utilities
          if (
            id.includes("node_modules/date-fns") ||
            id.includes("node_modules/zod") ||
            id.includes("node_modules/superjson") ||
            id.includes("node_modules/clsx") ||
            id.includes("node_modules/tailwind-merge") ||
            id.includes("node_modules/class-variance-authority") ||
            id.includes("node_modules/wouter") ||
            id.includes("node_modules/sonner")
          ) {
            return "vendor-utils";
          }
          // Vendor: DOMPurify + sanitization
          if (id.includes("node_modules/dompurify") || id.includes("node_modules/isomorphic-dompurify")) {
            return "vendor-sanitize";
          }
          // Vendor: QR Code
          if (id.includes("node_modules/qrcode")) {
            return "vendor-qrcode";
          }
          // Vendor: Lucide icons
          if (id.includes("node_modules/lucide-react")) {
            return "vendor-icons";
          }
          // Shared components (Sidebar, layouts, common UI)
          if (id.includes("client/src/components/Sidebar") || id.includes("client/src/components/SuperAdminLayout")) {
            return "shared-layouts";
          }
          // Shared hooks and stores
          if (id.includes("client/src/hooks/")) {
            return "shared-hooks";
          }
        },
      },
    },
    chunkSizeWarningLimit: 600,
  },
  publicDir: path.resolve(import.meta.dirname, "client", "public"),
  server: {
    port: 3000,
    strictPort: false,
    host: true,
    allowedHosts: [
      ".manuspre.computer",
      ".manus.computer",
      ".manus-asia.computer",
      ".manuscomputer.ai",
      ".manusvm.computer",
      "localhost",
      "127.0.0.1",
    ],
    fs: {
      strict: true,
      deny: ["**/.*"],
    },
    watch: null,
    hmr: false,
    ws: false,
  },
});
