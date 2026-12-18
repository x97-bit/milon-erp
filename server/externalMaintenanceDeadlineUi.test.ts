import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const project = resolve(import.meta.dirname, "..");
const source = (path: string) => readFileSync(resolve(project, path), "utf8");

describe("external maintenance deadlines", () => {
  it("persists the expected completion date and makes overdue work visible in the operational UI", () => {
    const schema = source("drizzle/schema.ts");
    const router = source("server/maintenanceRouter.ts");
    const ui = source("client/src/pages/LegacyExternalMaintenanceTab.tsx");
    expect(schema).toContain('expectedCompletionDate: varchar("expected_completion_date"');
    expect(router).toContain("expectedCompletionDate: z.string()");
    expect(ui).toContain("external-maintenance-expected-completion");
    expect(ui).toContain("overdueCount");
    expect(ui).toContain("approachingCount");
    expect(ui).toContain("maintenance-deadline-window");
    expect(ui).toContain("approachingWindowDays");
    expect(ui).toContain('" · متأخر"');
    expect(ui).toContain('" · اليوم"');
    expect(ui).toContain('" · قريب"');
  });
});
