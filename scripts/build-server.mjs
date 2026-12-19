import { build } from "esbuild";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

await build({
  entryPoints: [path.join(root, "server/index.ts")],
  outdir: path.join(root, "dist"),
  platform: "node",
  target: "node22",
  format: "esm",
  bundle: true,
  packages: "external",
});

// Smart attendance face worker (worker_threads): dist/face-worker.js next to dist/index.js.
await build({
  entryPoints: [path.join(root, "server/attendance/face/worker.ts")],
  outfile: path.join(root, "dist/face-worker.js"),
  platform: "node",
  target: "node22",
  format: "esm",
  bundle: true,
  packages: "external",
});
