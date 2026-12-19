import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const manifests = [
  path.join(root, "docs/vendor/boosthis/web/BOOSTHIS_CHECKSUMS.txt"),
  path.join(root, "docs/vendor/boosthis/node/BOOSTHIS_CHECKSUMS.txt"),
];

let checked = 0;
for (const manifestPath of manifests) {
  const docsDir = path.dirname(manifestPath);
  const rows = readFileSync(manifestPath, "utf8")
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(Boolean);

  for (const row of rows) {
    const match = row.match(/^([a-f0-9]{64})\s+\*?(.+)$/i);
    if (!match) throw new Error(`Invalid Boosthis manifest row: ${row}`);
    const [, expected, relativePath] = match;
    const target = relativePath.startsWith("lib/")
      ? path.join(root, relativePath)
      : path.join(docsDir, relativePath);
    const actual = createHash("sha256")
      .update(readFileSync(target))
      .digest("hex");
    if (actual !== expected.toLowerCase()) {
      throw new Error(`Boosthis integrity mismatch: ${relativePath}`);
    }
    checked += 1;
  }
}

console.log(`Boosthis kit integrity verified (${checked} files).`);
