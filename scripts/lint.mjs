#!/usr/bin/env node
/**
 * Dependency-free repository lint (no ESLint is installed; dependencies must not change).
 * Fails on mistakes that silently weaken the test suite or ship debugging leftovers:
 *   - focused tests (.only) that make CI skip every other test
 *   - `debugger` statements
 *   - unresolved merge-conflict markers
 *   - a real-SQL test file that hardwires a database name instead of using localTestDatabase()
 * Run: pnpm lint
 */
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SKIP = new Set(["node_modules", "dist", ".git", "release", "coverage", "auditrepro"]);
const EXT = /\.(ts|tsx|mjs|js)$/;
const rules = [
  { id: "no-focused-test", re: /\b(?:it|test|describe)\.only\s*\(/, files: /\.test\.tsx?$/ },
  { id: "no-debugger", re: /^\s*debugger\s*;?\s*$/m, files: EXT },
  { id: "no-conflict-marker", re: /^(?:<{7} |={7}$|>{7} )/m, files: EXT },
  { id: "no-hardwired-test-db", re: /["'`]mysql:\/\/[^"'`\s]+\/milon_[a-z0-9_]*_test["'`]/, files: /\.mysql\.test\.ts$/ },
];

async function* walk(dir) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (SKIP.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) yield* walk(full);
    else if (EXT.test(entry.name)) yield full;
  }
}

const problems = [];
let scanned = 0;
for await (const file of walk(root)) {
  scanned += 1;
  const text = await readFile(file, "utf8");
  for (const rule of rules) {
    if (!rule.files.test(file)) continue;
    const match = rule.re.exec(text);
    if (match) {
      const line = text.slice(0, match.index).split("\n").length;
      problems.push(`${path.relative(root, file)}:${line} ${rule.id}`);
    }
  }
}
if (problems.length) {
  console.error(problems.join("\n"));
  console.error(`\nlint: ${problems.length} problem(s) in ${scanned} files`);
  process.exit(1);
}
console.log(`lint: ok (${scanned} files, ${rules.length} rules)`);
