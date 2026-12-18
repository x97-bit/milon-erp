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
import { WorkspaceLocaleProvider } from "@/contexts/WorkspaceLocale";
import type { SalesEntry } from "@/types/sales";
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
            child.arguments[0] &&
            ts.isObjectLiteralExpression(child.arguments[0])
          )
            payloads[node.name.getText(file)] =
              child.arguments[0].properties.map(prop =>
                prop.getText(file).replace(/\s+/g, "")
              );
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
    expect(home).toContain("!isError && !isFetching && <SalesSummaryCards");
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
});
