import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const source = (path: string) => readFileSync(resolve(process.cwd(), path), "utf8");
const schema = source("drizzle/schema.ts");
const migration52 = source("drizzle/migrations/0052_zippy_wonder_man.sql");
const migration53 = source("drizzle/migrations/0053_misty_shocker.sql");
const migration54 = source("drizzle/migrations/0054_yummy_venom.sql");
const maintenanceRouter = source("server/maintenanceRouter.ts");
const warrantyRouter = source("server/warrantyRouter.ts");
const panel = source("client/src/components/maintenance/MaintenancePartsQaPanel.tsx");
const warrantiesPage = source("client/src/pages/Warranties.tsx");
const templates = source("client/src/utils/maintenanceInvoiceTemplates.ts");
const backup = source("server/scheduledBackup.ts");

describe("maintenance phase 9 contract", () => {
  it("persists part requests, reservations, deposits, refunds and immutable QA attempts", () => {
    expect(schema).toContain('mysqlTable("maintenance_part_requests"');
    expect(schema).toContain('reservedQuantity: int("reserved_quantity")');
    expect(schema).toContain('mysqlTable("maintenance_qa_inspections"');
    expect(migration52).toContain("maintenance_part_requests");
    expect(migration52).toContain("maintenance_qa_inspections");
    expect(migration54).toContain("deposit_refund_amount");
    expect(backup).toContain("maintenance_part_requests: schema.maintenancePartRequests");
    expect(backup).toContain("maintenance_qa_inspections: schema.maintenanceQaInspections");
  });

  it("uses row locks and net deposits for financial safety", () => {
    const depositSection = maintenanceRouter.slice(maintenanceRouter.indexOf("recordPartDeposit:"), maintenanceRouter.indexOf("qaList:"));
    expect(depositSection).toContain('.for("update")');
    expect(depositSection).toContain("maintenance_part_deposit_refund");
    expect(depositSection).toContain("depositRefundJournalEntryId");
    expect(maintenanceRouter).toContain("depositAmount} - ${schema.maintenancePartRequests.depositRefundAmount}");
    expect(panel).toContain("refundPartDeposit.useMutation");
    expect(panel).toContain("رد الوديعة كاملة");
  });

  it("blocks delivery until QA and preserves failed attempts", () => {
    expect(maintenanceRouter).toContain('status: "qa_pending"');
    expect(maintenanceRouter).toContain("maintenanceQaInspections");
    expect(maintenanceRouter).toContain("assertQaSeparation");
    expect(maintenanceRouter).toContain("لا يمكن تسليم الجهاز قبل اجتياز فحص الجودة النهائي");
    expect(panel).toContain("سجل المحاولات غير القابل للاستبدال");
  });

  it("keeps warranty replacement and refunds server-authoritative", () => {
    expect(migration53).toContain("resolution_inventory_id");
    expect(migration53).toContain("cash_transaction_id");
    expect(warrantyRouter).toContain('eq(schema.inventory.productType, "phone")');
    expect(warrantyRouter).toContain('sale.saleType !== "cash"');
    expect(warrantyRouter).toContain('referenceType: "warranty_claim"');
    expect(warrantiesPage).toContain("البيع الآجل أو الأقساط أو التوصيل يُسوّى من مسار إرجاع البيع");
  });

  it("offers source-backed estimate, QA, lifecycle and warranty documents with print CSP", () => {
    expect(maintenanceRouter).toContain("documentBundle:");
    expect(panel).toContain("generateMaintenanceLifecycleDocument");
    expect(templates).toContain("generateMaintenanceEstimateDocument");
    expect(templates).toContain("generateMaintenanceQaDocument");
    expect(templates).toContain("generateWarrantyResolutionDocument");
    expect(templates).toContain("Content-Security-Policy");
    expect(templates).not.toContain("ضمان الصيانة: 7 أيام");
  });
});
