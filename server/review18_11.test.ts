import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { runInNewContext } from "node:vm";
import * as React from "react";
import * as jsxRuntime from "react/jsx-runtime";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import { describe, expect, it, vi } from "vitest";
import { businessDate } from "../shared/businessDate";

// Execute the actual owned page with inert adapters, never importing the API/server.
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

function renderMovement(movementType: string, quantity: number, english: boolean) {
  const row = Object.freeze({
    id: 11,
    movementType,
    quantity,
    productName: "Synthetic device",
    movementDate: "2026-12-18",
    source: "Synthetic source",
    destination: "Synthetic destination",
    performedBy: "Synthetic operator",
    notes: "Synthetic adjustment/count",
    costPriceIQD: 125000,
    costPriceUSD: 95,
  });
  const rows = Object.freeze([row]);
  const before = JSON.stringify(rows);
  const queries: unknown[] = [];
  const stats = Object.freeze({ weeklyIn: 23, weeklyOut: 17 });
  const wrapper = ({ children }: any) => React.createElement("div", null, children);
  const icon = () => null;
  const writeOff = vi.fn();
  const success = vi.fn();
  const imports: Record<string, unknown> = {
    sonner: { toast: { success, error: vi.fn() } },
    "@/hooks/usePermissions": { usePermissions: () => ({ permissions: { inventoryView: true, inventoryManage: false }, isAdmin: false }) },
    "@shared/businessDate": { businessDate },
    react: React,
    "react/jsx-runtime": jsxRuntime,
    "@/components/counter/CounterPage": {
      CounterPage: wrapper,
      CounterToolbar: wrapper,
      CounterPageHeader: ({ title, actions }: any) =>
        React.createElement("header", null, title, actions),
      CounterPanel: ({ title, actions, children }: any) =>
        React.createElement("section", null, title, actions, children),
    },
    "@/components/OperationalQueryState": { OperationalQueryState: wrapper },
    "@/lib/trpc": {
      trpc: {
        inventory: { writeOff: { useMutation: () => ({ mutate: writeOff, isPending: false }) } },
        inventoryMovements: {
          ledger: { useQuery: () => ({ data: undefined, isFetching: false, isError: false, refetch: vi.fn() }) },
          list: {
            useQuery: (input: unknown) => {
              queries.push(input);
              return {
                data: rows,
                isLoading: false,
                isFetching: false,
                isError: false,
                refetch: () => undefined,
              };
            },
          },
          stats: {
            useQuery: () => ({
              data: stats,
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
    "@/components/ui/button": { Button: wrapper },
    "@/components/ui/input": {
      Input: (props: any) => React.createElement("input", props),
    },
    "@/components/ui/select": {
      Select: wrapper,
      SelectContent: wrapper,
      SelectItem: wrapper,
      SelectTrigger: wrapper,
      SelectValue: () => null,
    },
    wouter: { Link: wrapper },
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
  const html = renderToStaticMarkup(React.createElement(module.exports.default!));
  expect(writeOff).not.toHaveBeenCalled();
  expect(success).not.toHaveBeenCalled();
  expect(JSON.stringify(rows)).toBe(before);
  expect(row.quantity).toBe(quantity);
  expect(row.costPriceIQD).toBe(125000);
  expect(row.costPriceUSD).toBe(95);
  expect(queries).toEqual([
    { limit: 100, movementType: undefined, dateFrom: undefined, dateTo: undefined },
  ]);
  expect(stats).toEqual({ weeklyIn: 23, weeklyOut: 17 });
  expect(html).toContain(
    'text-[28px] font-extrabold leading-none text-[var(--counter-text)]">23</p>'
  );
  expect(html).toContain(
    'text-[28px] font-extrabold leading-none text-[var(--counter-text)]">17</p>'
  );
  const label = english ? "Quantity" : "الكمية";
  const cell = html.match(new RegExp(`<td data-label="${label}"[^>]*>(.*?)</td>`))?.[1];
  expect(cell).toBeDefined();
  return cell!;
}

const cases: [string, number, string, string][] = [
  ["out", 5, "-5", "danger"],
  ["out", -5, "-5", "danger"],
  ["in", 5, "+5", "success"],
  ["in", -5, "+5", "success"],
  ["out", 0, "0", "ink"],
  ["in", 0, "0", "ink"],
  ["out", -0, "0", "ink"],
  ["in", -0, "0", "ink"],
  ["out", 2.5, "-2.5", "danger"],
  ["in", -2.5, "+2.5", "success"],
  ["adjustment", 4, "+4", "success"],
  ["adjustment", -4, "-4", "danger"],
  ["adjustment", 0, "0", "ink"],
  ["stock_count", 3, "+3", "success"],
  ["stock_count", -3, "-3", "danger"],
  ["stock_count", 0, "0", "ink"],
  ["maintenance_in", -2, "-2", "danger"],
  ["maintenance_out", 2, "+2", "success"],
  ["unknown", -1, "-1", "danger"],
];

for (const english of [false, true]) {
  describe(`review18 #11 movement display (${english ? "en" : "ar"})`, () => {
    it.each(cases)("%s quantity %s displays %s (%s) without mutation", (type, quantity, value, color) => {
      const cell = renderMovement(type, quantity, english);
      expect(cell).toContain('dir="ltr"');
      expect(cell).toContain(`text-[var(--milon-${color})]`);
      expect(cell).toMatch(new RegExp(`>${value.replace(/[+.*]/g, "\\$&")}</bdi>$`));
    });
  });
}
