import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

describe("existing stock UI wiring (source contract)", () => {
  const inv = read("client/src/pages/Inventory.tsx");
  const dlg = read("client/src/components/inventory/ExistingStockDialog.tsx");
  const router = read("server/existingStockRouter.ts");
  const routers = read("server/routers.ts");

  it("toolbar and count-screen entries are manager-only and pre-fill the surplus reason", () => {
    expect(inv).toMatch(/isAdmin && \(\s*<Button[^>]*\n[^]*?data-existing-stock-open/);
    expect(inv).toMatch(/data-existing-stock-surplus/);
    expect(inv).toMatch(/reason: "inventory_surplus"/);
    expect(inv).toMatch(/\{isAdmin && existingStockOpen !== null && \(\s*<ExistingStockDialog/);
  });

  it("badge comes from manualFlags and uses the shared label", () => {
    expect(inv).toContain("trpc.existingStock.manualFlags.useQuery");
    expect(inv).toContain("EXISTING_STOCK_BADGE_LABEL");
    expect((inv.match(/getManualBadge\(/g) ?? []).length).toBeGreaterThanOrEqual(3);
  });

  it("dialog never sends a store id and always sends a requestId", () => {
    expect(dlg).not.toMatch(/storeId/);
    expect(dlg).toMatch(/requestId/);
  });

  it("router is registered and manager-gated on the server", () => {
    expect(routers).toMatch(/existingStock:\s*existingStockRouter/);
    expect(router).toMatch(/requireStoreAdmin\(\)/);
    expect(router).not.toMatch(/storeId:\s*z\./);
  });
});
