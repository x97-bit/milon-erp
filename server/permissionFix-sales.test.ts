import { containsCode } from "./fixtures/sourceSyntaxContains";
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const read = (relativePath: string) =>
  readFileSync(resolve(process.cwd(), relativePath), "utf8");
const homeSource = read("client/src/pages/Home.tsx");
const salesTableSource = read("client/src/components/SalesTable.tsx");
const salesFormSource = read("client/src/components/SalesForm.tsx") + read("client/src/hooks/v4containerSaleSubmission.ts");
const salesRouterSource = read("server/salesRouter.ts");
const returnsRouterSource = read("server/returnsRouter.ts");

describe("sales permission UI contract", () => {
  it("keeps a sales viewer able to open and print invoices but omits sale mutation controls", () => {
    expect(containsCode(salesTableSource, "{onPrintInvoice && ("), "{onPrintInvoice && (").toBe(true);
    expect(containsCode(salesTableSource, '{canEditSale && entry.status !== "voided"'), '{canEditSale && entry.status !== "voided"').toBe(true);
    expect(containsCode(salesTableSource, '{canDeleteSale && entry.status !== "voided"'), '{canDeleteSale && entry.status !== "voided"').toBe(true);
    expect(containsCode(salesTableSource, '{canReturnOrExchange && entry.status !== "voided"'), '{canReturnOrExchange && entry.status !== "voided"').toBe(true);
    expect(containsCode(homeSource, "onSelectionChange={canDeleteSale ? setSelectedIds : undefined}"), "onSelectionChange={canDeleteSale ? setSelectedIds : undefined}").toBe(true);
  });

  it("maps each sensitive sales callback to its existing server capability and guards it before mutation", () => {
    expect(containsCode(homeSource, "const canEditSale = isAdmin || (!permissionsLoading && permissions.salesEdit);"), "const canEditSale = isAdmin || (!permissionsLoading && permissions.salesEdit);").toBe(true);
    expect(containsCode(homeSource, "const canDeleteSale = isAdmin || (!permissionsLoading && permissions.salesDelete);"), "const canDeleteSale = isAdmin || (!permissionsLoading && permissions.salesDelete);").toBe(true);
    expect(containsCode(homeSource, "const canReturnOrExchange = isAdmin || (!permissionsLoading && permissions.returnsManage && permissions.salesEdit);"), "const canReturnOrExchange = isAdmin || (!permissionsLoading && permissions.returnsManage && permissions.salesEdit);").toBe(true);
    expect(containsCode(homeSource, "if (!canDeleteSale) {"), "if (!canDeleteSale) {").toBe(true);
    expect(containsCode(homeSource, "if (!canEditSale) {"), "if (!canEditSale) {").toBe(true);
    expect(containsCode(homeSource, "if (!canReturnOrExchange) {"), "if (!canReturnOrExchange) {").toBe(true);
    expect(containsCode(salesRouterSource, 'update: protectedProcedure.use(requirePermission("salesEdit"))'), 'update: protectedProcedure.use(requirePermission("salesEdit"))').toBe(true);
    expect(containsCode(salesRouterSource, 'updateItem: protectedProcedure.use(requirePermission("salesEdit"))'), 'updateItem: protectedProcedure.use(requirePermission("salesEdit"))').toBe(true);
    expect(containsCode(salesRouterSource, 'delete: protectedProcedure.use(requirePermission("salesDelete"))'), 'delete: protectedProcedure.use(requirePermission("salesDelete"))').toBe(true);
    expect(containsCode(salesRouterSource, 'deleteItem: protectedProcedure.use(requirePermission("salesDelete"))'), 'deleteItem: protectedProcedure.use(requirePermission("salesDelete"))').toBe(true);
    expect(containsCode(salesRouterSource, 'bulkDelete: protectedProcedure.use(requirePermission("salesDelete"))'), 'bulkDelete: protectedProcedure.use(requirePermission("salesDelete"))').toBe(true);
    expect(containsCode(returnsRouterSource, 'create: protectedProcedure.use(requirePermission("returnsManage"))'), 'create: protectedProcedure.use(requirePermission("returnsManage"))').toBe(true);
    expect(containsCode(returnsRouterSource, 'create: protectedProcedure.use(requirePermission("salesEdit"))'), 'create: protectedProcedure.use(requirePermission("salesEdit"))').toBe(true);
  });

  it("requires salesAdd for the sales-view-routed POS and preserves the in-callback keyboard guard", () => {
    expect(containsCode(salesFormSource, "const canAddSale = canChooseSaleDate || (!permissionsLoading && permissions.salesAdd);"), "const canAddSale = canChooseSaleDate || (!permissionsLoading && permissions.salesAdd);").toBe(true);
    const submitSale = salesFormSource
      .split("const submitSale = async")[1]
      .split("// ── Keyboard")[0];
    expect(containsCode(submitSale, "if (!canAddSale) {"), "if (!canAddSale) {").toBe(true);
    expect(containsCode(read("client/src/hooks/v4containerSaleSubmission.ts"), "await onSubmit(formData, inventoryIds);"), "await onSubmit(formData, inventoryIds);").toBe(true);
    expect(containsCode(salesFormSource, "if (!canAddSale) {"), "if (!canAddSale) {").toBe(true);
    expect(containsCode(salesRouterSource, 'create: protectedProcedure.use(requirePermission("salesAdd"))'), 'create: protectedProcedure.use(requirePermission("salesAdd"))').toBe(true);
  });

  it("keeps owner access intact through the existing admin-role permission path", () => {
    expect(containsCode(homeSource, "const canAddSale = isAdmin || (!permissionsLoading && permissions.salesAdd);"), "const canAddSale = isAdmin || (!permissionsLoading && permissions.salesAdd);").toBe(true);
    expect(containsCode(homeSource, "const canEditSale = isAdmin || (!permissionsLoading && permissions.salesEdit);"), "const canEditSale = isAdmin || (!permissionsLoading && permissions.salesEdit);").toBe(true);
    expect(containsCode(homeSource, "const canDeleteSale = isAdmin || (!permissionsLoading && permissions.salesDelete);"), "const canDeleteSale = isAdmin || (!permissionsLoading && permissions.salesDelete);").toBe(true);
    expect(containsCode(salesFormSource, "const canAddSale = canChooseSaleDate || (!permissionsLoading && permissions.salesAdd);"), "const canAddSale = canChooseSaleDate || (!permissionsLoading && permissions.salesAdd);").toBe(true);
  });
});
