// @vitest-environment jsdom
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import ts from "typescript";

const fake = vi.hoisted(() => ({
  language: "en", success: vi.fn(), error: vi.fn(), fetch: vi.fn(),
  update: vi.fn(), assign: vi.fn(), priority: vi.fn(), refetch: vi.fn(),
  requests: {} as Record<string, Promise<any>>,
  partsLoading: false, partsError: false, techniciansError: false, listError: false,
  item: { id: "synthetic-device", model: "Synthetic device", imei: "SYNTHETIC-IMEI", status: "pending", description: "Original issue", notes: "Original note", assignedTechnicianEmployeeId: "synthetic-tech", technicianName: "Synthetic technician", priority: "normal", costDinar: 1500, parts: [] },
}));
vi.mock("@/contexts/WorkspaceLocale", () => ({ useWorkspaceLanguage: () => ({ language: fake.language, isRtl: fake.language === "ar", text: (ar: string, en: string) => fake.language === "ar" ? ar : en }) }));
vi.mock("sonner", () => ({ toast: { success: fake.success, error: fake.error } }));
vi.mock("@/hooks/usePermissions", () => ({ usePermissions: () => ({ permissions: { maintenanceDiagnose: true, maintenanceComplete: true, maintenanceParts: true } }) }));
vi.mock("@/lib/scanSounds", () => ({ playPageFlipOpenSound: vi.fn(), playPageFlipCloseSound: vi.fn() }));
vi.mock("@/components/maintenance/MaintenanceWorkTimer", () => ({ MaintenanceWorkTimer: () => null }));
vi.mock("@/components/SearchableSelect", () => ({ SearchableSelect: ({ placeholder }: any) => createElement("button", { role: "combobox" }, placeholder) }));
vi.mock("framer-motion", () => ({ useReducedMotion: () => false, motion: { div: ({ children, initial, animate, exit, transition, ...props }: any) => createElement("div", props, children) }, AnimatePresence: ({ children }: any) => children }));
vi.mock("@/components/ui/dialog", () => {
  const Context = React.createContext(false);
  const Box = ({ children, ...props }: any) => createElement("div", props, children);
  return {
    useDialogComposition: () => null,
    Dialog: ({ open, children }: any) => createElement(Context.Provider, { value: open }, children),
    DialogContent: ({ children, onEscapeKeyDown, onPointerDownOutside, ...props }: any) => React.useContext(Context) ? createElement("div", { ...props, role: "dialog" }, children) : null,
    DialogTitle: Box, DialogDescription: Box, DialogHeader: Box, DialogFooter: Box,
  };
});
vi.mock("@/components/ui/alert-dialog", () => ({
  AlertDialog: ({ open, children }: any) => open ? children : null,
  AlertDialogContent: ({ children, ...props }: any) => createElement("div", { ...props, role: "alertdialog" }, children),
  AlertDialogTitle: ({ children }: any) => createElement("h3", null, children),
  AlertDialogDescription: ({ children }: any) => createElement("p", null, children),
  AlertDialogHeader: ({ children }: any) => children, AlertDialogFooter: ({ children }: any) => children,
  AlertDialogAction: ({ children, ...props }: any) => createElement("button", props, children),
  AlertDialogCancel: ({ children, ...props }: any) => createElement("button", props, children),
}));
vi.mock("@/lib/trpc", () => {
  const settled = { data: [], isLoading: false, isError: false, refetch: vi.fn() };
  const mutation = (kind: string, options: any = {}) => ({
    isPending: false,
    mutate: vi.fn(),
    mutateAsync: async (payload: any) => {
      (fake as any)[kind]?.(payload);
      try {
        const result = await (fake.requests[kind] ?? Promise.resolve({}));
        await options.onSuccess?.(result);
        return result;
      } catch (error) { options.onError?.(error); throw error; }
    },
  });
  return { trpc: {
    useUtils: () => ({}),
    maintenance: {
      list: { useQuery: () => ({ ...settled, data: [fake.item], isError: fake.listError, refetch: fake.refetch }) },
      technicians: { useQuery: () => ({ ...settled, data: [{ id: "synthetic-tech", name: "Synthetic technician" }], isError: fake.techniciansError }) },
      complete: { useMutation: (options: any) => mutation("complete", options) },
      update: { useMutation: (options: any) => mutation("update", options) },
      assignTechnician: { useMutation: (options: any) => mutation("assign", options) },
      setPriority: { useMutation: (options: any) => mutation("priority", options) },
      pauseWork: { useMutation: (options: any) => mutation("pause", options) },
      resumeWork: { useMutation: (options: any) => mutation("resume", options) },
      addPart: { useMutation: (options: any) => mutation("add", options) },
      removePart: { useMutation: (options: any) => mutation("remove", options) },
    },
    suppliers: { list: { useQuery: () => settled } },
    inventory: { listAvailable: { useQuery: () => ({ ...settled, isLoading: fake.partsLoading, isError: fake.partsError }) } },
  } };
});
import InternalMaintenanceTab from "../client/src/pages/InternalMaintenanceTab";
import { gitShowOrNull } from "./testSupport/gitBaseline";
// Approved v7 reference; comparison is skipped (visibly) when the historical commit is not reachable.
const V8_BASELINE = gitShowOrNull(process.cwd(), "83f6de6576edba0a8b22820886f2b3891b8feb22", "client/src/pages/InternalMaintenanceTab.tsx");

let root: Root;
let container: HTMLDivElement;
const dialog = () => container.querySelector<HTMLElement>('[role="dialog"]')!;
const button = (scope: ParentNode, label: string) => [...scope.querySelectorAll<HTMLButtonElement>("button")].find(node => node.textContent?.trim() === label)!;
async function mount() { await act(async () => root.render(createElement(InternalMaintenanceTab))); }
async function click(node: HTMLElement) { await act(async () => node.click()); }
async function openEdit() {
  await mount();
  await click(container.querySelector<HTMLElement>('[aria-label="View details for Synthetic device"]')!);
  await click(button(dialog(), "Edit"));
}
async function enter(id: string, value: string) {
  const field = document.getElementById(id) as HTMLTextAreaElement;
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, value);
  await act(async () => field.dispatchEvent(new Event("input", { bubbles: true })));
}
function deferred() {
  let resolve!: (value: any) => void; let reject!: (error: Error) => void;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
beforeEach(() => {
  vi.stubGlobal("React", React); vi.stubGlobal("fetch", fake.fetch);
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.setPointerCapture ??= () => undefined;
  Element.prototype.releasePointerCapture ??= () => undefined;
  Element.prototype.scrollIntoView ??= () => undefined;
  vi.clearAllMocks(); fake.requests = {}; fake.language = "en"; fake.partsLoading = false; fake.partsError = false; fake.techniciansError = false;
  fake.listError = false;
  fake.refetch.mockResolvedValue({ data: [fake.item], error: null });
  container = document.createElement("div"); document.body.appendChild(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); expect(fake.fetch).not.toHaveBeenCalled(); vi.unstubAllGlobals(); });

describe("InternalMaintenanceTab v8 focused contracts", () => {
  it("serializes same-tick save clicks, awaits the whole chain, and retains draft with a precise partial error on technician rejection", async () => {
    const update = deferred(), assign = deferred(); fake.requests.update = update.promise; fake.requests.assign = assign.promise;
    await openEdit(); await enter("internal-maintenance-description", "Synthetic draft"); await enter("internal-maintenance-notes", "Synthetic note draft");
    const save = button(dialog(), "Save changes");
    await act(async () => { save.click(); save.click(); });
    expect(fake.update).toHaveBeenCalledTimes(1);
    expect(fake.update).toHaveBeenCalledWith({ id: "synthetic-device", data: { description: "Synthetic draft", costDinar: 1500, notes: "Synthetic note draft" } });
    expect(dialog().querySelector("fieldset")!.disabled).toBe(true);
    expect(fake.success).not.toHaveBeenCalled();
    await act(async () => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    expect(dialog()).not.toBeNull();
    await act(async () => update.resolve({}));
    expect(fake.assign).toHaveBeenCalledWith({ id: "synthetic-device", technicianEmployeeId: "synthetic-tech", reason: "تحديث تكليف الفني من شاشة الصيانة الداخلية" });
    expect(fake.success).not.toHaveBeenCalled(); expect(dialog().querySelector("fieldset")!.disabled).toBe(true);
    await act(async () => assign.reject(new Error("Synthetic assignment rejection")));
    expect(fake.priority).not.toHaveBeenCalled(); expect(fake.success).not.toHaveBeenCalled();
    expect(dialog().querySelector('[role="alert"]')?.textContent).toContain("Details were saved, but technician assignment could not be confirmed");
    expect(dialog().querySelector('[role="alert"]')?.textContent).toContain("Synthetic assignment rejection");
    expect((document.getElementById("internal-maintenance-description") as HTMLTextAreaElement).value).toBe("Synthetic draft");
    expect((document.getElementById("internal-maintenance-notes") as HTMLTextAreaElement).value).toBe("Synthetic note draft");
    expect(dialog().querySelector("fieldset")!.disabled).toBe(false);
  });
  it("does not report success or leave edit mode when the first write is rejected", async () => {
    const request = deferred(); fake.requests.update = request.promise;
    await openEdit(); await enter("internal-maintenance-description", "First-step draft"); await click(button(dialog(), "Save changes"));
    const fields = [...dialog().querySelectorAll("input, textarea, [role=combobox]")];
    expect(fields.map(field => field.id)).toEqual(["internal-maintenance-edit-status", "internal-maintenance-technician", "internal-maintenance-priority", "internal-maintenance-description", "internal-maintenance-edit-labor", "internal-maintenance-notes"]);
    for (const field of fields) expect(dialog().querySelector(`label[for="${field.id}"]`)).not.toBeNull();
    await act(async () => request.reject(new Error("Synthetic details rejection")));
    expect(fake.assign).not.toHaveBeenCalled(); expect(fake.priority).not.toHaveBeenCalled(); expect(fake.success).not.toHaveBeenCalled();
    expect((document.getElementById("internal-maintenance-description") as HTMLTextAreaElement).value).toBe("First-step draft");
    expect(dialog().querySelector('[role="alert"]')?.textContent).toContain("Details could not be confirmed");
  });
  it("awaits priority and authoritative refresh before final success, retaining existing priority payload", async () => {
    const priority = deferred(), refresh = deferred(); fake.requests.priority = priority.promise; fake.refetch.mockReturnValue(refresh.promise);
    await openEdit(); await click(button(dialog(), "Save changes"));
    expect(fake.priority).toHaveBeenCalledWith({ id: "synthetic-device", priority: "normal", reason: "تحديث أولوية الطابور من شاشة الصيانة الداخلية" });
    expect(fake.success).not.toHaveBeenCalled();
    await act(async () => priority.resolve({})); expect(fake.success).not.toHaveBeenCalled();
    await act(async () => refresh.resolve({ data: [{ ...fake.item, description: "Authoritative issue" }], error: null }));
    expect(fake.success).toHaveBeenCalledTimes(1); expect(dialog().querySelector("fieldset")).toBeNull(); expect(dialog().textContent).toContain("Authoritative issue");
  });
  it("keeps saved-but-refresh-failed feedback honest and preserves the draft", async () => {
    fake.refetch.mockResolvedValue({ error: new Error("Synthetic refresh rejection") });
    await openEdit(); await click(button(dialog(), "Save changes"));
    expect(fake.success).not.toHaveBeenCalled(); expect(dialog().querySelector("fieldset")).not.toBeNull();
    expect(dialog().querySelector('[role="alert"]')?.textContent).toContain("Changes were saved, but the queue could not be refreshed");
  });
  it("keeps mounted dialog fields and their draft during a background list rejection, labeling the retained reading", async () => {
    await openEdit(); await enter("internal-maintenance-description", "Retained read-error draft");
    const field = document.getElementById("internal-maintenance-description");
    fake.listError = true; await mount();
    expect(document.getElementById("internal-maintenance-description")).toBe(field);
    expect((field as HTMLTextAreaElement).value).toBe("Retained read-error draft");
    expect(container.textContent).toContain("last available reading, not confirmation of a refresh");
    expect(fake.update).not.toHaveBeenCalled();
  });
  it("labels owned controls and expansion; exposes full device identity in parts and separates parts loading/error from empty", async () => {
    await mount();
    expect(container.querySelector('[data-milon-page="InternalMaintenanceTab"]')?.getAttribute("dir")).toBe("ltr");
    const expand = container.querySelector<HTMLButtonElement>('[aria-label="Expand details for Synthetic device"]')!;
    expect(expand.getAttribute("aria-expanded")).toBe("false"); await click(expand);
    expect(expand.getAttribute("aria-expanded")).toBe("true"); expect(document.getElementById(expand.getAttribute("aria-controls")!)).not.toBeNull();
    expect(container.querySelector('label[for="internal-maintenance-search"]')).not.toBeNull();
    await click(button(container, "Spare parts")); expect(dialog().textContent).toContain("Synthetic device"); expect(dialog().textContent).toContain("SYNTHETIC-IMEI");
    fake.partsLoading = true; await mount(); expect(dialog().textContent).toContain("Loading available spare parts"); expect(dialog().textContent).not.toContain("No spare parts available in inventory");
    fake.partsLoading = false; fake.partsError = true; await mount(); expect(dialog().textContent).toContain("not a confirmed empty inventory");
  });
  it.skipIf(V8_BASELINE === null)("preserves every mutation payload and query call AST against approved v7, and parses the owned TSX without syntax diagnostics", () => {
    const file = "client/src/pages/InternalMaintenanceTab.tsx";
    const current = readFileSync(file, "utf8"), original = V8_BASELINE!;
    const shape = (node: ts.Node): unknown => [node.kind, ts.isIdentifier(node) || ts.isStringLiteral(node) || ts.isNumericLiteral(node) ? node.text : null, ...node.getChildren().filter(n => n.kind !== ts.SyntaxKind.CommaToken).map(shape)];
    const calls = (source: string, suffixes: string[]) => {
      const parsed = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX), result: unknown[] = [];
      const visit = (node: ts.Node) => { if (ts.isCallExpression(node) && suffixes.some(s => node.expression.getText(parsed).endsWith(s))) result.push([node.expression.getText(parsed), node.arguments.map(shape)]); ts.forEachChild(node, visit); }; visit(parsed); return result;
    };
    expect(calls(current, [".mutate", ".mutateAsync"])).toEqual(calls(original, [".mutate", ".mutateAsync"]));
    expect(calls(current, [".useQuery"])).toEqual(calls(original, [".useQuery"]));
    expect(ts.transpileModule(current, { fileName: file, reportDiagnostics: true, compilerOptions: { jsx: ts.JsxEmit.ReactJSX } }).diagnostics).toHaveLength(0);
  });
});
