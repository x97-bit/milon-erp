import { containsCode } from "./fixtures/sourceSyntaxContains";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const source = readFileSync(resolve(process.cwd(), "client/src/pages/Delivery.tsx"), "utf8");

describe("delivery financial cache invalidation", () => {
  it("invalidates every delivery and money-dependent typed tRPC query after a server-confirmed write", () => {
    expect(containsCode(source, "const utils = trpc.useUtils();"), "const utils = trpc.useUtils();").toBe(true);
    for (const invalidation of [
      "utils.delivery.listCompanies.invalidate()",
      "utils.delivery.stats.invalidate()",
      "utils.delivery.listTransactions.invalidate()",
      "utils.cashRegister.activeSession.invalidate()",
      "utils.cashRegister.transactions.invalidate()",
      "utils.cashRegister.history.invalidate()",
      "utils.cashRegister.dailySummary.invalidate()",
      "utils.cashRegister.journal.invalidate()",
      "utils.accounting.overview.invalidate()",
      "utils.accounting.reports.invalidate()",
      "utils.accounting.profitAndLoss.invalidate()",
      "utils.accounting.cashFlow.invalidate()",
      "utils.accounting.receivables.invalidate()",
      "utils.accounting.statements.invalidate()",
      "utils.accounting.decisionToday.invalidate()",
    ]) {
      expect(containsCode(source, invalidation), invalidation).toBe(true);
    }

    expect(source).toMatch(/createCompany\.useMutation\(\{\s*onSuccess: async \(\) => \{\s*await invalidateDeliveryFinancialQueries\(\);/);
    expect(source).toMatch(/recordSettlement\.useMutation\(\{\s*onSuccess: async \(result, variables\) => \{\s*await invalidateDeliveryFinancialQueries\(\);/);
  });

  it("keeps company creation and settlement server-authoritative and operable", () => {
    expect(containsCode(source, "await createCompany.mutateAsync(companyForm);"), "await createCompany.mutateAsync(companyForm);").toBe(true);
    expect(containsCode(source, "await recordSettlement.mutateAsync({ companyId: selectedCompanyId, ...settlementForm });"), "await recordSettlement.mutateAsync({ companyId: selectedCompanyId, ...settlementForm });").toBe(true);
    expect(source).not.toContain("setCompanies(");
    expect(source).not.toContain("setStats(");
    expect(containsCode(source, "onClick={handleAddCompany}"), "onClick={handleAddCompany}").toBe(true);
    expect(containsCode(source, "onClick={handleSettlement}"), "onClick={handleSettlement}").toBe(true);
    expect(containsCode(source, "disabled={createCompany.isPending}"), "disabled={createCompany.isPending}").toBe(true);
    expect(containsCode(source, "disabled={recordSettlement.isPending"), "disabled={recordSettlement.isPending").toBe(true);
  });
});
