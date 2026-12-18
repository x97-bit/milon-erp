import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (relativePath: string) => readFileSync(new URL(relativePath, import.meta.url), "utf8");

describe("sale cancellation reason contract", () => {
  it("requires a validated reason for individual and bulk invoice cancellation", () => {
    const source = read("./salesRouter.ts");
    expect(source).toContain('const saleVoidReasonSchema = z.string()');
    expect(source).toContain('.min(3, "يرجى كتابة سبب واضح للإلغاء لا يقل عن 3 أحرف")');
    expect(source).toContain('reason: saleVoidReasonSchema');
    expect(source).not.toContain('reason: "إلغاء من شاشة المبيعات"');
    expect(source).not.toContain('reason: "إلغاء جماعي من شاشة المبيعات"');
  });

  it("persists the reason in sale, inventory, cash, journal, and audit evidence", () => {
    const routerSource = read("./salesRouter.ts");
    const auditSource = read("./middleware/auditTrail.ts");
    expect(routerSource).toContain("voidReason: reason");
    expect(routerSource).toContain("إلغاء فاتورة #${sale.invoiceNumber}: ${reason}");
    expect((routerSource.match(/السبب: \$\{reason\}/g) || []).length).toBeGreaterThanOrEqual(2);
    expect(auditSource).toContain("reason: input?.reason");
  });

  it("uses one accessible responsive reason dialog for desktop, mobile, and bulk cancellation", () => {
    const dialogSource = read("../client/src/components/SaleVoidDialog.tsx");
    const tableSource = read("../client/src/components/SalesTable.tsx");
    const mobileSource = read("../client/src/components/MobileSaleCard.tsx");
    const pageSource = read("../client/src/pages/Home.tsx");
    expect(dialogSource).toContain("سبب الإلغاء");
    expect(dialogSource).toContain("SALE_VOID_REASON_PRESETS.map");
    expect(dialogSource).toContain("سبب آخر — كتابة يدوية");
    expect(dialogSource).toContain('role={error ? "alert" : undefined}');
    expect(dialogSource).toContain("isSubmitting");
    expect(dialogSource).toContain("maxLength={MAX_REASON_LENGTH}");
    expect(tableSource).toContain("<SaleVoidDialog");
    expect(mobileSource).toContain("<SaleVoidDialog");
    expect(pageSource).toContain("invoiceCount={selectedIds.length}");
  });
});
