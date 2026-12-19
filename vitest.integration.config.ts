import { defineConfig } from "vitest/config";
import path from "node:path";

type Environment = Record<string, string | undefined>;

/**
 * Blocks database-writing integration suites unless they receive an explicit,
 * non-production test database URL. Integration modules call this before they
 * dynamically load server/db.ts, so direct Vitest file invocation is guarded
 * too (not just the integration config).
 */
export function assertDatabaseIntegrationEnvironment(environment: Environment = process.env): string {
  if (environment.RUN_DB_INTEGRATION !== "1") {
    throw new Error("Database integration tests require RUN_DB_INTEGRATION=1.");
  }
  if (environment.NODE_ENV === "production") {
    throw new Error("Database integration tests are forbidden when NODE_ENV=production.");
  }

  const databaseUrl = environment.DATABASE_URL;
  if (!databaseUrl) {
    throw new Error("Database integration tests require an explicit DATABASE_URL for an isolated *_test database.");
  }

  let parsedDatabaseUrl: URL;
  try {
    parsedDatabaseUrl = new URL(databaseUrl);
  } catch {
    throw new Error("DATABASE_URL must be a valid MySQL connection URL for database integration tests.");
  }

  if (!/^mysql(?:2)?:$/.test(parsedDatabaseUrl.protocol)) {
    throw new Error("DATABASE_URL must use a MySQL connection URL for database integration tests.");
  }
  const databaseName = decodeURIComponent(parsedDatabaseUrl.pathname).replace(/^\/+|\/+$/g, "");
  if (!databaseName.endsWith("_test")) {
    throw new Error("DATABASE_URL must target a distinct database whose name ends in _test.");
  }
  if (/(^|[.-])(prod|production)([.-]|$)/i.test(parsedDatabaseUrl.hostname)) {
    throw new Error("DATABASE_URL must not target a production host for database integration tests.");
  }

  return databaseUrl;
}

export default defineConfig({
  test: {
    include: ["server/**/*.integration.ts"],
    globals: true,
    fileParallelism: false,
  },
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "client", "src"),
      "@shared": path.resolve(import.meta.dirname, "shared"),
    },
  },
});
