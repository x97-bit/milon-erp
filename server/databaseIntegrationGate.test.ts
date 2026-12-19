import { describe, expect, it } from "vitest";
import defaultVitestConfig from "../vitest.config";
import { assertDatabaseIntegrationEnvironment } from "../vitest.integration.config";

const safeEnvironment = {
  RUN_DB_INTEGRATION: "1",
  NODE_ENV: "test",
  DATABASE_URL: "mysql://test:test@localhost/milon_test",
};

describe("database integration gate", () => {
  it("keeps database integration suites out of the default test configuration", () => {
    expect(defaultVitestConfig.test?.include).toContain("server/**/*.test.ts");
    expect(defaultVitestConfig.test?.exclude).toContain("server/**/*.integration.ts");
  });

  it("accepts only an explicit non-production MySQL test database", () => {
    expect(assertDatabaseIntegrationEnvironment(safeEnvironment)).toBe(safeEnvironment.DATABASE_URL);
  });

  it.each([
    [{ ...safeEnvironment, RUN_DB_INTEGRATION: undefined }, "RUN_DB_INTEGRATION=1"],
    [{ ...safeEnvironment, DATABASE_URL: undefined }, "explicit DATABASE_URL"],
    [{ ...safeEnvironment, DATABASE_URL: "mysql://test:test@localhost/milon" }, "ends in _test"],
    [{ ...safeEnvironment, DATABASE_URL: "postgres://test:test@localhost/milon_test" }, "MySQL connection URL"],
    [{ ...safeEnvironment, NODE_ENV: "production" }, "NODE_ENV=production"],
    [{ ...safeEnvironment, DATABASE_URL: "mysql://test:test@db-production.example/milon_test" }, "production host"],
  ])("rejects unsafe database integration environment %#", (environment, expectedMessage) => {
    expect(() => assertDatabaseIntegrationEnvironment(environment)).toThrow(expectedMessage);
  });
});
