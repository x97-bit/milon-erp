/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import ts from "typescript";
import AuditLogViewer from "@/pages/AuditLogViewer";
import { WorkspaceLocaleProvider } from "@/contexts/WorkspaceLocale";

const query = vi.hoisted(() => ({
  stats: {} as Record<string, any>,
  logs: {} as Record<string, any>,
  listeners: new Set<() => void>(),
  listInputs: [] as Record<string, unknown>[],
  refetchLog: vi.fn(),
  refetchStats: vi.fn(),
}));
vi.mock("@/lib/trpc", async () => {
  const { useEffect, useReducer } = await import("react");
  function subscribe() {
    const [, update] = useReducer((n: number) => n + 1, 0);
    useEffect(() => {
      query.listeners.add(update);
      return () => { query.listeners.delete(update); };
    }, []);
  }
  return { trpc: { auditLog: {
    getStats: { useQuery: () => { subscribe(); return { ...query.stats, refetch: query.refetchStats }; } },
    getActions: { useQuery: () => ({ data: ["sales.delete", "login"], isError: false }) },
    getResources: { useQuery: () => ({ data: ["sales"], isError: false }) },
    getUsers: { useQuery: () => ({ data: [{ id: 1, displayName: "Synthetic actor with a long name", username: "synthetic" }], isError: false }) },
    list: { useQuery: (input: Record<string, unknown>) => { subscribe(); query.listInputs.push(input); return { ...query.logs, refetch: query.refetchLog }; } },
  } } };
});

const event = {
  id: "synthetic-audit-001",
  action: "sales.delete",
  resource: "sales",
  resourceId: "synthetic-resource-full-id-001",
  userId: "1",
  ipAddress: "2001:db8:1234:5678::001",
  createdAt: new Date("2026-11-21T08:00:00Z"),
  userAgent: "Synthetic agent / no external service",
  details: null,
};
let root: Root | undefined;
let container: HTMLDivElement | undefined;
function publishLogs(next: Record<string, any>) {
  query.logs = { ...query.logs, ...next };
  query.listeners.forEach(listener => listener());
}
function deferred() {
  let reject!: (error: Error) => void;
  let resolve!: () => void;
  const promise = new Promise<void>((yes, no) => { resolve = yes; reject = no; });
  return { promise, reject, resolve };
}
async function render(language: "ar" | "en" = "en") {
  localStorage.setItem("milon-workspace-locale", language);
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => root!.render(createElement(WorkspaceLocaleProvider, null, createElement(AuditLogViewer))));
}
function button(label: string) {
  return [...container!.querySelectorAll<HTMLButtonElement>("button")].find(node => node.textContent?.includes(label))!;
}
async function search(value: string) {
  const input = container!.querySelector<HTMLInputElement>("#audit-log-search")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  return input;
}

beforeEach(() => {
  vi.stubGlobal("React", React);
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  query.stats = { data: { total: 65, today: 2, thisWeek: 4 }, isLoading: false, isFetching: false, isError: false };
  query.logs = { data: { logs: [event], total: 65, totalPages: 3 }, isLoading: false, isFetching: false, isError: false };
  query.listInputs = [];
  query.refetchLog.mockReset();
  query.refetchStats.mockReset();
});
afterEach(async () => {
  await act(async () => root?.unmount());
  container?.remove();
  root = undefined;
  container = undefined;
  query.listeners.clear();
  localStorage.clear();
  vi.unstubAllGlobals();
});

describe("Workspace v8 AuditLogViewer local reader", () => {
  it("awaits query completion, rejects refresh without empty/success messaging, and retains the search draft and open event", async () => {
    const pending = deferred();
    query.refetchLog.mockImplementation(async () => {
      publishLogs({ isFetching: true, isError: false });
      try {
        await pending.promise;
      } catch {
        publishLogs({ isError: true });
      } finally {
        publishLogs({ isFetching: false });
      }
    });
    await render();
    const input = await search("retained audit draft");
    const trigger = container!.querySelector<HTMLButtonElement>(`#audit-log-trigger-${event.id}`)!;
    await act(async () => trigger.click());
    const region = container!.querySelector(`#audit-log-details-${event.id}`);
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    expect(trigger.getAttribute("aria-controls")).toBe(region?.id);
    expect(region?.textContent).toContain("No additional operation data");
    expect(region?.textContent).toContain(event.resourceId);
    expect(container!.querySelectorAll("thead th[scope='col']")).toHaveLength(5);
    expect(container!.querySelector("td[colspan='5']")).not.toBeNull();
    await act(async () => button("Refresh log").click());
    expect(button("Refreshing log").disabled).toBe(true);
    expect(button("Refreshing log").getAttribute("aria-busy")).toBe("true");
    expect(container!.querySelector("#audit-log-search")).toBe(input);
    expect(input.value).toBe("retained audit draft");
    expect(container!.querySelector(`#audit-log-details-${event.id}`)).toBe(region);
    await act(async () => button("Refreshing log").click());
    expect(query.refetchLog).toHaveBeenCalledTimes(1);
    await act(async () => pending.reject(new Error("Synthetic rejected query")));
    expect(container!.querySelector('[role="alert"]')?.textContent).toContain("Could not refresh the log");
    expect(container!.textContent).not.toContain("No recorded events");
    expect(container!.textContent).not.toContain("No events match the filters");
    expect(input.value).toBe("retained audit draft");
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    expect(button("Refresh log").disabled).toBe(false);
    expect(query.listInputs.at(-1)).toEqual({
      action: undefined, resource: undefined, userId: undefined,
      startDate: undefined, endDate: undefined,
      search: "retained audit draft", page: 1, limit: 30,
    });
    expect(container!.querySelector('nav[aria-label="Audit log pages"]')?.closest("[role='region']")).toBeNull();
  });

  it("does not render missing query data as an empty log or zero activity", async () => {
    query.stats = { data: undefined, isLoading: false, isFetching: false, isError: true };
    query.logs = { data: undefined, isLoading: false, isFetching: false, isError: true };
    await render("ar");
    expect(container!.querySelector('[data-milon-page="AuditLogViewer"]')?.getAttribute("dir")).toBe("rtl");
    expect(container!.textContent).toContain("تعذر تحميل السجل");
    expect(container!.textContent).not.toContain("لا توجد أحداث مسجلة");
    const metrics = [...container!.querySelectorAll("p.milon-v8-number")];
    expect(metrics.map(node => node.textContent)).toEqual(["—", "—", "—"]);
    for (const id of ["audit-log-search", "audit-log-action", "audit-log-resource", "audit-log-user", "audit-log-start-date", "audit-log-end-date"]) {
      expect(container!.querySelector(`label[for="${id}"]`)).not.toBeNull();
    }
  });

  it("expands malformed operation data without exposing additional JSON keys and keeps one event expanded", async () => {
    query.logs.data = { logs: [event, { ...event, id: "synthetic-audit-002", details: "not-json" }], total: 2, totalPages: 1 };
    await render();
    await act(async () => container!.querySelector<HTMLButtonElement>(`#audit-log-trigger-${event.id}`)!.click());
    await act(async () => container!.querySelector<HTMLButtonElement>("#audit-log-trigger-synthetic-audit-002")!.click());
    expect(container!.querySelector(`#audit-log-details-${event.id}`)).toBeNull();
    expect(container!.querySelector("#audit-log-details-synthetic-audit-002")?.textContent).toContain("Additional operation data could not be read");
    expect(container!.querySelectorAll('button[aria-expanded="true"]')).toHaveLength(1);
    expect(container!.querySelector("time[datetime]")?.textContent).not.toBe("");
  });

  it("has no TSX syntax diagnostics in the owned page", () => {
    const source = readFileSync(resolve("client/src/pages/AuditLogViewer.tsx"), "utf8");
    const compiled = ts.transpileModule(source, {
      compilerOptions: { jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
      fileName: "AuditLogViewer.tsx",
      reportDiagnostics: true,
    });
    expect(compiled.diagnostics?.filter(diagnostic => diagnostic.category === ts.DiagnosticCategory.Error)).toEqual([]);
  });
});
