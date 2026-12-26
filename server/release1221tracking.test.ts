import { beforeEach, describe, expect, it, vi } from "vitest";
import { generateDeliveryReceipt, generateIntakeReceipt, generateSimpleMaintenanceReceipt } from "../client/src/utils/maintenanceInvoiceTemplates";
import { buildPublicMaintenanceTimeline, buildPublicMaintenanceView, trackingTokenHash } from "./maintenanceTracking";

// Run the real portal procedures and Zod inputs, replacing all persistence and
// effect-producing dependencies. No real database, connection or service loads.
const h = vi.hoisted(() => ({
  rows: {} as Record<string, any[]>, reads: [] as string[], writes: [] as Array<{ table: string; value: any }>,
}));
vi.mock("./trpc", async () => {
  const { initTRPC } = await import("@trpc/server");
  const t = initTRPC.context<any>().create();
  return { router: t.router, publicProcedure: t.procedure };
});
vi.mock("./auth", () => ({ getRealClientIp: () => "192.0.2.11" }));
vi.mock("./maintenanceRouter", () => ({ replaceEstimatePartRequests: vi.fn() }));
vi.mock("./maintenanceWorkflow", () => ({ appendMaintenanceEvent: vi.fn(), assertMaintenanceTransition: vi.fn() }));
vi.mock("drizzle-orm", async original => ({
  ...await original<any>(),
  eq: (column: string, value: any) => ({ kind: "eq", column, value }),
  and: (...clauses: any[]) => ({ kind: "and", clauses }),
  gte: (column: string, value: any) => ({ kind: "gte", column, value }),
  desc: (column: string) => column,
}));
vi.mock("./db", () => {
  const names: Record<string, string[]> = {
    externalMaintenance: ["id", "storeId"],
    maintenanceTrackingAccesses: ["ipHash", "action", "createdAt", "repairLookupHash"],
    maintenanceTrackingSessions: ["id", "storeId", "externalMaintenanceId", "tokenHash", "revokedAt"],
    maintenanceEstimates: ["id", "version", "status", "totalAmount", "validUntil", "expectedDurationDays", "scopeSummary", "storeId", "externalMaintenanceId"],
    maintenanceEvents: ["eventType", "createdAt", "storeId", "maintenanceType", "maintenanceId"],
  };
  const schema = Object.fromEntries(Object.entries(names).map(([table, columns]) => [table, { table, ...Object.fromEntries(columns.map(key => [key, key])) }]));
  function matches(row: any, condition: any): boolean {
    if (condition.kind === "and") return condition.clauses.every((part: any) => matches(row, part));
    if (condition.kind === "eq") return row[condition.column] === condition.value;
    if (condition.kind === "gte") return row[condition.column] >= condition.value;
    // The sole non-structured predicate in these scenarios is the existing
    // revokedAt IS NULL condition when revoking this repair's prior sessions.
    if (condition.constructor?.name === "SQL") return row.revokedAt == null;
    throw new Error("Unsupported synthetic predicate");
  }
  const db: any = {
    select: (projection?: any) => {
      let table: string, condition: any, cap: number | undefined;
      const chain: any = {
        from: (value: any) => { table = value.table; return chain; },
        where: (value: any) => { condition = value; return chain; },
        limit: (value: number) => { cap = value; return chain; },
        orderBy: () => chain,
        then: (resolve: any, reject: any) => {
          h.reads.push(table);
          let rows = (h.rows[table] || []).filter(row => matches(row, condition));
          if (projection?.count) rows = [{ count: rows.length }];
          else if (projection) rows = rows.map(row => Object.fromEntries(Object.entries(projection).map(([key, column]) => [key, row[column as string]])));
          return Promise.resolve(cap === undefined ? rows : rows.slice(0, cap)).then(resolve, reject);
        },
      };
      return chain;
    },
    insert: (table: any) => ({ values: async (value: any) => {
      h.writes.push({ table: table.table, value });
      (h.rows[table.table] ||= []).push(value);
    } }),
    update: (table: any) => ({ set: (value: any) => ({ where: async (condition: any) => {
      for (const row of h.rows[table.table] || []) if (matches(row, condition)) Object.assign(row, value);
    } }) }),
    transaction: async (operation: any) => operation(db),
  };
  return { db, schema };
});

import { maintenancePortalRouter } from "./maintenancePortalRouter";
const settings: any = { storeNameArabic: "متجر اختبار", storeNameEnglish: "Test", phone: "", logoUrl: "" };
const first = { id: "AbCdEf12-request-A-000001", storeId: "store-A", customerPhone: "07701234567", deviceModel: "Synthetic phone", receivedDate: "2026-12-21", status: "received", customerName: "Synthetic customer", chargeAmount: 1000 };
const second = { ...first, id: "AbCdEf12-request-B-000002", storeId: "store-B" };
const caller = () => maintenancePortalRouter.createCaller({ req: { headers: { "user-agent": "Synthetic fixture" } }, res: {}, user: null } as any);
const fullId = (html: string) => html.match(/<bdi data-repair-tracking-id[^>]*>([^<]*)<\/bdi>/)?.[1];
const sessionWrites = () => h.writes.filter(write => write.table === "maintenanceTrackingSessions");

beforeEach(() => {
  h.rows = { externalMaintenance: [{ ...first }, { ...second }], maintenanceTrackingAccesses: [], maintenanceTrackingSessions: [], maintenanceEstimates: [], maintenanceEvents: [] };
  h.reads = [];
  h.writes = [];
});

describe("release 1221 exact receipt tracking", () => {
  const templates = [
    ["simple intake", (item: any) => generateSimpleMaintenanceReceipt(item, settings)],
    ["simple delivery", (item: any) => generateSimpleMaintenanceReceipt(item, settings, true)],
    ["legacy intake", (item: any) => generateIntakeReceipt(item, settings)],
    ["legacy delivery", (item: any) => generateDeliveryReceipt(item, settings)],
  ] as const;
  it.each(templates)("prints a server-accepted exact identifier in %s, without an unsafe shared-prefix match", async (_, render) => {
    const html = render(first);
    expect(fullId(html)).toBe(first.id);
    expect(html).toContain(first.id.slice(0, 8).toUpperCase());
    const result = await caller().verify({ repairId: fullId(html)!, phoneSuffix: "4567" });
    expect(result.expiresInSeconds).toBe(900);
    expect(result.token.length).toBeGreaterThanOrEqual(32);
    expect(sessionWrites()).toHaveLength(1);
    expect(sessionWrites()[0].value).toMatchObject({ storeId: "store-A", externalMaintenanceId: first.id, tokenHash: trackingTokenHash(result.token) });
    expect(sessionWrites()[0].value).not.toHaveProperty("token");
    const block = html.match(/<section data-repair-tracking[\s\S]*?<\/section>/)![0];
    for (const locale of ["ar", "en", "ckb"]) expect(block).toContain(`lang="${locale}"`);
    expect(block).not.toContain(first.customerPhone);
    expect(block).not.toContain("4567");
    expect(block).not.toContain(result.token);
    expect(block).not.toMatch(/href=|src=|\?phone|\?token/);
  });

  it.each(["MNT-ABCDEF12", "AbCdEf12", "nonexistent-request-0001"])("does not resolve partial or receipt identifiers: %s", async repairId => {
    await expect(caller().verify({ repairId, phoneSuffix: "4567" })).rejects.toMatchObject({ code: "NOT_FOUND", message: "تعذر التحقق من بيانات طلب الصيانة" });
    expect(sessionWrites()).toHaveLength(0);
  });

  it("resolves the other full ID to its own store despite a shared prefix and phone suffix", async () => {
    const html = generateSimpleMaintenanceReceipt(second, settings);
    await caller().verify({ repairId: fullId(html)!, phoneSuffix: "4567" });
    expect(sessionWrites()[0].value).toMatchObject({ storeId: "store-B", externalMaintenanceId: second.id });
  });

  it("gives the same generic denial for a wrong suffix as for a nonexistent exact ID", async () => {
    await expect(caller().verify({ repairId: first.id, phoneSuffix: "9999" })).rejects.toMatchObject({ code: "NOT_FOUND", message: "تعذر التحقق من بيانات طلب الصيانة" });
    await expect(caller().verify({ repairId: "unknown-exact-request", phoneSuffix: "4567" })).rejects.toMatchObject({ code: "NOT_FOUND", message: "تعذر التحقق من بيانات طلب الصيانة" });
    expect(sessionWrites()).toHaveLength(0);
    for (const write of h.writes) {
      expect(write.value).not.toHaveProperty("customerPhone");
      expect(write.value).not.toHaveProperty("phoneSuffix");
      expect(write.value).not.toHaveProperty("storeId", "store-A");
    }
  });

  it.each([
    { repairId: first.id, phoneSuffix: "07701234567" },
    { repairId: first.id, phoneSuffix: "٤٥٦٧" },
    { repairId: first.id, phoneSuffix: "4567", storeId: "store-B" },
    { repairId: first.id + "x".repeat(65), phoneSuffix: "4567" },
  ])("keeps strict validation and never reads persistence for invalid input %#", async input => {
    await expect(caller().verify(input as any)).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(h.reads).toHaveLength(0);
    expect(h.writes).toHaveLength(0);
  });

  it("retains persistent throttling before exact repair lookup", async () => {
    h.rows.maintenanceTrackingAccesses = Array.from({ length: 8 }, () => ({ ipHash: "ignored", action: "verify", repairLookupHash: "unused", createdAt: new Date() }));
    // Use the actual namespace hash, not a bypass in the synthetic predicate.
    const { hashTrackingValue } = await import("./maintenanceTracking");
    for (const row of h.rows.maintenanceTrackingAccesses) row.ipHash = hashTrackingValue("maintenance-portal-ip-v1", "192.0.2.11");
    await expect(caller().verify({ repairId: first.id, phoneSuffix: "4567" })).rejects.toMatchObject({ code: "TOO_MANY_REQUESTS" });
    expect(h.reads).not.toContain("externalMaintenance");
    expect(sessionWrites()).toHaveLength(0);
  });

  it("escapes the full identifier without truncating or changing its case", () => {
    const id = 'AbCdEf12-<script>"&';
    const html = generateSimpleMaintenanceReceipt({ ...first, id }, settings);
    expect(fullId(html)).toBe("AbCdEf12-&lt;script&gt;&quot;&amp;");
    expect(html).not.toContain(id);
    expect(html).toContain("overflow-wrap:anywhere");
  });

  it("does not invent a tracking ID for an unsaved record", () => {
    const html = generateSimpleMaintenanceReceipt({ ...first, id: undefined }, settings);
    expect(fullId(html)).toBeUndefined();
  });
});

describe("release 1221 simple public timeline", () => {
  it("shows only explicit simple lifecycle events and shared delivery, preserving dates and stripping private payloads", () => {
    const types = ["simple_received", "simple_updated", "simple_started", "simple_completed", "delivered", "simple_cancelled"];
    const events = types.map((eventType, index) => ({ eventType, createdAt: new Date(`2026-12-21T0${index}:00:00Z`), reason: "PRIVATE REASON", metadata: { pricing: { actualPartCost: 75000 }, customerPhone: first.customerPhone }, performedByUserId: "PRIVATE EMPLOYEE" }));
    const allEvents = [...events, { eventType: "simple_private_future", createdAt: new Date(), reason: "SECRET" }, { eventType: "technician_assigned", createdAt: new Date(), reason: "SECRET" }];
    const timeline = buildPublicMaintenanceTimeline(allEvents);
    expect(timeline.map(item => item.label)).toEqual(["تم استلام طلب الصيانة", "تم تحديث طلب الصيانة", "بدأ الفحص أو الإصلاح", "اكتمل عمل الفني", "تم تسليم الجهاز", "تم إلغاء طلب الصيانة"]);
    expect(timeline.map(item => item.occurredAt)).toEqual(events.map(item => item.createdAt));
    for (const item of timeline) expect(Object.keys(item)).toEqual(["label", "occurredAt"]);
    expect(JSON.stringify(timeline)).not.toMatch(/PRIVATE|SECRET|pricing|75000|07701234567|performedBy/);
  });

  it("reads the session's exact repair and store only and never publishes other stores' events or private repair fields", async () => {
    const { token } = await caller().verify({ repairId: first.id, phoneSuffix: "4567" });
    h.rows.maintenanceEvents = [
      { storeId: "store-A", maintenanceId: first.id, maintenanceType: "external", eventType: "simple_started", createdAt: new Date() },
      { storeId: "store-B", maintenanceId: first.id, maintenanceType: "external", eventType: "simple_cancelled", createdAt: new Date() },
      { storeId: "store-A", maintenanceId: first.id, maintenanceType: "internal", eventType: "simple_cancelled", createdAt: new Date() },
      { storeId: "store-A", maintenanceId: second.id, maintenanceType: "external", eventType: "simple_cancelled", createdAt: new Date() },
    ];
    const view = await caller().view({ token });
    expect(view.repairReference).toBe(first.id);
    expect(view.timeline.map(item => item.label)).toEqual(["بدأ الفحص أو الإصلاح"]);
    expect(JSON.stringify(view)).not.toMatch(/customerPhone|customerName|partsCost|storeId|07701234567/);
    h.rows.maintenanceTrackingSessions[0].expiresAt = new Date(0);
    await expect(caller().view({ token })).rejects.toMatchObject({ code: "UNAUTHORIZED" });
  });

  it("keeps simple completion distinct from a QA event or customer estimate decision", () => {
    const view = buildPublicMaintenanceView({ repair: { id: first.id, deviceModel: first.deviceModel, status: "completed" }, events: [{ eventType: "simple_completed", createdAt: new Date() }], estimate: null });
    expect(view.statusLabel).toBe("جاهز للاستلام");
    expect(view.estimate).toBeNull();
    expect(view.timeline[0].label).not.toMatch(/الجودة|الموافقة|عرض السعر/);
  });
});
