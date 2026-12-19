import type { Express } from "express";

/** Retire only the former store staff page. The separate audit route stays intact. */
export function retireStoreAdminPage(app: Express): void {
  app.all(/^\/admin\/*$/i, (_req, res) => {
    res.status(404)
      .set("Cache-Control", "no-store")
      .set("X-Robots-Tag", "noindex")
      .type("text/plain")
      .send("الصفحة غير موجودة | Page not found");
  });
}
