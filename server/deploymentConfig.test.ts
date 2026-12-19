import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

describe("production deployment configuration", () => {
  it("builds the server bundle during dependency installation before using the dist entrypoint", () => {
    const packageJson = JSON.parse(
      readFileSync(resolve(process.cwd(), "package.json"), "utf8")
    ) as {
      scripts?: Record<string, string>;
    };
    const workspaceConfig = readFileSync(
      resolve(process.cwd(), "pnpm-workspace.yaml"),
      "utf8"
    );
    const serverBuild = readFileSync(
      resolve(process.cwd(), "scripts/build-server.mjs"),
      "utf8"
    );

    expect(packageJson.scripts?.build).toContain("node scripts/build-server.mjs");
    expect(serverBuild).toContain('entryPoints: [path.join(root, "server/index.ts")]');
    expect(serverBuild).toContain('outdir: path.join(root, "dist")');
    expect(serverBuild).toContain('packages: "external"');
    expect(packageJson.scripts?.postinstall).toBe("pnpm build");
    expect(packageJson.scripts?.start).toBe("cross-env NODE_ENV=production node dist/index.js");
    expect(workspaceConfig).toMatch(/onlyBuiltDependencies:\s*\n\s*- esbuild/);
  });
});
