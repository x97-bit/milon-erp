import { afterEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
import { runInNewContext } from "node:vm";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";

const root = path.resolve(import.meta.dirname, "..");
const read = (file: string) => readFileSync(path.join(root, file), "utf8");
const manifest = JSON.parse(read("package.json"));
const temporaryDirectories: string[] = [];
const require = createRequire(import.meta.url);

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

// Execute only recorder stubs, never the server, Vite, Vitest integrations or a build.
// The real cross-env binary still parses and propagates the package script settings.
function runRecordedScript(name: string) {
  const directory = mkdtempSync(path.join(root, "scripts/.r14-"));
  temporaryDirectories.push(directory);
  const recorder = path.join(directory, "record.cjs");
  writeFileSync(recorder, 'console.log(JSON.stringify({command:process.env.R14_COMMAND,args:process.argv.slice(2),NODE_ENV:process.env.NODE_ENV,NODE_OPTIONS:process.env.NODE_OPTIONS,RUN_DB_INTEGRATION:process.env.RUN_DB_INTEGRATION,RUN_REDIS_INTEGRATION:process.env.RUN_REDIS_INTEGRATION}));\n');
  const crossEnv = path.join(root, "node_modules/cross-env/dist/bin/cross-env.js");
  return manifest.scripts[name].split(" && ").map((segment: string) => {
    const tokens = segment.split(/\s+/);
    const setters: string[] = [];
    const usesCrossEnv = tokens[0] === "cross-env";
    if (usesCrossEnv) {
      tokens.shift();
      while (/^\w+=/.test(tokens[0])) setters.push(tokens.shift()!);
    }
    const command = tokens.shift();
    expect(command).toMatch(/^(node|vite|vitest)$/);
    const result = spawnSync(process.execPath, usesCrossEnv ? [crossEnv, ...setters, process.execPath, recorder, ...tokens] : [recorder, ...tokens], {
      cwd: root,
      env: { HOME: process.env.HOME, PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, LANG: "C.UTF-8", NODE_ENV: "test", R14_COMMAND: command },
      encoding: "utf8",
      timeout: 10_000,
    });
    expect(result.error).toBeUndefined();
    expect(result.status, result.stderr).toBe(0);
    return JSON.parse(result.stdout.trim());
  });
}

function loadViteConfig() {
  const spawn = vi.fn(() => ({ on: vi.fn(), kill: vi.fn() }));
  const importMeta = { dirname: root, resolve: (specifier: string) => pathToFileURL(require.resolve(specifier)).href };
  const javascript = ts.transpileModule(read("vite.config.ts").replaceAll("import.meta", "importMeta"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  const exports: Record<string, any> = {};
  const plugin = () => ({ name: "test-plugin" });
  const dependencies: Record<string, unknown> = {
    "@builder.io/vite-plugin-jsx-loc": { jsxLocPlugin: plugin },
    "@tailwindcss/vite": plugin,
    "@vitejs/plugin-react": plugin,
    "vite-plugin-manus-runtime": { vitePluginManusRuntime: plugin },
    vite: { defineConfig: (config: unknown) => config },
    child_process: { spawn },
  };
  runInNewContext(javascript, {
    exports, importMeta, process, Buffer, console: { log: vi.fn(), error: vi.fn() },
    require: (id: string) => id in dependencies ? dependencies[id] : require(id),
  });
  return { config: exports.default, spawn };
}

async function runServerBuild(build: ReturnType<typeof vi.fn>) {
  const source = read("scripts/build-server.mjs")
    .replace(/^import .*;\r?\n/gm, "")
    .replaceAll("import.meta", "importMeta");
  const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
  await new AsyncFunction("build", "path", "fileURLToPath", "importMeta", source)(
    build, path, fileURLToPath, { url: pathToFileURL(path.join(root, "scripts/build-server.mjs")).href },
  );
}

describe("R14 portable package scripts", () => {
  it.each(["build", "start", "test:integration:db", "test:integration:redis"])("%s does not depend on POSIX environment assignment or single-quote syntax", name => {
    expect(manifest.scripts[name]).toMatch(/^cross-env /);
    expect(manifest.scripts[name]).not.toContain("'");
  });

  it("passes the client heap limit and then builds the server, retaining automatic installation builds", () => {
    expect(manifest.scripts.postinstall).toBe("pnpm build");
    expect(runRecordedScript("build")).toEqual([
      { command: "vite", args: ["build"], NODE_ENV: "test", NODE_OPTIONS: "--max-old-space-size=3072" },
      { command: "node", args: ["scripts/build-server.mjs"], NODE_ENV: "test" },
    ]);
  });

  it("sets production mode on the start command without loading the actual server", () => {
    expect(runRecordedScript("start")).toEqual([{ command: "node", args: ["dist/index.js"], NODE_ENV: "production" }]);
  });

  it.each([
    ["db", "RUN_DB_INTEGRATION", ["run", "--config", "vitest.integration.config.ts"]],
    ["redis", "RUN_REDIS_INTEGRATION", ["run", "server/redis-connection.integration.ts", "--config", "vitest.integration.config.ts"]],
  ] as const)("sets only the explicit %s integration opt-in", (kind, flag, args) => {
    expect(runRecordedScript(`test:integration:${kind}`)).toEqual([{ command: "vitest", args: [...args], NODE_ENV: "test", [flag]: "1" }]);
  });
});

describe("R14 bundle and Windows Electron packaging contracts", () => {
  it("builds separate Node 22 ESM server and face worker bundles in the same directory", async () => {
    const build = vi.fn().mockResolvedValue({});
    await runServerBuild(build);
    expect(build.mock.calls.map(([options]) => options)).toEqual([
      { entryPoints: [path.join(root, "server/index.ts")], outdir: path.join(root, "dist"), platform: "node", target: "node22", format: "esm", bundle: true, packages: "external" },
      { entryPoints: [path.join(root, "server/attendance/face/worker.ts")], outfile: path.join(root, "dist/face-worker.js"), platform: "node", target: "node22", format: "esm", bundle: true, packages: "external" },
    ]);
  });

  it("propagates a server bundler failure rather than silently producing only the worker", async () => {
    const build = vi.fn().mockRejectedValue(new Error("synthetic bundler failure"));
    await expect(runServerBuild(build)).rejects.toThrow("synthetic bundler failure");
    expect(build).toHaveBeenCalledTimes(1);
  });

  it("keeps Vite client output beside the server and launches local tsx without a Windows .cmd shim", () => {
    const { config, spawn } = loadViteConfig();
    const resolved = config({ command: "build" });
    expect(resolved.build.outDir).toBe(path.join(root, "dist/public"));
    expect(spawn).not.toHaveBeenCalled();
    const dev = config({ command: "serve" });
    dev.plugins.find((plugin: { name: string }) => plugin.name === "api-plugin").configureServer({ middlewares: { use: vi.fn() } });
    expect(spawn).toHaveBeenCalledWith(process.execPath, [fileURLToPath(pathToFileURL(require.resolve("tsx/cli"))), path.join(root, "server/index.ts")], expect.objectContaining({ stdio: "inherit", env: expect.objectContaining({ PORT: "3001" }) }));
    expect(spawn.mock.calls[0][2]).not.toHaveProperty("shell", true);
  });

  it.each(["electron:build", "electron:build:dir"])("%s prepares the missing branded icon before packaging without publishing", name => {
    const script = manifest.scripts[name];
    expect(script).toContain("node scripts/create-icon.mjs && electron-builder --win");
    expect(script).toContain("--publish never");
    expect(script.indexOf("pnpm build")).toBeLessThan(script.indexOf("electron-builder"));
    expect(existsSync(path.join(root, "client/public/favicon-256.png"))).toBe(true);
  });

  it.each([false, true])("prepares the Electron icon and stops on conversion failure (%s)", async fails => {
    const icon = Buffer.from([0, 0, 1, 0]);
    const pngToIco = fails ? vi.fn().mockRejectedValue(new Error("synthetic conversion error")) : vi.fn().mockResolvedValue(icon);
    const fs = { existsSync: vi.fn().mockReturnValue(false), mkdirSync: vi.fn(), writeFileSync: vi.fn() };
    const process = { cwd: () => root, exit: vi.fn() };
    const console = { log: vi.fn(), error: vi.fn() };
    const source = read("scripts/create-icon.mjs").replace(/^import .*;\r?\n/gm, "");
    const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
    await new AsyncFunction("pngToIco", "fs", "path", "process", "console", source)(pngToIco, fs, path, process, console);
    expect(pngToIco).toHaveBeenCalledWith(path.join(root, "client/public/favicon-256.png"));
    expect(fs.mkdirSync).toHaveBeenCalledWith("build", { recursive: true });
    if (fails) {
      expect(process.exit).toHaveBeenCalledWith(1);
      expect(fs.writeFileSync).not.toHaveBeenCalled();
      expect(console.error).toHaveBeenCalled();
    } else {
      expect(fs.writeFileSync).toHaveBeenCalledWith(path.join(root, "build/icon.ico"), icon);
      expect(process.exit).not.toHaveBeenCalled();
    }
  });

  it("includes the generated icon and both bundles while retaining isolated CommonJS Electron entry points", () => {
    expect(manifest.build.files).toEqual(expect.arrayContaining(["dist/**/*", "electron/**/*", "build/icon.ico"]));
    expect(manifest.main).toBe("electron/main.cjs");
    expect(manifest.type).toBe("module");
    expect(read("electron/main.cjs")).toContain("nodeIntegration: false");
    expect(read("electron/main.cjs")).toContain("contextIsolation: true");
    expect(read("electron/main.cjs")).toContain("https://mustafa.manus.space");
  });
});
