import { defineConfig } from "vitest/config";
import path from "node:path";
const root = process.cwd();
export default defineConfig({
  root,
  test: { include: ["client/src/components/debts/DebtAging*.test.tsx"], environment: "node" },
  resolve: { alias: { "@": path.join(root, "client/src"), "@shared": path.join(root, "shared") } },
});
