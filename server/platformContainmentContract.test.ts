import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { MONITOR_ENDPOINT_SERIES_LIMIT } from "../shared/systemMonitoring";

const read = (path: string) => readFileSync(resolve(process.cwd(), path), "utf8");

describe("platform containment contracts", () => {
  it("derives every public game tenant from a purpose-bound token", () => {
    const server = read("server/publicGameRouter.ts");
    const client = read("client/src/pages/Play.tsx");
    expect(server).toContain("resolvePublicGameContext");
    expect(server).toContain("publicCapabilityRateLimit");
    expect(server).not.toMatch(/input\(z\.object\(\{\s*storeId:/);
    expect(client).not.toContain("legacyStoreId");
    expect(client).not.toMatch(/mutate\(\{\s*storeId/);
    expect(client).toContain("verifyMutation.mutate({ token");
  });

  it("does not disclose loyalty balances or a customer profile during phone eligibility lookup", () => {
    const server = read("server/publicGameRouter.ts");
    const verifySection = server.slice(server.indexOf("verifyCustomer:"), server.indexOf("getRemainingSpins:"));
    expect(verifySection).toContain("return { verified: true }");
    expect(verifySection).not.toContain("lifetimePoints:");
    expect(verifySection).not.toContain("membershipLevel:");
    expect(verifySection).not.toContain("phone: customer.phone");
  });

  it("keeps public warranty failures uniform and returns minimum verification data", () => {
    const handler = read("server/warrantyVerify.ts");
    expect(handler).toContain("INVALID_RESPONSE");
    expect(handler).not.toContain("deviceImei");
    expect(handler).not.toContain("conditions:");
    expect(handler).not.toContain("address: schema.stores.address");
    expect(handler).toContain("res.status(200).json(INVALID_RESPONSE)");
  });

  it("has bounded API-only performance metric series", () => {
    const source = read("server/middleware/performance.ts");
    expect(MONITOR_ENDPOINT_SERIES_LIMIT).toBe(250);
    expect(source).toContain("MAX_ENDPOINT_SERIES = MONITOR_ENDPOINT_SERIES_LIMIT");
    expect(source).toContain('req.path.startsWith("/api/")');
    expect(source).toContain("pruneSeries");
  });

  it("provides database-aware readiness while preserving low-information liveness", () => {
    const source = read("server/index.ts");
    expect(source).toContain('app.get("/healthz", healthHandler)');
    expect(source).toContain('app.get("/readyz", readinessHandler)');
    expect(source).toContain('sql: "SELECT 1"');
    expect(source).toContain("503");
  });

  it("revalidates live user, role, tenant assignment, and store status centrally", () => {
    const source = read("server/trpc.ts");
    expect(source).toContain("resolveLivePrincipal");
    expect(source).toContain("record.userActive !== true");
    expect(source).toContain("record.storeId !== token.storeId || record.role !== token.role");
    expect(source).toContain("record.storeActive !== true");
    expect(source).toContain("use(hasLivePrincipal)");
  });

  it("fails closed rather than posting unsupported USD sales into IQD-only ledgers", () => {
    const source = read("server/salesRouter.ts");
    const createSection = source.slice(source.indexOf("create: protectedProcedure"), source.indexOf("// === NON-CRITICAL SIDE EFFECTS"));
    expect(createSection).toContain("if (totalUSD > 0)");
    expect(createSection).toContain("بيع الدولار موقوف مؤقتاً");
    expect(createSection).toContain("amountIQD: totalDinar");
    expect(createSection).toContain("totalPriceDinar: totalDinar");
    expect(createSection).toContain("totalPriceUSD: totalUSD");
  });

  it("keeps Redis integration writes out of the hermetic suite and installs a CI quality gate", () => {
    expect(existsSync(resolve(process.cwd(), "server/redis-connection.test.ts"))).toBe(false);
    expect(existsSync(resolve(process.cwd(), "server/redis-connection.integration.ts"))).toBe(true);
    const workflow = read(".github/workflows/quality.yml");
    expect(workflow).toContain("pnpm install --frozen-lockfile");
    expect(workflow).toContain("pnpm check");
    expect(workflow).toContain("pnpm test");
    expect(workflow).toContain("pnpm build");
    expect(workflow).toContain("pnpm audit --prod --audit-level high");
  });

  it("renders stack traces only in the development-only branch", () => {
    const source = read("client/src/components/ErrorBoundary.tsx");
    expect(source).toContain("import.meta.env.DEV");
    expect(source).toContain("this.state.error.stack");
    expect(source.indexOf("import.meta.env.DEV")).toBeLessThan(source.indexOf("this.state.error.stack"));
  });
});
