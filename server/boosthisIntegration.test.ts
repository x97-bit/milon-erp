import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const root = path.resolve(import.meta.dirname, "..");
const read = (relativePath: string) =>
  readFileSync(path.join(root, relativePath), "utf8");

describe("Boosthis integration contract", () => {
  it("keeps both official local runtimes workspace-resolvable", () => {
    const workspace = read("pnpm-workspace.yaml");
    const packageJson = JSON.parse(read("package.json")) as {
      dependencies: Record<string, string>;
      scripts: Record<string, string>;
    };

    expect(workspace).toContain("- lib/*");
    expect(packageJson.dependencies["@workspace/boosthis-runtime-web"]).toBe("workspace:*");
    expect(packageJson.dependencies["@workspace/boosthis-runtime-node"]).toBe("workspace:*");
    expect(packageJson.scripts["boosthis:verify"]).toBeTruthy();
  });

  it("loads browser monitoring after the app and uses privacy-first telemetry", () => {
    const main = read("client/src/main.tsx");
    const integration = read("client/src/lib/boosthis.ts");

    expect(main).toContain("scheduleBoosthisWeb");
    expect(integration).toContain('await import("@workspace/boosthis-runtime-web")');
    expect(integration).toContain("if (!import.meta.env.PROD) return");
    expect(integration).toContain("await telemetry.consent()");
    expect(integration).toContain("bubble: false");
    expect(integration).toContain("issuesOnly: true");
    expect(integration).toContain("shareMeterWithAI: true");
    expect(integration).toContain("sendPageMap: false");
    expect(integration).toContain("crashDetails: false");
    expect(integration).not.toMatch(/bk_[A-Za-z0-9]/);
  });

  it("measures Express before application routes without exposing the rich dashboard", () => {
    const server = read("server/index.ts");
    const integration = read("server/boosthis.ts");

    expect(server.indexOf("installBoosthisServer(app)")).toBeGreaterThan(-1);
    expect(server.indexOf("installBoosthisServer(app)")).toBeLessThan(
      server.indexOf("app.use(helmet"),
    );
    expect(integration).toContain("app.use(boosthis({");
    expect(integration).toContain('from "./boosthisRuntimeBridge.mjs"');
    expect(integration).toContain('process.env.NODE_ENV !== "production"');
    expect(integration).toContain("bubble: false");
    expect(integration).toContain("issuesOnly: true");
    expect(integration).toContain("shareMeterWithAI: true");
    expect(integration).not.toContain("mount(app");
    expect(integration).not.toMatch(/bk_[A-Za-z0-9]/);
  });

  it("allows only the Boosthis API connection in CSP", () => {
    const server = read("server/index.ts");
    expect(server).toContain('"https://www.boosthis.com"');
    expect(server).not.toContain('scriptSrc: ["\'self\'", "https://www.boosthis.com"');
  });
});
