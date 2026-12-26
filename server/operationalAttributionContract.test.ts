import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

const read = (relativePath: string) => fs.readFileSync(path.resolve(process.cwd(), relativePath), "utf8");

describe("operational employee attribution contract", () => {
  it("writes structured HR attribution for sales, maintenance, inventory, cash, and journal effects", () => {
    const sales = read("server/salesRouter.ts");
    const maintenance = read("server/maintenanceRouter.ts");
    const cash = read("server/cashRegisterRouter.ts");
    expect(sales).toContain("performedByEmployeeId: attribution.employeeId");
    expect(maintenance).toContain("completedByEmployeeId: attribution.employeeId");
    expect(maintenance).toContain("deliveredByEmployeeId: attribution.employeeId");
    expect(maintenance).toContain("performedByEmployeeId: attribution.employeeId");
    const posting = read("server/financePostingService.ts");
    for (const helper of ["addJournalEntry", "addCashTransaction"]) {
      const start = posting.indexOf(`async function ${helper}(`);
      expect(start).toBeGreaterThan(0);
      const body = posting.slice(start, posting.indexOf("\n}\n", start));
      expect(body).toContain("resolveOperationalAttribution(");
      expect(body).toContain("employeeId: attribution.employeeId");
      expect(cash).toMatch(new RegExp(`export \\{[^}]*\\b${helper}\\b[^}]*\\} from "\\./financePostingService"`));
    }
    expect(cash).toContain("openedByEmployeeId: attribution.employeeId");
    expect(cash).toContain("closedByEmployeeId: attribution.employeeId");
  });

  it("keeps voided sales out of performance while exposing maintenance, cash, journal, and attendance evidence", () => {
    const hr = read("server/hrRouter.ts");
    const ui = read("client/src/components/hr/HRPerformance.tsx");
    expect(hr).toContain('eq(schema.sales.status, "posted")');
    expect(hr).toContain("maintenance: maintenanceByEmployee");
    expect(hr).toContain("cash: cashByEmployee");
    expect(hr).toContain("journal: { entries:");
    expect(ui).toContain("row.maintenance.completed");
    expect(ui).toContain("row.cash.transactions");
    expect(ui).toContain("row.journal.entries");
  });
});
