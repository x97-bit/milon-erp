// Parent-run offline browser harness, never imported by the application.
import React from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { observable } from "@trpc/server/observable";
import { TRPCClientError } from "@trpc/client";
import { trpc } from "@/lib/trpc";
import Reports from "@/pages/Reports";
import { WorkspaceLocaleProvider } from "@/contexts/WorkspaceLocale";
import { Toaster, toast } from "sonner";
import { buildPurchasesDocument, buildReturnsDocument, buildSalesDocument, buildStockDocument } from "@/utils/reportsHubDocuments";
import { buildReportSheets } from "@/utils/reportsHubExports";
import { v4exportsFixtures } from "./v4exportsFixtures";
import { publishSessionChange } from "@/lib/sessionEvents";

declare global { interface Window { v4exports: any; v4exportsOracle: any; v4exportsV3: any; } }
const facts: any = v4exportsFixtures(1001);
facts.purchases = v4exportsFixtures(window.v4exportsOracle.exports.find((e: any) => e.name === "purchases").sourceRows).purchases;
facts.returns = v4exportsFixtures(window.v4exportsOracle.exports.find((e: any) => e.name === "returns").sourceRows).returns;
facts.stock = v4exportsFixtures(window.v4exportsOracle.exports.find((e: any) => e.name === "stock").sourceRows).stock;
type HarnessState = { calls: Array<{ path: string; type: string; input: unknown }>; toasts: Array<{ type: string; message: string }>; fault: string; delay: number; facts: typeof facts; publishSessionChange: typeof publishSessionChange; expected: unknown; expectedFor?: (key: string) => unknown };
const h: HarnessState = window.v4exports = { calls: [], toasts: [], fault: "", delay: 15, facts, publishSessionChange, expected: null };
for (const k of ["success", "error", "info"] as const) { const original = toast[k]; toast[k] = ((...args: any[]) => { h.toasts.push({ type: k, message: String(args[0]) }); return (original as any)(...args); }) as any; }
const current = (key: string, input: any): any => {
  const data = key === "sales" && new URLSearchParams(location.search).has("v3")
    ? window.v4exportsV3.find((d: any) => d.range.startDate === input.startDate && d.range.endDate === input.endDate) : facts[key];
  if (!data) throw new Error("Unsupported fixture period");
  return structuredClone(data);
};
h.expectedFor = (key: string) => {
  const params = new URLSearchParams(location.search);
  const data = current(key, { startDate: params.get("from"), endDate: params.get("to") });
  const ctx = { text: (_ar: string, en: string) => en, storeName: "متجر اختبار التصدير", periodLabel: `${params.get("from")} — ${params.get("to")}`, generatedAt: "ignored" };
  if (key === "sales") data.exportPage = { snapshot: "a".repeat(64), rowCount: data.rows.length, verified: true };
  const doc = ({ sales: buildSalesDocument, purchases: buildPurchasesDocument, returns: buildReturnsDocument, stock: buildStockDocument } as any)[key](data, ctx);
  h.expected = { sheets: buildReportSheets(doc), document: doc };
  return h.expected;
};
const client = trpc.createClient({ links: [() => ({ op }) => observable(observer => {
  h.calls.push({ path: op.path, type: op.type, input: op.input });
  const timer = setTimeout(() => { try {
    if (op.type !== "query") throw new Error("Mutations forbidden");
    let data: any;
    if (op.path === "permissions.get") data = { userId: "synthetic", reportsView: true, salesView: true, purchasesView: true, returnsView: true, inventoryView: true };
    else if (["reports.sales", "reports.purchases", "reports.returns", "reports.stock"].includes(op.path)) {
      const key = op.path.split(".")[1], input: any = op.input || {};
      data = current(key, input);
      const exporting = input.exportPage || input.completeExport;
      if (exporting && h.fault === "read") throw new Error("Synthetic fresh read rejection");
      if (key === "sales" && input.exportPage) {
        const { offset, verifyOnly } = input.exportPage, count = data.rows.length;
        const nextOffset = !verifyOnly && offset + 500 < count ? offset + 500 : null;
        data.rows = verifyOnly ? [] : data.rows.slice(offset, offset + 500); data.truncated = nextOffset !== null;
        data.exportPage = { snapshot: "a".repeat(64), rowCount: count, pageSize: 500, offset, nextOffset, verified: !!verifyOnly };
        if (h.fault === "changed" && verifyOnly) data.summary.totalUSD += 1;
      } else if (input.completeExport) {
        if (h.fault === "changed" && input.completeExport.snapshot) data.summary[({ purchases: "totalUSD", returns: "refundUSD", stock: "valueUSD" } as any)[key]] += 1;
      } else {
        delete data.completeExport;
        if (key === "sales" || key === "purchases") { data.truncated = data.rows.length > 1000; data.rows = data.rows.slice(0, 1000); }
        if (key === "stock") { data.slowItems = data.slowItems.slice(0, 200); data.slowTruncated = data.summary.slowCount > 200; data.slowLimit = 200; }
      }
    } else throw new Error("Unsupported read " + op.path);
    observer.next({ result: { data } }); observer.complete();
  } catch (error) { observer.error(new TRPCClientError((error as Error).message)); } }, h.delay);
  return () => clearTimeout(timer);
})] });
const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
createRoot(document.getElementById("root")!).render(<trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}><WorkspaceLocaleProvider><Reports /><Toaster /></WorkspaceLocaleProvider></QueryClientProvider></trpc.Provider>);
