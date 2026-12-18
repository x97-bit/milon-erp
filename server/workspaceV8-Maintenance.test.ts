/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import ts from "typescript";

const state = vi.hoisted(() => ({
  analytics: {
    data: undefined,
    isLoading: false,
    isFetching: false,
    error: new Error("Synthetic read rejected"),
    refetch: vi.fn(),
  } as any,
  overview: {
    data: {
      appointments: [],
      businessOptions: [],
      agreementOptions: [],
      templateOptions: [],
    },
    isLoading: false,
    error: null,
    refetch: vi.fn(),
  } as any,
  admin: {
    data: undefined,
    isLoading: true,
    error: null,
    refetch: vi.fn(),
  } as any,
  mutationPayload: undefined as any,
  pendingPromise: undefined as Promise<any> | undefined,
  query: vi.fn(),
  success: vi.fn(),
  error: vi.fn(),
}));
vi.mock("sonner", () => ({
  toast: { success: state.success, error: state.error },
}));
vi.mock("@/hooks/usePermissions", () => ({
  usePermissions: () => ({
    permissions: { maintenanceReceive: true },
    isAdmin: true,
  }),
}));
vi.mock("@/lib/trpc", async () => {
  const { useState } = await import("react");
  const settled = {
    data: [],
    isLoading: false,
    isFetching: false,
    error: null,
    refetch: vi.fn(),
  };
  const mutation = {
    useMutation: (options: any) => {
      const [isPending, setPending] = useState(false);
      return {
        isPending,
        mutate: (payload: unknown) => {
          state.mutationPayload = payload;
          setPending(true);
          (
            state.pendingPromise ??
            Promise.resolve({ appointmentNumber: "SYNTHETIC-1" })
          ).then(
            async result => {
              await options.onSuccess?.(result);
              setPending(false);
            },
            error => {
              options.onError?.(error);
              setPending(false);
            }
          );
        },
      };
    },
  };
  const enterprise = Object.fromEntries(
    [
      "createAppointment",
      "transitionAppointment",
      "convertAppointment",
      "createBusinessAccount",
      "createAgreementVersion",
      "activateAgreement",
      "createWorkflowVersion",
      "activateWorkflow",
      "createTransferPackage",
      "transitionTransfer",
    ].map(key => [key, mutation])
  );
  return {
    trpc: {
      useUtils: () => ({
        maintenanceEnterprise: {
          overview: { invalidate: vi.fn().mockResolvedValue(undefined) },
          adminOverview: { invalidate: vi.fn().mockResolvedValue(undefined) },
        },
        externalMaintenance: {
          list: { invalidate: vi.fn().mockResolvedValue(undefined) },
        },
      }),
      maintenanceAnalytics: {
        dashboard: {
          useQuery: (range: unknown, options: unknown) => {
            state.query(range, options);
            return state.analytics;
          },
        },
      },
      maintenanceEnterprise: {
        ...enterprise,
        overview: { useQuery: () => state.overview },
        adminOverview: { useQuery: () => state.admin },
        branchCandidates: { useQuery: () => settled },
        previewTransfer: { useQuery: () => settled },
      },
      hr: { employees: { list: { useQuery: () => settled } } },
      externalMaintenance: {
        list: { useQuery: () => ({ ...settled, data: { records: [] } }) },
      },
    },
  };
});
import { MaintenanceAnalyticsPanel } from "@/components/maintenance/MaintenanceAnalyticsPanel";
import { MaintenanceEnterprisePanel } from "@/components/maintenance/MaintenanceEnterprisePanel";
import { WorkspaceLocaleProvider } from "@/contexts/WorkspaceLocale";
import { gitShowOrNull } from "./testSupport/gitBaseline";
// Approved v7 reference; comparison is skipped (visibly) when the historical commit is not reachable.
const V8_BASELINE = gitShowOrNull(process.cwd(), "83f6de6576edba0a8b22820886f2b3891b8feb22", "client/src/components/maintenance/MaintenanceEnterprisePanel.tsx");

let root: Root | undefined;
let container: HTMLDivElement | undefined;
async function render(component: React.ComponentType) {
  if (!container) {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  }
  await act(async () =>
    root!.render(
      createElement(WorkspaceLocaleProvider, null, createElement(component))
    )
  );
}
function button(label: string) {
  return [...document.querySelectorAll("button")].find(
    node => node.textContent?.trim() === label
  )!;
}
async function click(label: string) {
  await act(async () => button(label).click());
}
async function input(id: string, value: string) {
  const field = document.getElementById(id) as
    HTMLInputElement | HTMLTextAreaElement;
  const prototype =
    field instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype;
  await act(async () => {
    Object.getOwnPropertyDescriptor(prototype, "value")!.set!.call(
      field,
      value
    );
    field.dispatchEvent(new Event("input", { bubbles: true }));
    field.dispatchEvent(new Event("change", { bubbles: true }));
  });
}
function deferred() {
  let resolve!: (value: any) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise((yes, no) => {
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
  localStorage.setItem("milon-workspace-locale", "en");
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.setPointerCapture ??= () => undefined;
  Element.prototype.releasePointerCapture ??= () => undefined;
  Element.prototype.scrollIntoView ??= () => undefined;
  vi.clearAllMocks();
  state.analytics = {
    data: undefined,
    isLoading: false,
    isFetching: false,
    error: new Error("Synthetic read rejected"),
    refetch: vi.fn(),
  };
  state.admin = {
    data: undefined,
    isLoading: true,
    error: null,
    refetch: vi.fn(),
  };
  state.pendingPromise = undefined;
  state.mutationPayload = undefined;
});
afterEach(async () => {
  await act(async () => root?.unmount());
  container?.remove();
  root = undefined;
  container = undefined;
  localStorage.clear();
  vi.unstubAllGlobals();
});

describe("Maintenance v8 presentation and protected request contracts", () => {
  it("keeps date drafts and the toolbar mounted during rejection and loading, retaining the exact query gate", async () => {
    await render(MaintenanceAnalyticsPanel);
    expect(button("Custom range")).toBeTruthy();
    expect(document.querySelector('[role="alert"]')?.textContent).toContain(
      "Synthetic read rejected"
    );
    await click("Custom range");
    const start = document.getElementById("maintenance-analytics-start")!;
    await input("maintenance-analytics-start", "2026-11-01");
    await input("maintenance-analytics-end", "2026-11-20");
    expect(state.query).toHaveBeenLastCalledWith(
      { startDate: "2026-11-01", endDate: "2026-11-20" },
      { enabled: true, staleTime: 60_000 }
    );
    state.analytics = {
      ...state.analytics,
      isLoading: true,
      isFetching: true,
      error: null,
    };
    await render(MaintenanceAnalyticsPanel);
    expect(document.getElementById("maintenance-analytics-start")).toBe(start);
    expect((start as HTMLInputElement).value).toBe("2026-11-01");
    expect(button("Custom range").getAttribute("aria-pressed")).toBe("true");
    await input("maintenance-analytics-end", "2026-10-01");
    expect(start.getAttribute("aria-invalid")).toBe("true");
    expect(start.getAttribute("aria-describedby")).toBe(
      "maintenance-analytics-range-error"
    );
    expect(state.query).toHaveBeenLastCalledWith(
      { startDate: "2026-11-01", endDate: "2026-10-01" },
      { enabled: false, staleTime: 60_000 }
    );
  });

  it("labels all appointment controls, waits for the existing request, and preserves its draft on rejection", async () => {
    const request = deferred();
    state.pendingPromise = request.promise;
    await render(MaintenanceEnterprisePanel);
    await click("New appointment");
    const dialog = document.querySelector('[role="dialog"]')!;
    expect(dialog.getAttribute("dir")).toBe("ltr");
    const fields = [
      ...dialog.querySelectorAll("input, textarea, [role=combobox]"),
    ];
    expect(fields).toHaveLength(10);
    fields.forEach(field => {
      const label = [...dialog.querySelectorAll("label")].find(
        node => node.htmlFor === field.id
      )!;
      expect(label).toBeTruthy();
      if (field.getAttribute("role") === "combobox")
        expect(field.getAttribute("aria-labelledby")).toBe(label.id);
    });
    await input("appointment-customer", "Synthetic customer");
    await input("appointment-phone", "07700000000");
    await input("appointment-device", "Synthetic device");
    await input("appointment-start", "2026-11-21T10:30");
    await input("appointment-issue", "Synthetic issue");
    await click("Save appointment");
    expect(state.mutationPayload).toEqual({
      customerName: "Synthetic customer",
      customerPhone: "07700000000",
      deviceModel: "Synthetic device",
      issueSummary: "Synthetic issue",
      scheduledStartAt: new Date("2026-11-21T10:30"),
      durationMinutes: 30,
      assignedTechnicianEmployeeId: undefined,
      businessAccountId: undefined,
      serviceAgreementId: undefined,
      workflowTemplateId: undefined,
      notes: undefined,
    });
    expect(button("Save appointment").disabled).toBe(true);
    expect(state.success).not.toHaveBeenCalled();
    expect(document.querySelector('[role="dialog"]')).toBeTruthy();
    await act(async () =>
      request.reject(new Error("Synthetic write rejected"))
    );
    expect(state.error).toHaveBeenCalledWith("Synthetic write rejected");
    expect(state.success).not.toHaveBeenCalled();
    expect(document.querySelector('[role="dialog"]')).toBeTruthy();
    expect(
      (document.getElementById("appointment-customer") as HTMLInputElement)
        .value
    ).toBe("Synthetic customer");
    expect(
      (document.getElementById("appointment-issue") as HTMLTextAreaElement)
        .value
    ).toBe("Synthetic issue");
    expect(button("Save appointment").disabled).toBe(false);
  });

  it("does not describe an administration read failure or pending read as empty accounts", async () => {
    await render(MaintenanceEnterprisePanel);
    const tab = [...document.querySelectorAll('[role="tab"]')].find(node =>
      node.textContent?.includes("Business customers")
    )!;
    await act(async () =>
      tab.dispatchEvent(
        new MouseEvent("mousedown", {
          bubbles: true,
          button: 0,
          ctrlKey: false,
        })
      )
    );
    expect(document.body.textContent).toContain("Loading administration data…");
    expect(document.body.textContent).not.toContain("No business accounts.");
    state.admin = {
      ...state.admin,
      isLoading: false,
      error: new Error("Synthetic administration read rejected"),
    };
    await render(MaintenanceEnterprisePanel);
    expect(document.body.textContent).toContain(
      "Synthetic administration read rejected"
    );
    expect(document.body.textContent).not.toContain("No business accounts.");
  });

  it.skipIf(V8_BASELINE === null)("preserves all 11 mutation payload ASTs and all query calls against the approved v7 reference", () => {
    const file =
      "client/src/components/maintenance/MaintenanceEnterprisePanel.tsx";
    const original = V8_BASELINE!;
    const current = readFileSync(file, "utf8");
    const shape = (node: ts.Node): unknown => [
      node.kind,
      ts.isIdentifier(node) ||
      ts.isStringLiteral(node) ||
      ts.isNumericLiteral(node)
        ? node.text
        : null,
      ...node
        .getChildren()
        .filter(child => child.kind !== ts.SyntaxKind.CommaToken)
        .map(shape),
    ];
    const calls = (source: string, suffix: string) => {
      const parsed = ts.createSourceFile(
        file,
        source,
        ts.ScriptTarget.Latest,
        true,
        ts.ScriptKind.TSX
      );
      const result: unknown[] = [];
      const visit = (node: ts.Node) => {
        if (
          ts.isCallExpression(node) &&
          node.expression.getText(parsed).endsWith(suffix)
        )
          result.push(node.arguments.map(shape));
        ts.forEachChild(node, visit);
      };
      visit(parsed);
      return result;
    };
    expect(calls(current, ".mutate")).toHaveLength(11);
    expect(calls(current, ".mutate")).toEqual(calls(original, ".mutate"));
    expect(calls(current, ".useQuery")).toEqual(calls(original, ".useQuery"));
    const acknowledgements = [
      "الجهاز يعمل عند الاستلام",
      "يوجد أثر سوائل",
      "تم تنبيه الزبون للنسخة الاحتياطية",
      "أزيلت الشريحة",
      "فُعّل وضع الصيانة إن توفر",
      "أزيل القفل عند الحاجة",
      "أقر الزبون بشروط الخصوصية",
    ];
    acknowledgements.forEach(copy => expect(current).toContain(copy));
    expect(current).toContain(
      'name="terms"\n                              lang="ar"\n                              dir="rtl"'
    );
  });
});
