import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";

// The route under test is real; only its database executor is inert here.
// Root-router modules still receive the real schema metadata they register.
vi.mock("./db", async () => ({
  db: {},
  schema: await import("../drizzle/schema"),
  pool: { end: vi.fn() },
  queryCache: { get: vi.fn(), set: vi.fn(), invalidate: vi.fn() },
  CACHE_TTL: {},
  metricsCollector: {},
}));
vi.mock("./infrastructure/redis", () => ({
  getRedis: () => {
    throw new Error("unit test Redis unavailable");
  },
}));

const { appRouter } = await import("./routers");
const { externalMaintenanceRouter } = await import("./maintenanceRouter");
const page = readFileSync(
  resolve(process.cwd(), "client/src/pages/ExternalMaintenanceTab.tsx"),
  "utf8"
);

describe("external maintenance getById registration", () => {
  it("mounts the real query and keeps the customer-device opener tied to AppRouter types", () => {
    const mounted = appRouter._def.procedures["externalMaintenance.getById"];
    expect(mounted).toBe(externalMaintenanceRouter._def.procedures.getById);
    expect(mounted._def.type).toBe("query");
    expect(page).toContain(
      'inferRouterOutputs<AppRouter>["externalMaintenance"]["getById"]'
    );
    expect(page).toContain(
      "await utils.externalMaintenance.getById.fetch({ id })"
    );
    expect(page).not.toContain("(utils as any).externalMaintenance.getById");
  });
});


describe("narrow dependency security patches", () => {
  it("uses patched qs and safely handles comma-array coercion", async () => {
    const { createRequire } = await import("node:module");
    const require = createRequire(import.meta.url);
    const fromExpress = createRequire(require.resolve("express"));
    const qs = fromExpress("qs");
    expect(fromExpress("qs/package.json").version).toBe("6.16.1");
    expect(() => qs.stringify(JSON.parse('{"a":[{"toString":"x"}]}'), { arrayFormat: "comma" })).not.toThrow();
    expect(qs.parse("device=repair-1&amount=15000")).toEqual({ device: "repair-1", amount: "15000" });
  });

  it("uses patched Joi and bounds the formerly quadratic multiple-email split", async () => {
    const { createRequire } = await import("node:module");
    const require = createRequire(import.meta.url);
    const fromResolver = createRequire(require.resolve("@hookform/resolvers/joi"));
    const Joi = fromResolver("joi");
    expect(fromResolver("joi/package.json").version).toBe("18.3.1");
    const schema = Joi.string().email({ multiple: true, tlds: { allow: false } });
    expect(schema.validate("first@example.test, second@example.test").error).toBeUndefined();
    const start = performance.now();
    expect(schema.validate(" ".repeat(200000)).error).toBeDefined();
    expect(performance.now() - start).toBeLessThan(1000);
  });

  it("drops a synthetic sensitive header across a loopback redirect even for a cross-realm array", async () => {
    const { createRequire } = await import("node:module");
    const { createServer } = await import("node:http");
    const { runInNewContext } = await import("node:vm");
    const require = createRequire(import.meta.url);
    const fromAxios = createRequire(require.resolve("axios"));
    const redirects = fromAxios("follow-redirects");
    expect(fromAxios("follow-redirects/package.json").version).toBe("1.16.2");
    let observed: Record<string, any> = {};
    const target = createServer((request, response) => { observed = request.headers; response.end("synthetic-ok"); });
    const listen = (server: any) => new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    await listen(target);
    const targetPort = (target.address() as any).port;
    const source = createServer((_request, response) => { response.writeHead(302, { location: `http://127.0.0.1:${targetPort}/` }); response.end(); });
    try {
      await listen(source);
      const sourcePort = (source.address() as any).port;
      await new Promise<void>((resolve, reject) => {
        const request = redirects.http.get(`http://127.0.0.1:${sourcePort}/`, {
          headers: { "x-synthetic-key": "not-a-real-secret", "x-harmless": "preserved" },
          sensitiveHeaders: runInNewContext("['x-synthetic-key']"),
        }, (response: any) => { response.resume(); response.on("end", resolve); response.on("error", reject); });
        request.on("error", reject); request.setTimeout(2000, () => { request.destroy(new Error("loopback test timeout")); });
      });
      expect(observed["x-synthetic-key"]).toBeUndefined();
      expect(observed["x-harmless"]).toBe("preserved");
    } finally {
      await Promise.all([new Promise<void>(resolve => source.close(() => resolve())), new Promise<void>(resolve => target.close(() => resolve()))]);
    }
  });
});
