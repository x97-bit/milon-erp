import type { Plugin } from "vite";
import { createExpressMiddleware } from "@trpc/server/adapters/express";
import express from "express";

export function apiPlugin(): Plugin {
  return {
    name: "api-plugin",
    configureServer(server) {
      // Dynamically import the router to avoid issues
      import("./server/routers").then(({ appRouter }) => {
        const app = express();
        
        app.use(
          "/api/trpc",
          createExpressMiddleware({
            router: appRouter,
            createContext: () => ({}),
          })
        );
        
        app.get("/api/health", (req, res) => {
          res.json({ status: "ok" });
        });
        
        server.middlewares.use(app);
      });
    },
  };
}
