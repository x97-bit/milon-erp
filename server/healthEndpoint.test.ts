import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const serverSource = readFileSync(resolve(process.cwd(), "server/index.ts"), "utf8");

describe("public production health endpoint", () => {
  it("keeps public health routes available to the hosting edge", () => {
    expect(serverSource).toContain('app.get("/api/health", healthHandler)');
    expect(serverSource).toContain('app.get("/healthz", healthHandler)');
    expect(serverSource).toContain('res.status(200).json({ status: "ok" })');
  });
});
