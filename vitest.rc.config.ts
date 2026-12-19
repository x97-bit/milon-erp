import { defineConfig } from "vitest/config";
import integration from "./vitest.integration.config";

// Explicit opt-in for the local-only reconciliation lab. Keep the ordinary
// DB/Redis integration commands independent of this stricter target contract.
export default defineConfig({
  ...integration,
  test: {
    ...integration.test,
    include: ["server/rcFinance.lab.ts"],
    testTimeout: 30000,
  },
});
