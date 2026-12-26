import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { runInNewContext } from "node:vm";
import * as React from "react";
import * as jsxRuntime from "react/jsx-runtime";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import { describe, expect, it, vi } from "vitest";
import { businessDate } from "../shared/businessDate";

const source = readFileSync(
  resolve(process.cwd(), "client/src/pages/InventoryMovements.tsx"),
  "utf8"
);
const compiled = ts.transpileModule(source, {
  fileName: "InventoryMovements.tsx",
  compilerOptions: {
    jsx: ts.JsxEmit.ReactJSX,
    module: ts.ModuleKind.CommonJS,
    target: ts.ScriptTarget.ES2020,
  },
}).outputText;

/** Render only the owned page with inert UI/query adapters; no API or business server. */
function renderPage({
  rejected = false,
  refreshing = false,
  initial = false,
  english = false,
  count = 1,
  draft = ["all", "", "", ""],
}: {
  rejected?: boolean;
  refreshing?: boolean;
  initial?: boolean;
  english?: boolean;
  count?: number;
  draft?: string[];
} = {}) {
  let stateIndex = 0;
  let queryInput: unknown;
  const rows = Array.from({ length: count }, (_, id) => ({
    id,
    movementType: "out",
    productName: "synthetic-stock-device",
    movementDate: "2026-11-21 10:20:00",
    imei: "123456789012345",
    quantity: -1,
    source: "Synthetic source",
    destination: "Synthetic destination",
    performedBy: "Synthetic operator",
    notes: "Synthetic notes",
  }));
  const wrapper = ({ children }: any) =>
    React.createElement("div", null, children);
  const icon = () => React.createElement("span", { "aria-hidden": true });
  const components = {
    CounterPage: wrapper,
    CounterPageHeader: ({ title, actions }: any) =>
      React.createElement(
        "header",
        null,
        React.createElement("h1", null, title),
        actions
      ),
    CounterToolbar: wrapper,
    CounterPanel: ({ title, actions, children }: any) =>
      React.createElement(
        "section",
        null,
        title && React.createElement("h2", null, title),
        actions,
        children
      ),
  };
  const imports: Record<string, unknown> = {
    sonner: { toast: { success: vi.fn(), error: vi.fn() } },
    "@/hooks/usePermissions": { usePermissions: () => ({ permissions: { inventoryView: true, inventoryManage: false }, isAdmin: false }) },
    "@shared/businessDate": { businessDate },
    react: {
      ...React,
      // Keep the four write-off fields and ledger identity at their real defaults.
      // Only the following four history-filter states receive this test's draft.
      useState: (initial: unknown) => {
        const index = stateIndex++;
        return [index < 5 ? initial : draft[index - 5], () => undefined];
      },
      useMemo: (get: () => unknown) => get(),
    },
    "react/jsx-runtime": jsxRuntime,
    "@/components/counter/CounterPage": components,
    "@/components/OperationalQueryState": {
      OperationalQueryState: ({ kind, title, description }: any) =>
        React.createElement(
          "div",
          { role: kind === "error" ? "alert" : "status" },
          title,
          description
        ),
    },
    "@/lib/trpc": {
      trpc: {
        inventory: { writeOff: { useMutation: () => ({ mutate: vi.fn(), isPending: false }) } },
        inventoryMovements: {
          ledger: { useQuery: () => ({ data: undefined, isFetching: false, isError: false, refetch: vi.fn() }) },
          list: {
            useQuery: (input: unknown) => {
              queryInput = input;
              return {
                data: rows,
                isLoading: initial,
                isFetching: refreshing,
                isError: rejected,
                refetch: () => undefined,
              };
            },
          },
          stats: {
            useQuery: () => ({
              data: { weeklyIn: 2, weeklyOut: 1 },
              isLoading: false,
              isFetching: false,
              isError: false,
              refetch: () => undefined,
            }),
          },
        },
      },
    },
    "lucide-react": {
      ArrowDownCircle: icon,
      ArrowUpCircle: icon,
      RefreshCw: icon,
      Package: icon,
      Calendar: icon,
      Search: icon,
    },
    "@/components/ui/button": {
      Button: ({ children }: any) =>
        React.createElement("button", null, children),
    },
    "@/components/ui/input": {
      Input: (props: any) => React.createElement("input", props),
    },
    "@/components/ui/select": {
      Select: wrapper,
      SelectContent: wrapper,
      SelectItem: wrapper,
      SelectTrigger: ({ children, ...props }: any) =>
        React.createElement("button", props, children),
      SelectValue: () => null,
    },
    wouter: {
      Link: ({ href, children }: any) =>
        React.createElement("a", { href }, children),
    },
    "@/contexts/WorkspaceLocale": {
      useWorkspaceLanguage: () => ({
        text: (ar: string, en: string) => (english ? en : ar),
      }),
    },
    "@/styles/pearl-04-inventory.css": {},
  };
  const module = { exports: {} as { default?: React.ComponentType } };
  runInNewContext(compiled, {
    module,
    exports: module.exports,
    require: (name: string) => {
      if (!(name in imports)) throw new Error(`Unexpected import: ${name}`);
      return imports[name];
    },
  });
  const html = renderToStaticMarkup(
    React.createElement(module.exports.default!)
  );
  return { html, queryInput };
}

describe("Workspace v8 InventoryMovements presentation", () => {
  it("keeps rejected cached results unconfirmed and preserves the filter draft/payload", () => {
    const { html, queryInput } = renderPage({
      rejected: true,
      english: true,
      draft: ["out", "2026-11-01", "2026-11-21", "synthetic"],
    });
    expect(html).toContain("Could not load inventory movement history");
    expect(html).not.toContain("synthetic-stock-device");
    expect(html).not.toContain("Matched:");
    expect(html).not.toContain("No movements match");
    expect(html).toContain('value="synthetic"');
    expect(html).toContain('value="2026-11-01"');
    expect(html).toContain('value="2026-11-21"');
    expect(queryInput).toEqual({
      limit: 100,
      movementType: "out",
      dateFrom: "2026-11-01",
      dateTo: "2026-11-21",
    });
  });

  it.each([{ refreshing: true }, { initial: true }])(
    "does not present cached rows/counts as confirmed while waiting: %o",
    state => {
      const { html } = renderPage({ ...state, english: true });
      expect(html).toContain("Updating movement history");
      expect(html).not.toContain("synthetic-stock-device");
      expect(html).not.toContain("Matched:");
    }
  );

  it("shows a confirmed loaded scope, limit notice and semantic table without changing default query", () => {
    const { html, queryInput } = renderPage({ english: true, count: 100 });
    expect(html).toContain("Matched:");
    expect(html).toContain("loaded movements");
    expect(html).toContain("Display limit reached");
    expect(html).toContain('data-milon-page="InventoryMovements"');
    expect(html.match(/scope="col"/g)).toHaveLength(8);
    expect(html).toContain('aria-labelledby="pearl-movement-history-title"');
    expect(html).toContain('tabindex="0"');
    expect(html).toContain('for="pearl-movement-type"');
    expect(queryInput).toEqual({
      limit: 100,
      movementType: undefined,
      dateFrom: undefined,
      dateTo: undefined,
    });
  });

  it("keeps Arabic presentation and the empty-result state distinct from rejection", () => {
    const { html } = renderPage({ count: 0 });
    expect(html).toContain("المطابق:");
    expect(html).toContain("لا توجد حركات مسجلة");
    expect(html).not.toContain("تعذر تحميل سجل حركات المخزون");
    expect(html).not.toContain("تم بلوغ حد العرض");
  });
});
