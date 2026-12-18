import { containsCode } from "./fixtures/sourceSyntaxContains";
/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { SalesSummaryCards, type SalesSummaryValues } from "@/components/sales/SalesSummaryCards";

let container: HTMLDivElement | undefined;
let root: Root | undefined;
const values = Object.freeze({ totalSales: 42, totalDinar: 5_634_000, uniqueCustomers: 19, totalDevicesSold: 63 });
async function render(stats: SalesSummaryValues = values, language: "ar" | "en" = "ar") {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => root?.render(createElement(SalesSummaryCards, { stats, language })));
}
beforeEach(() => {
  vi.stubGlobal("React", React);
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(async () => { await act(async () => root?.unmount()); container?.remove(); root = undefined; container = undefined; vi.unstubAllGlobals(); });

describe("sales summary card consistency", () => {
  it("renders four shared read-only metrics in the same existing order and visual tone", async () => {
    await render();
    const cards = [...container!.querySelectorAll(".workspace-metric.sales-summary-card")];
    expect(cards).toHaveLength(4);
    expect(cards.map(e => e.querySelector("p")?.textContent)).toEqual(["مبيعات الصفحة", "إيرادات الصفحة", "زبائن الصفحة", "منتجات الصفحة"]);
    expect(cards.map(e => e.getAttribute("data-metric-tone"))).toEqual(["navy", "navy", "navy", "navy"]);
    expect(cards.map(e => e.querySelector(".sales-summary-number")?.textContent)).toEqual(["42", "5,634,000", "19", "63"]);
    expect(container!.querySelectorAll("button,a")).toHaveLength(0);
    expect(container!.querySelectorAll('bdi[dir="ltr"]')).toHaveLength(4);
    expect(container!.querySelectorAll(".counter-icon")).toHaveLength(4);
    expect(container!.querySelectorAll(".sales-summary-unit")).toHaveLength(1);
    expect(container!.querySelector(".sales-summary-unit")?.textContent).toBe("IQD");
  });
  it("renders zero values without substituting an assumed amount and never mutates stats", async () => {
    const zero = Object.freeze({ totalSales: 0, totalDinar: 0, uniqueCustomers: 0, totalDevicesSold: 0 });
    await render(zero);
    expect([...container!.querySelectorAll(".sales-summary-number")].map(e => e.textContent)).toEqual(["0", "0", "0", "0"]);
    expect(zero).toEqual({ totalSales: 0, totalDinar: 0, uniqueCustomers: 0, totalDevicesSold: 0 });
    expect(container!.textContent).not.toMatch(/غير متاح|No data/);
  });
  it("preserves the existing en-US amount formatting in full without compact notation or clipping classes", async () => {
    const amount = 1_234_567_890_123.45;
    await render(Object.freeze({ ...values, totalDinar: amount }));
    expect(container!.querySelectorAll(".sales-summary-number")[1]?.textContent).toBe(amount.toLocaleString("en-US"));
    for (const element of container!.querySelectorAll("[class]")) expect(element.getAttribute("class") || "").not.toMatch(/truncate|line-clamp/);
    expect(container!.textContent).not.toMatch(/\d\s*[KMB]\b/);
  });
  it("provides English labels and direction without changing values or the scope of metrics", async () => {
    await render(values, "en");
    expect(container!.querySelector(".sales-summary")?.getAttribute("dir")).toBe("ltr");
    expect(container!.querySelector('[aria-label="Current sales page metrics"]')).not.toBeNull();
    expect([...container!.querySelectorAll(".sales-summary-card > div > p")].map(e => e.textContent)).toEqual(["Page sales", "Page revenue", "Page customers", "Page products"]);
    expect(container!.textContent).toContain("5,634,000");
  });
  it("uses server matching metadata in Home while preserving the legacy presentation-only cards", () => {
    const client = path.join(import.meta.dirname, "../client/src");
    const home = fs.readFileSync(path.join(client, "pages/Home.tsx"), "utf8");
    const component = fs.readFileSync(path.join(client, "components/sales/SalesSummaryCards.tsx"), "utf8");
    const matching = fs.readFileSync(path.join(client, "components/sales/SalesRegisterSummary1218.tsx"), "utf8");
    const css = fs.readFileSync(path.join(client, "styles/sales-summary.css"), "utf8");
    expect(containsCode(home, 'registerView === "active" && !salesDateInvalid && !isError && !isFetching && summary && <SalesRegisterSummary1218 summary={summary} />')).toBe(true);
    expect(home).toContain("includeSummary: true");
    expect(home).not.toContain("totalSales: filteredEntries.length");
    expect(home).not.toContain("filteredEntries.reduce(");
    expect(matching).toContain("All matching invoices");
    expect(matching).toContain("not cash collected or net of returns");
    expect(matching).not.toMatch(/trpc|useQuery|useMutation|fetch\(|reduce\(/);
    expect(containsCode(component, 'from "@/components/WorkspaceMetric"'), 'from "@/components/WorkspaceMetric"').toBe(true);
    expect(component).not.toMatch(/trpc|useQuery|useMutation|fetch\(|reduce\(/);
    expect(containsCode(css, 'container: sales-summary / inline-size'), 'container: sales-summary / inline-size').toBe(true);
    expect(containsCode(css, 'grid-auto-rows: 1fr'), 'grid-auto-rows: 1fr').toBe(true);
    expect(containsCode(css, 'overflow-wrap: anywhere'), 'overflow-wrap: anywhere').toBe(true);
    expect(css).not.toMatch(/text-overflow|line-clamp|overflow:\s*hidden|position:\s*absolute/);
  });
});
