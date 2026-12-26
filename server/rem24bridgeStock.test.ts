/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ rows: [] as any[], prefs: [] as any[], permissions: [] as any[], queries: [] as any[], reads: 0 }));
vi.mock("./trpc", async () => {
  const { initTRPC, TRPCError } = await import("@trpc/server");
  const t = initTRPC.context<any>().create();
  return { router: t.router, middleware: t.middleware, protectedProcedure: t.procedure.use(({ ctx, next }) => {
    if (!ctx.user) throw new TRPCError({ code: "NOT_FOUND" });
    return next({ ctx });
  }) };
});
vi.mock("./middleware/auditTrail", () => ({ auditInventoryCreate: ({ next }: any) => next(), auditInventoryUpdate: ({ next }: any) => next(), auditInventoryDelete: ({ next }: any) => next() }));
vi.mock("./db", async () => {
  const schema = await import("../drizzle/schema");
  const { MySqlDialect } = await import("drizzle-orm/mysql-core");
  const dialect = new MySqlDialect();
  const db = { select: (selection?: any) => {
    let table: any, predicate: any;
    const chain: any = {
      from: (value: any) => { table = value; return chain; },
      where: (value: any) => { predicate = value; return chain; },
      limit: () => chain, orderBy: () => chain,
      then: (resolve: any, reject: any) => {
        h.reads++;
        const query = dialect.sqlToQuery(predicate);
        let result: any[] = [];
        if (table === schema.notificationPreferences) result = h.prefs.filter(row => row.storeId === query.params[0]);
        else if (table === schema.userPermissions) result = h.permissions.filter(row => row.userId === query.params[0]);
        else if (table === schema.inventory) {
          h.queries.push(query);
          // Execute the restricted predicate contract over synthetic rows; SQL shape is asserted below.
          const [store, status, fallback] = query.params;
          result = h.rows.filter(row => row.storeId === store && row.status === status
            && (!query.sql.includes("!= 'phone'") || row.productType !== "phone")
            && row.quantity <= (row.minQuantity > 0 ? row.minQuantity : Number(fallback)));
          result.sort((a, b) => a.quantity - b.quantity);
          if (selection) result = [{ count: result.length }];
        }
        return Promise.resolve(result).then(resolve, reject);
      },
    };
    return chain;
  } };
  return { db, schema };
});
const { lowStockAlertsRouter } = await import("./settingsRouter");
const { inventoryRouter } = await import("./inventoryRouter");
const { clearPermissionsCache } = await import("./permissionMiddleware");
const { SupplierCombobox } = await import("@/components/SupplierCombobox");
const { ModelCombobox } = await import("@/components/ModelCombobox");
const { ColorCombobox } = await import("@/components/ColorCombobox");
const context = (storeId = "s1", role = "store_admin") => ({ user: { userId: "employee", storeId, role }, req: {}, res: {} } as any);
let root: Root | undefined;
let host: HTMLDivElement;
beforeEach(() => {
  h.rows = []; h.prefs = []; h.permissions = []; h.queries = []; h.reads = 0; clearPermissionsCache();
  vi.stubGlobal("React", React);
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  Element.prototype.scrollIntoView ??= () => undefined;
  host = document.createElement("div"); document.body.appendChild(host);
});
afterEach(async () => { if (root) await act(async () => root!.unmount()); root = undefined; host.remove(); vi.unstubAllGlobals(); });
function item(id: string, quantity: number, minQuantity: number | null, patch = {}) {
  return { id, quantity, minQuantity, storeId: "s1", status: "in_stock", productType: "accessory", ...patch };
}
describe("unified low-stock bridge", () => {
  it.each([0, 5, 99])("uses general threshold %i with positive overrides, inherited zero/null and inclusive boundary", async threshold => {
    h.prefs = [{ storeId: "s1", lowStockThreshold: threshold }];
    h.rows = [item("zero", 0, 0), item("equal", threshold, null), item("above", threshold + 1, 0), item("override", 3, 3), item("override-above", 4, 3), item("phone", 0, 2, { productType: "phone" }), item("sold", 0, 2, { status: "sold" }), item("other-store", 0, 2, { storeId: "s2" })];
    const alerts = lowStockAlertsRouter.createCaller(context());
    const list = await alerts.list();
    expect(list.map(row => row.id).sort()).toEqual(["zero", "equal", "override", "phone"].sort());
    expect(await alerts.count()).toBe(list.length);
    expect((await inventoryRouter.createCaller(context()).lowStock()).map(row => row.id).sort()).toEqual(["zero", "equal", "override"].sort());
    expect(h.queries).toHaveLength(3);
    for (const query of h.queries) {
      expect(query.params).toEqual(["s1", "in_stock", threshold]);
      expect(query.sql).toContain("CASE WHEN `inventory`.`min_quantity` > 0 THEN `inventory`.`min_quantity` ELSE ? END");
      expect(query.sql).toContain("`inventory`.`quantity` <=");
      expect(query.sql).not.toMatch(/and `inventory`.`min_quantity` > 0/);
    }
  });
  it("reads preferences only for the caller store and retains missing-preference defaults", async () => {
    h.prefs = [{ storeId: "s2", lowStockThreshold: 99 }];
    h.rows = [item("default-equal", 5, 0), item("default-above", 6, null), item("s2", 90, 0, { storeId: "s2" })];
    expect((await lowStockAlertsRouter.createCaller(context()).list()).map(row => row.id)).toEqual(["default-equal"]);
    expect(await lowStockAlertsRouter.createCaller(context("s2")).count()).toBe(1);
    expect(h.queries.map(query => query.params)).toEqual([["s1", "in_stock", 5], ["s2", "in_stock", 99]]);
  });
  it("allows an inventory reader without settingsAccess to use the shared store policy", async () => {
    h.permissions = [{ userId: "employee", inventoryView: true, settingsAccess: false }];
    h.prefs = [{ storeId: "s1", lowStockThreshold: 8 }];
    h.rows = [item("reader-stock", 8, 0)];
    const ctx = context("s1", "user");
    expect((await lowStockAlertsRouter.createCaller(ctx).list()).map(row => row.id)).toEqual(["reader-stock"]);
    expect(await lowStockAlertsRouter.createCaller(ctx).count()).toBe(1);
    expect((await inventoryRouter.createCaller(ctx).lowStock()).map(row => row.id)).toEqual(["reader-stock"]);
  });
  it("retains inventoryView permission and unauthenticated rejection on all three reads", async () => {
    h.permissions = [{ userId: "employee", inventoryView: false }];
    for (const ctx of [context("s1", "user"), { user: null }]) {
      for (const call of [() => lowStockAlertsRouter.createCaller(ctx as any).list(), () => lowStockAlertsRouter.createCaller(ctx as any).count(), () => inventoryRouter.createCaller(ctx as any).lowStock()]) {
        await expect(call()).rejects.toMatchObject({ code: ctx.user ? "FORBIDDEN" : "NOT_FOUND" });
      }
    }
    expect(h.queries).toEqual([]);
  });
});
describe("actual combobox accessibility bridge", () => {
  it.each(["supplier", "model", "color"])("forwards stable trigger identity and label independent of selected %s value", async kind => {
    const change = vi.fn();
    const component: any = kind === "supplier" ? SupplierCombobox : kind === "model" ? ModelCombobox : ColorCombobox;
    const options = kind === "supplier" ? { suppliers: [{ id: "one", name: "مورد" }] } : kind === "model" ? { models: [{ id: "one", name: "موديل" }] } : { colors: ["أحمر"] };
    const render = async (value: string) => act(async () => root!.render(createElement("div", null, createElement("label", { id: "field-label", htmlFor: "field" }, "اسم الحقل"), createElement(component, { ...options, id: "field", "aria-labelledby": "field-label", "aria-required": true, value, onValueChange: change }))));
    root = createRoot(host); await render("");
    const trigger = host.querySelector<HTMLButtonElement>("button[role=combobox]")!;
    expect(trigger.id).toBe("field"); expect(trigger.getAttribute("aria-labelledby")).toBe("field-label"); expect(trigger.getAttribute("aria-required")).toBe("true"); expect(trigger.type).toBe("button");
    await render(kind === "supplier" ? "one" : kind === "model" ? "موديل" : "أحمر");
    expect(host.querySelector("#field")).toBe(trigger); expect(trigger.getAttribute("aria-labelledby")).toBe("field-label"); expect(change).not.toHaveBeenCalled();
  });
  it.each(["model", "color"])("names the %s manual input with a distinct derived id and retains disabled", async kind => {
    const component: any = kind === "model" ? ModelCombobox : ColorCombobox;
    const options = kind === "model" ? { models: [] } : { colors: [] };
    root = createRoot(host);
    await act(async () => root!.render(createElement(component, { ...options, id: `${kind}-field`, "aria-labelledby": `${kind}-label`, "aria-required": true, value: "manual", onValueChange: vi.fn(), disabled: true })));
    const input = host.querySelector<HTMLInputElement>("input")!;
    expect(input.id).toBe(`${kind}-field-manual`); expect(input.getAttribute("aria-labelledby")).toBe(`${kind}-label`); expect(input.getAttribute("aria-required")).toBe("true"); expect(input.disabled).toBe(true);
    expect(host.querySelector("button")!.id).not.toBe(input.id);
  });
});
