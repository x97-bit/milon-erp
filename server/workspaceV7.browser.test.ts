/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import ts from "typescript";
import { EditSalesForm } from "@/components/EditSalesForm";
import { ReceiptPlanReview } from "@/components/maintenance/ReceiptPlanReview";
import { SalesRegisterSummary1218 } from "@/components/sales/SalesRegisterSummary1218";
import { WorkspaceLocaleProvider } from "@/contexts/WorkspaceLocale";
import type { SalesEntry } from "@/types/sales";
import type { SalesRegisterSummary1218 as RegisterSummary } from "@shared/salesRegister1218";
import type {
  MaintenanceCustomerAccountDebtPaymentPlan,
  MaintenanceCustomerAccountSettlementPlan,
} from "@shared/maintenanceCustomerAccount";

const entry: SalesEntry = {
  id: "demo-v7-sale",
  invoiceNumber: "DEMO-V7-001",
  sellerName: "DEMO seller",
  customerName: "DEMO customer",
  item: "DEMO phone",
  color: "Silver",
  imei: "000000000000001",
  saleDate: "2026-11-21",
  priceDinar: 120000,
  priceUSD: 0,
  createdAt: new Date("2026-11-21T00:00:00Z"),
};
let root: Root | undefined;
let container: HTMLDivElement | undefined;
async function render(node: React.ReactNode, language: "ar" | "en" = "ar") {
  localStorage.setItem("milon-workspace-locale", language);
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () =>
    root!.render(createElement(WorkspaceLocaleProvider, null, node))
  );
}
function deferred() {
  let resolve!: () => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<void>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
beforeEach(() => {
  vi.stubGlobal("React", React);
  (
    globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.setPointerCapture ??= () => undefined;
  Element.prototype.releasePointerCapture ??= () => undefined;
});
afterEach(async () => {
  await act(async () => root?.unmount());
  container?.remove();
  root = undefined;
  container = undefined;
  localStorage.clear();
  vi.unstubAllGlobals();
});

describe("Workspace v7 awaited invoice editor", () => {
  it("links all eight labels, retains field order, and makes unposted prices and items read-only", async () => {
    await render(
      createElement(EditSalesForm, {
        entry,
        isOpen: true,
        onSave: vi.fn(),
        onClose: vi.fn(),
      })
    );
    const dialog = document.querySelector('[role="dialog"]')!;
    const inputs = [...dialog.querySelectorAll<HTMLInputElement>("input")];
    expect(inputs.map(input => input.id)).toEqual([
      "v7-sale-seller",
      "v7-sale-customer",
      "v7-sale-item",
      "v7-sale-color",
      "v7-sale-imei",
      "v7-sale-date",
      "v7-sale-iqd",
      "v7-sale-usd",
    ]);
    for (const input of inputs)
      expect(dialog.querySelector(`label[for="${input.id}"]`)).not.toBeNull();
    expect(
      inputs.filter(input => input.readOnly).map(input => input.id)
    ).toEqual([
      "v7-sale-item",
      "v7-sale-color",
      "v7-sale-imei",
      "v7-sale-iqd",
      "v7-sale-usd",
    ]);
    expect(dialog.getAttribute("dir")).toBe("rtl");
    expect(dialog.querySelector<HTMLInputElement>("#v7-sale-iqd")?.value).toBe(
      "120,000"
    );
  });
  it("blocks duplicate submit and Escape while saving; rejected save preserves values and a persistent error", async () => {
    const pending = deferred();
    const save = vi.fn(() => pending.promise);
    const close = vi.fn();
    await render(
      createElement(EditSalesForm, {
        entry,
        isOpen: true,
        onSave: save,
        onClose: close,
      }),
      "en"
    );
    const form = document.querySelector("form")!;
    await act(async () => {
      form.dispatchEvent(
        new Event("submit", { bubbles: true, cancelable: true })
      );
      form.dispatchEvent(
        new Event("submit", { bubbles: true, cancelable: true })
      );
    });
    expect(save).toHaveBeenCalledTimes(1);
    expect(form.getAttribute("aria-busy")).toBe("true");
    expect(
      document.querySelector<HTMLButtonElement>('button[type="submit"]')
        ?.disabled
    ).toBe(true);
    await act(async () =>
      document.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Escape",
          bubbles: true,
          cancelable: true,
        })
      )
    );
    expect(close).not.toHaveBeenCalled();
    await act(async () => pending.reject(new Error("DEMO write rejected")));
    expect(document.querySelector('[role="alert"]')?.textContent).toBe(
      "DEMO write rejected"
    );
    expect(
      document.querySelector<HTMLInputElement>("#v7-sale-customer")?.value
    ).toBe(entry.customerName);
    expect(
      document.querySelector<HTMLInputElement>("#v7-sale-iqd")?.value
    ).toBe("120,000");
    expect(form.getAttribute("aria-busy")).toBe("false");
    expect(
      document.querySelector<HTMLButtonElement>('button[type="submit"]')
        ?.disabled
    ).toBe(false);
    expect(close).not.toHaveBeenCalled();
  });
  it("uses English labels and keeps IME Escape in the existing Dialog composition guard", async () => {
    const close = vi.fn();
    await render(
      createElement(EditSalesForm, {
        entry,
        isOpen: true,
        onSave: vi.fn(),
        onClose: close,
      }),
      "en"
    );
    expect(document.querySelector('[role="dialog"]')?.getAttribute("dir")).toBe(
      "ltr"
    );
    expect(document.body.textContent).toContain("Edit invoice details");
    const event = new KeyboardEvent("keydown", {
      key: "Escape",
      isComposing: true,
      bubbles: true,
      cancelable: true,
    });
    await act(async () => document.dispatchEvent(event));
    expect(close).not.toHaveBeenCalled();
  });
});

describe("Workspace v7 server plan presentation", () => {
  const key = { kind: "phone" as const, normalizedPhone: "9647700000000" };
  const review = { required: false, reasons: [] };
  it("renders every server allocation even beyond loaded device identities, without replacing total or mutating the plan", async () => {
    const plan: MaintenanceCustomerAccountSettlementPlan = {
      customerKey: key,
      selectionMode: "all_remaining",
      paymentMethod: "cash",
      existingDebtId: null,
      maintenanceIds: ["loaded", "other-page"],
      allocations: [
        { maintenanceId: "loaded", amountIqd: 55000, debtId: null },
        { maintenanceId: "other-page", amountIqd: 70000, debtId: null },
      ],
      totalIqd: 125000,
      review,
    };
    const before = JSON.stringify(plan);
    await render(createElement(ReceiptPlanReview, { plan }));
    expect(container!.querySelectorAll("li")).toHaveLength(2);
    expect(container!.textContent).toContain("other-page");
    expect(container!.textContent).toContain("55,000");
    expect(container!.textContent).toContain("70,000");
    expect(JSON.stringify(plan)).toBe(before);
  });
  it("identifies account-level allocation as aggregate, never as a device paid in full", async () => {
    const plan: MaintenanceCustomerAccountDebtPaymentPlan = {
      customerKey: key,
      selectionMode: "selected",
      paymentMethod: "transfer",
      allocations: [
        { target: "debt_account", debtId: "DEMO-aggregate", amountIqd: 45000 },
        {
          target: "repair",
          maintenanceId: "DEMO-repair",
          debtId: "DEMO-debt",
          amountIqd: 5000,
        },
      ],
      totalIqd: 50000,
      review,
    };
    await render(createElement(ReceiptPlanReview, { plan }), "en");
    expect(
      container!.querySelector('[data-allocation-target="debt_account"]')
        ?.textContent
    ).toContain("without a per-device split");
    expect(
      container!.querySelectorAll('[data-allocation-target="repair"]')
    ).toHaveLength(1);
    expect(container!.textContent).toContain("DEMO-aggregate");
  });
});

describe("Workspace v7 source contracts", () => {
  it("awaited and legacy sales update use exactly the same original fields and defaults", () => {
    const source = readFileSync(
      resolve(process.cwd(), "client/src/hooks/useSalesStore.ts"),
      "utf8"
    );
    const file = ts.createSourceFile(
      "store.ts",
      source,
      ts.ScriptTarget.Latest,
      true
    );
    expect(source).toContain('from "./v5containerSalesModel"');
    const model = ts.createSourceFile('model.ts', readFileSync(resolve(process.cwd(),'client/src/hooks/v5containerSalesModel.ts'),'utf8'), ts.ScriptTarget.Latest, true);
    const build = model.statements.find(n=>ts.isFunctionDeclaration(n) && n.name?.text==='buildSalesUpdatePayload') as ts.FunctionDeclaration;
    expect(build.body!.statements).toHaveLength(1);
    const output = (build.body!.statements[0] as ts.ReturnStatement).expression as ts.ObjectLiteralExpression;
    expect(ts.isObjectLiteralExpression(output)).toBe(true);
    const fields = output.properties.map(p=>p.getText(model).replace(/\s+/g,''));
    expect(fields).toEqual(['id','sellerName:data.sellerName','customerName:data.customerName','customerPhone:data.customerPhone','saleDate:data.saleDate','warrantyPeriod:data.warrantyPeriod','warrantyDays:data.warrantyDays||0','warrantyNotes:data.warrantyNotes']);
    const payloads: Record<string, string[]> = {};
    const visit = (node: ts.Node) => {
      if (
        ts.isVariableDeclaration(node) &&
        ["updateEntry", "updateEntryAsync"].includes(node.name.getText(file))
      ) {
        const capture = (child: ts.Node) => {
          if (
            ts.isCallExpression(child) &&
            ts.isPropertyAccessExpression(child.expression) &&
            ["mutate", "mutateAsync"].includes(child.expression.name.text) &&
            child.arguments[0]
          ) {
            const key = node.name.getText(file);
            expect(payloads[key]).toBeUndefined();
            expect(child.expression.getText(file)).toBe(key==='updateEntry'?'updateMutation.mutate':'updateMutation.mutateAsync');
            expect(child.arguments).toHaveLength(1);
            expect(child.arguments[0].getText(file)).toBe('buildSalesUpdatePayload(id, data)');
            payloads[key] = [...fields];
          }
          ts.forEachChild(child, capture);
        };
        capture(node);
      }
      ts.forEachChild(node, visit);
    };
    visit(file);
    expect(payloads.updateEntryAsync).toEqual(payloads.updateEntry);
    expect(payloads.updateEntryAsync).toHaveLength(8);
    expect(payloads.updateEntryAsync).not.toEqual([]);
  });
  it("success follows awaited update, review hides stale values, and new tokens are screen-local", () => {
    const home = readFileSync(
      resolve(process.cwd(), "client/src/pages/Home.tsx"),
      "utf8"
    );
    const css = readFileSync(
      resolve(process.cwd(), "client/src/styles/workspace-v7.css"),
      "utf8"
    );
    const plan = readFileSync(
      resolve(
        process.cwd(),
        "client/src/components/maintenance/ReceiptPlanReview.tsx"
      ),
      "utf8"
    );
    expect(home).toMatch(
      /await updateEntryAsync\(id, data\);\s*setEditingEntry\(null\);\s*toast.success/
    );
    expect(home).toContain('registerView === "active" && !salesDateInvalid && !isError && !isFetching && summary && <SalesRegisterSummary1218 summary={summary} />');
    expect(home).not.toContain("if ((isLoading || isFetching)");
    expect(css).toMatch(/^\/\*[^]*?@media screen/);
    expect(css).not.toMatch(/@media print|body\.|html\.|\.preview-/);
    expect(css).toContain("--maintenance-surface: var(--v7-surface)");
    expect(css).toContain("--maintenance-line: var(--v7-line)");
    expect(css).toContain("--maintenance-ink: var(--v7-ink)");
    expect(css).toContain("var(--v7-success) 12%, var(--v7-surface)");
    expect(css).toContain("var(--v7-warning) 12%, var(--v7-surface)");
    expect(plan).not.toMatch(/\.reduce\(|mutate|useMutation|useQuery/);
  });
  it("executes the real summary and review JSX guards: stale/error reads never expose invoice amounts or selected review", async () => {
    const home = readFileSync(resolve(process.cwd(), "client/src/pages/Home.tsx"), "utf8");
    const file = ts.createSourceFile("Home.tsx", home, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    let summaryExpression: ts.JsxExpression | undefined, reviewExpression: ts.JsxExpression | undefined;
    const visit = (node: ts.Node) => {
      if (ts.isJsxSelfClosingElement(node) && node.tagName.getText(file) === "SalesRegisterSummary1218") {
        let parent: ts.Node = node;
        while (parent.parent && !ts.isJsxExpression(parent)) parent = parent.parent;
        if (ts.isJsxExpression(parent)) summaryExpression = parent;
      }
      if (ts.isJsxElement(node) && node.openingElement.tagName.getText(file) === "aside" && node.openingElement.getText(file).includes('aria-labelledby="pearl-sales-review-title"')) {
        let parent: ts.Node = node;
        while (parent.parent && !ts.isJsxExpression(parent)) parent = parent.parent;
        if (ts.isJsxExpression(parent)) reviewExpression = parent;
      }
      ts.forEachChild(node, visit);
    };
    visit(file);
    expect(summaryExpression?.expression).toBeDefined();
    expect(reviewExpression?.expression).toBeDefined();
    const summaryCode = summaryExpression!.expression!.getText(file);
    const review = reviewExpression!.expression!;
    expect(ts.isBinaryExpression(review) && review.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken).toBe(true);
    if (!ts.isBinaryExpression(review)) throw new Error("Review guard missing");
    // Transpile the real summary expression, not a test copy of its condition.
    // For review only replace the large presentation subtree with a marker;
    // execute its unmodified left-hand condition from the source AST.
    const compiled = ts.transpileModule(`return (${summaryCode});`, { compilerOptions: { jsx: ts.JsxEmit.React, target: ts.ScriptTarget.ES2022 } }).outputText;
    const summaryNode = new Function("React", "SalesRegisterSummary1218", "registerView", "salesDateInvalid", "isError", "isFetching", "summary", compiled);
    const reviewVisible = new Function("registerView", "isError", "isFetching", "reviewedEntry", `return Boolean(${review.left.getText(file)});`);
    const summary: RegisterSummary = {
      scope: "matching_invoices", amountBasis: "recorded_invoice_value", quantityBasis: "remaining_invoice_units", customerIdentityBasis: "linked_customer_profile_id",
      totalSales: 18, totalDinar: 987654, totalUSD: 0, uniqueCustomers: 7, guestInvoiceCount: 3, unlinkedInvoiceCount: 2, uniqueSellers: 4, totalDevicesSold: 21,
    };
    const before = JSON.stringify(summary);
    await render(null, "en");
    for (const view of ["active", "cancelled"]) for (const invalid of [false, true]) for (const error of [false, true]) for (const fetching of [false, true]) for (const data of [summary, null]) {
      const node = summaryNode(React, SalesRegisterSummary1218, view, invalid, error, fetching, data);
      await act(async () => root!.render(createElement(WorkspaceLocaleProvider, null, node)));
      const visible = view === "active" && !invalid && !error && !fetching && !!data;
      expect(container!.querySelector(".sales-summary") !== null).toBe(visible);
      expect(container!.textContent!.includes("987,654")).toBe(visible);
      if (visible) {
        expect(container!.querySelectorAll(".sales-summary-card")).toHaveLength(4);
        expect(container!.textContent).toContain("not cash collected or net of returns");
        expect(container!.querySelector("[data-guest-invoice-count]")?.textContent).toContain("3");
      }
      for (const selected of [entry, null]) expect(reviewVisible(view, error, fetching, selected)).toBe(view === "active" && !error && !fetching && !!selected);
    }
    expect(JSON.stringify(summary)).toBe(before);
  });
});
