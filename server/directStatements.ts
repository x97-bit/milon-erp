import { TRPCError } from "@trpc/server";
import { and, asc, eq, gte, inArray, lte, or, sql } from "drizzle-orm";
import type { AnyMySqlColumn } from "drizzle-orm/mysql-core";
import { z } from "zod";
import { customerGuestSales } from "../drizzle/customerGuests";
import { storeCustomers } from "../drizzle/customerDirectorySchema";
import { businessDate, businessMonthStart } from "../shared/businessDate";
import { db, schema } from "./db";
import { customerDirectoryEnabled } from "./customerProfileGate";
import { customerWorkflowEnabled } from "./customerWorkflow";
import { userHasPermission } from "./permissionMiddleware";
import { protectedProcedure, router } from "./trpc";

export const DIRECT_SOURCE_LIMIT = 2000;
export const DIRECT_CHILD_LIMIT = 8000;
export function directDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value))
    return false;
  const date = new Date(`${value}T00:00:00Z`);
  return (
    Number(value.slice(0, 4)) >= 1000 &&
    Number.isFinite(date.getTime()) &&
    date.toISOString().slice(0, 10) === value
  );
}
const date = z.string().refine(directDate, "تاريخ غير صالح؛ استخدم YYYY-MM-DD");
export const directStatementsInput = z
  .object({ dateFrom: date.optional(), dateTo: date.optional() })
  .strict()
  .refine((v) => !v.dateFrom || !v.dateTo || v.dateFrom <= v.dateTo, {
    path: ["dateTo"],
    message: "نهاية الفترة تسبق بدايتها",
  });
export type DirectSections = {
  sales: boolean;
  returns: boolean;
  repairs: boolean;
  delivery: boolean;
  costs: boolean;
};
export type DirectKind = "sale" | "return" | "exchange" | "repair" | "delivery";
export type DirectChannel = "cash" | "electronic" | "uncollected" | "unknown";
export type DirectRow = {
  id: string;
  kind: DirectKind;
  date: string;
  reference: string;
  originalReference: string;
  audience: "guest" | "registered";
  identity: string;
  seller: string;
  employeeKey: string;
  currency: "IQD";
  amount: number;
  affectsDirectNet: boolean;
  channel: DirectChannel;
  direction: "in" | "out" | "neutral";
  quantity: number | null;
};
export type DirectSaleSource = {
  id: string;
  storeId: string;
  date: string;
  reference: string;
  status: string;
  type: string | null;
  profileId: string | null;
  validProfileId: string | null;
  profileCode: string | null;
  guestSaleId: string | null;
  iqd: number | null;
  usd: number | null;
  discount: number | null;
  payment: string | null;
  debtId: string | null;
  installmentId: string | null;
  deliveryId: string | null;
  companyId: string | null;
  seller: string;
  employeeId: string | null;
  userId: string;
};
export type DirectChangeSource = {
  id: string;
  storeId: string;
  saleId: string;
  date: string;
  status: string;
  iqd: number | null;
  usd: number | null;
  quantity?: number;
  originalItemId?: string;
  newItemId?: string | null;
  itemId?: string;
};
export type DirectItemSource = {
  id: string;
  storeId: string;
  saleId: string;
  name: string;
  productType: string;
  quantity: number;
  price: number | null;
  usd: number | null;
  cost?: number | null;
};
export type DirectRepairSource = {
  id: string;
  storeId: string;
  profileId: string | null;
  validProfileId: string | null;
  profileCode: string | null;
  date: string | null;
  status: string;
  charge: number | null;
};
export type DirectSources = {
  sales: DirectSaleSource[];
  returns: DirectChangeSource[];
  exchanges: DirectChangeSource[];
  items: DirectItemSource[];
  repairs: DirectRepairSource[];
};
export type DirectWarning =
  | "sourceDenied"
  | "ambiguousExcluded"
  | "usdExcluded"
  | "invalidExcluded"
  | "revisionUnavailable";
const whole = (v: unknown): v is number =>
  typeof v === "number" && Number.isSafeInteger(v);
const money = (v: unknown): v is number => whole(v) && v >= 0;
function channel(payment: string | null): DirectChannel {
  return payment === "cash"
    ? "cash"
    : ["card", "transfer", "zain_cash", "electronic"].includes(payment || "")
      ? "electronic"
      : "unknown";
}

/** Source events, NOT journal/till/debt receipts. Never subtract returnedQuantity
 * from an original sale, nor add replacement sale_items as new sales. Returns
 * never mutate sales.totalPriceDinar; exchanges do. All exchange history (even
 * outside the selected period) is therefore required to recover the original.
 * Strict item reconciliation excludes clamped/edited/ambiguous legacy invoices.
 */
export function buildDirectStatement(
  sources: DirectSources,
  storeId: string,
  from: string,
  to: string,
  sections: DirectSections,
) {
  const warnings = new Set<DirectWarning>();
  const excluded = { ambiguous: 0, usd: 0, invalid: 0, revision: 0 };
  if (
    !sections.sales ||
    !sections.returns ||
    !sections.repairs ||
    !sections.delivery
  )
    warnings.add("sourceDenied");
  const rows: DirectRow[] = [];
  const seen = new Set<string>();
  const inPeriod = (d: string) => d >= from && d <= to;
  const reject = (reason: keyof typeof excluded) => {
    excluded[reason]++;
    warnings.add(
      (
        {
          ambiguous: "ambiguousExcluded",
          usd: "usdExcluded",
          invalid: "invalidExcluded",
          revision: "revisionUnavailable",
        } as const
      )[reason],
    );
  };
  const products = new Map<
    string,
    {
      name: string;
      productType: string;
      units: number;
      invoices: Set<string>;
      grossIQD: number;
      costIQD?: number;
    }
  >();
  for (const sale of sections.sales ? sources.sales : []) {
    if (sale.storeId !== storeId || sale.status !== "posted") continue;
    if (!sale.id || seen.has(`sale:${sale.id}`)) {
      reject("invalid");
      continue;
    }
    seen.add(`sale:${sale.id}`);
    const profile = !!sale.profileId && sale.validProfileId === sale.profileId;
    const guest = sale.guestSaleId === sale.id;
    if (profile === guest || (!!sale.profileId && !profile)) {
      reject("ambiguous");
      continue;
    }
    if (sale.usd !== 0) {
      reject("usd");
      continue;
    }
    if (
      !directDate(sale.date) ||
      !/^S[NE]\d+$/.test(sale.reference) ||
      !money(sale.iqd) ||
      !money(sale.discount)
    ) {
      reject("invalid");
      continue;
    }
    const direct =
      sale.type === "cash" &&
      !sale.debtId &&
      !sale.installmentId &&
      !sale.deliveryId &&
      !sale.companyId;
    const delivery = sale.type === "delivery";
    if (guest && !direct && !delivery) {
      reject("ambiguous");
      continue;
    }
    if (
      !direct &&
      !delivery &&
      !["credit", "partial", "installment"].includes(sale.type || "")
    ) {
      reject("ambiguous");
      continue;
    }
    const changes = sections.returns
      ? sources.exchanges.filter(
          (e) =>
            e.storeId === storeId &&
            e.saleId === sale.id &&
            e.status === "completed",
        )
      : [];
    if (!sections.returns && sale.reference.startsWith("SE")) {
      reject("revision");
      continue;
    }
    const originalRef = `SN${sale.reference.slice(2)}`;
    const newIds = new Set(changes.map((e) => e.newItemId));
    const items = sources.items.filter(
      (i) => i.storeId === storeId && i.saleId === sale.id,
    );
    const originalItems = items.filter((i) => !newIds.has(i.id));
    const itemIds = new Set(items.map((i) => i.id));
    if (changes.some((e) => e.usd !== 0) || items.some((i) => i.usd !== 0)) {
      reject("usd");
      continue;
    }
    if (
      changes.length > 0 !== sale.reference.startsWith("SE") ||
      new Set(changes.map((e) => e.id)).size !== changes.length ||
      new Set(items.map((i) => i.id)).size !== items.length ||
      changes.some(
        (e) =>
          !e.id ||
          !whole(e.iqd) ||
          !directDate(e.date) ||
          e.date < sale.date ||
          !e.originalItemId ||
          !e.newItemId ||
          !itemIds.has(e.originalItemId) ||
          !itemIds.has(e.newItemId),
      ) ||
      !originalItems.length ||
      originalItems.some(
        (i) => !money(i.price) || !whole(i.quantity) || i.quantity < 1,
      )
    ) {
      reject("invalid");
      continue;
    }
    const original = sale.iqd - changes.reduce((sum, e) => sum + e.iqd!, 0);
    const gross = originalItems.reduce(
      (sum, i) => sum + i.price! * i.quantity,
      0,
    );
    if (
      !money(original) ||
      !money(gross) ||
      sale.discount > gross ||
      original !== gross - sale.discount
    ) {
      reject("revision");
      continue;
    }
    const common = {
      reference: sale.reference,
      originalReference: originalRef,
      audience: guest ? ("guest" as const) : ("registered" as const),
      identity: guest ? "" : sale.profileCode || sale.profileId!,
      seller: sale.seller,
      employeeKey: sale.employeeId || sale.userId,
      currency: "IQD" as const,
      channel: direct ? channel(sale.payment) : ("uncollected" as const),
    };
    if (direct && common.channel === "unknown") {
      reject("ambiguous");
      continue;
    }
    if (inPeriod(sale.date) && (direct || (delivery && sections.delivery))) {
      rows.push({
        ...common,
        id: sale.id,
        kind: direct ? "sale" : "delivery",
        date: sale.date,
        amount: original,
        affectsDirectNet: direct,
        direction: direct && original > 0 ? "in" : "neutral",
        quantity: originalItems.reduce((sum, i) => sum + i.quantity, 0),
      });
      if (direct)
        for (const item of originalItems) {
          const key = JSON.stringify([item.productType, item.name]);
          const p = products.get(key) ?? {
            name: item.name,
            productType: item.productType,
            units: 0,
            invoices: new Set<string>(),
            grossIQD: 0,
            ...(sections.costs ? { costIQD: 0 } : {}),
          };
          p.units += item.quantity;
          p.invoices.add(sale.id);
          p.grossIQD += item.price! * item.quantity;
          if (sections.costs) {
            if (money(item.cost) && p.costIQD !== undefined)
              p.costIQD += item.cost * item.quantity;
            else {
              delete p.costIQD;
              warnings.add("invalidExcluded");
            }
          }
          products.set(key, p);
        }
    }
    if (!sections.returns) continue;
    for (const [kind, events] of [
      ["return", sources.returns],
      ["exchange", changes],
    ] as const) {
      for (const event of events) {
        if (
          event.storeId !== storeId ||
          event.saleId !== sale.id ||
          event.status !== "completed"
        )
          continue;
        if (!directDate(event.date) || event.date < sale.date) {
          reject("invalid");
          continue;
        }
        if (!inPeriod(event.date)) continue;
        if (!event.id || seen.has(`${kind}:${event.id}`)) {
          reject("invalid");
          continue;
        }
        seen.add(`${kind}:${event.id}`);
        if (event.usd !== 0) {
          reject("usd");
          continue;
        }
        if (
          !(kind === "return" ? money(event.iqd) : whole(event.iqd)) ||
          (kind === "return" &&
            (!event.itemId ||
              !itemIds.has(event.itemId) ||
              !whole(event.quantity) ||
              event.quantity < 1))
        ) {
          reject("invalid");
          continue;
        }
        const amount =
          event.iqd === 0 ? 0 : kind === "return" ? -event.iqd! : event.iqd!;
        rows.push({
          ...common,
          id: event.id,
          kind,
          date: event.date,
          amount,
          affectsDirectNet: direct,
          direction: !direct
            ? "neutral"
            : amount > 0
              ? "in"
              : amount < 0
                ? "out"
                : "neutral",
          quantity: kind === "return" ? event.quantity! : 1,
        });
      }
    }
  }
  for (const repair of sections.repairs ? sources.repairs : []) {
    if (
      repair.storeId !== storeId ||
      !["completed", "delivered"].includes(repair.status)
    )
      continue;
    if (!repair.profileId || repair.validProfileId !== repair.profileId) {
      reject("ambiguous");
      continue;
    }
    if (
      !directDate(repair.date) ||
      !money(repair.charge) ||
      !repair.id ||
      seen.has(`repair:${repair.id}`)
    ) {
      reject("invalid");
      continue;
    }
    if (!inPeriod(repair.date)) continue;
    seen.add(`repair:${repair.id}`);
    rows.push({
      id: repair.id,
      kind: "repair",
      date: repair.date,
      reference: repair.id,
      originalReference: repair.id,
      audience: "registered",
      identity: repair.profileCode || repair.profileId,
      seller: "",
      employeeKey: "",
      currency: "IQD",
      amount: repair.charge,
      affectsDirectNet: false,
      channel: "unknown",
      direction: "neutral",
      quantity: null,
    });
  }
  rows.sort(
    (a, b) =>
      b.date.localeCompare(a.date) ||
      a.kind.localeCompare(b.kind) ||
      a.id.localeCompare(b.id),
  );
  const totals = {
    originalSalesIQD: 0,
    returnsIQD: 0,
    exchangeDeltaIQD: 0,
    netDirectIQD: 0,
    cashNetIQD: 0,
    electronicNetIQD: 0,
    saleCount: 0,
    returnCount: 0,
    exchangeCount: 0,
    repairCount: 0,
    repairChargesIQD: 0,
    deliveryCount: 0,
    deliveryInvoiceIQD: 0,
  };
  const employees = new Map<
    string,
    { key: string; seller: string; sales: number; netIQD: number }
  >();
  for (const row of rows) {
    if (row.kind === "sale") {
      totals.saleCount++;
      totals.originalSalesIQD += row.amount;
    }
    if (row.kind === "return") {
      totals.returnCount++;
      if (row.affectsDirectNet) totals.returnsIQD -= row.amount;
    }
    if (row.kind === "exchange") {
      totals.exchangeCount++;
      if (row.affectsDirectNet) totals.exchangeDeltaIQD += row.amount;
    }
    if (row.kind === "repair") {
      totals.repairCount++;
      totals.repairChargesIQD += row.amount;
    }
    if (row.kind === "delivery") {
      totals.deliveryCount++;
      totals.deliveryInvoiceIQD += row.amount;
    }
    if (row.affectsDirectNet) {
      totals.netDirectIQD += row.amount;
      if (row.channel === "cash") totals.cashNetIQD += row.amount;
      if (row.channel === "electronic") totals.electronicNetIQD += row.amount;
      const p = employees.get(row.employeeKey) ?? {
        key: row.employeeKey,
        seller: row.seller,
        sales: 0,
        netIQD: 0,
      };
      if (row.kind === "sale") p.sales++;
      p.netIQD += row.amount;
      employees.set(row.employeeKey, p);
    }
  }
  return {
    storeId,
    dateFrom: from,
    dateTo: to,
    timeZone: "Asia/Baghdad" as const,
    currency: "IQD" as const,
    sections,
    rows,
    totals,
    warnings: [...warnings],
    excluded,
    incomplete: warnings.size > 0,
    employees: [...employees.values()].sort((a, b) => b.netIQD - a.netIQD),
    products: [...products.values()]
      .map((p) => ({ ...p, invoices: p.invoices.size }))
      .sort((a, b) => b.grossIQD - a.grossIQD),
  };
}
export type DirectStatementResult = ReturnType<typeof buildDirectStatement>;

/** The write-workflow gate is not evidence that historical guest rows are absent.
 * Probe only optional schema metadata, after report/store/source authorization.
 * No cache or error fallback: a failed/partial probe must not become NULL evidence.
 */
async function storedGuestEvidenceAvailable(): Promise<boolean> {
  const columns = await db
    .select({ columnName: sql<string>`COLUMN_NAME` })
    .from(sql`information_schema.COLUMNS`)
    .where(sql`TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'customer_guest_sales'`)
    .limit(3);
  if (
    !Array.isArray(columns) ||
    columns.some(
      (column) => !column || !["store_id", "sale_id"].includes(column.columnName),
    )
  )
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: "تعذر التحقق من مخطط إثبات الضيف",
    });
  if (columns.length === 0) return false; // Directory-only legacy schema.
  if (
    columns.length !== 2 ||
    new Set(columns.map((column) => column.columnName)).size !== 2
  )
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: "مخطط إثبات الضيف غير مكتمل",
    });
  return true;
}

export const directStatementsRouter = router({
  report: protectedProcedure
    .input(directStatementsInput)
    .query(async ({ ctx, input }): Promise<DirectStatementResult> => {
      const storeId = ctx.user.storeId;
      if (!storeId || storeId.trim() !== storeId || storeId === "default")
        throw new TRPCError({
          code: "FORBIDDEN",
          message: "اختر متجراً فعّالاً",
        });
      if (!(await userHasPermission(ctx.user, "accountingView")))
        throw new TRPCError({
          code: "FORBIDDEN",
          message: "ليس لديك صلاحية عرض المحاسبة",
        });
      if (!customerDirectoryEnabled())
        throw new TRPCError({
          code: "PRECONDITION_FAILED",
          message: "دليل العملاء غير مفعّل؛ لا يمكن إثبات هوية البيع",
        });
      const [store] = await db
        .select({ id: schema.stores.id })
        .from(schema.stores)
        .where(
          and(eq(schema.stores.id, storeId), eq(schema.stores.isActive, true)),
        )
        .limit(1);
      if (!store || store.id !== storeId)
        throw new TRPCError({ code: "FORBIDDEN", message: "المتجر غير فعّال" });
      const to = input.dateTo ?? businessDate(),
        from = input.dateFrom ?? businessMonthStart(to);
      if (
        from > to ||
        new Date(`${to}T00:00:00Z`).getTime() -
          new Date(`${from}T00:00:00Z`).getTime() >
          366 * 86400000
      )
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "اختر فترة صحيحة لا تتجاوز ٣٦٧ يوماً",
        });
      const [
        salesView,
        returnsView,
        maintenanceView,
        purchasesView,
        reportsView,
      ] = await Promise.all(
        (
          [
            "salesView",
            "returnsView",
            "maintenanceView",
            "purchasesView",
            "reportsView",
          ] as const
        ).map((p) => userHasPermission(ctx.user, p)),
      );
      const sections: DirectSections = {
        sales: salesView,
        returns: salesView && returnsView,
        repairs: maintenanceView && customerWorkflowEnabled(),
        delivery: salesView,
        costs: salesView && purchasesView && reportsView,
      };
      const readGuestEvidence =
        sections.sales &&
        (customerWorkflowEnabled() || (await storedGuestEvidenceAvailable()));
      const {
        sales: s,
        returns: r,
        exchanges: e,
        saleItems: i,
        externalMaintenance: m,
      } = schema;
      const bounds = (column: AnyMySqlColumn) => [
        gte(column, from),
        lte(column, to),
      ];
      const activity = sections.returns
        ? [
            sql`EXISTS (SELECT 1 FROM ${r} WHERE ${r.storeId} = ${storeId} AND ${r.saleId} = ${s.id} AND ${r.status} = 'completed' AND ${r.returnDate} >= ${from} AND ${r.returnDate} <= ${to})`,
            sql`EXISTS (SELECT 1 FROM ${e} WHERE ${e.storeId} = ${storeId} AND ${e.saleId} = ${s.id} AND ${e.status} = 'completed' AND ${e.exchangeDate} >= ${from} AND ${e.exchangeDate} <= ${to})`,
          ]
        : [];
      const sales: DirectSaleSource[] = sections.sales
        ? await db
            .select({
              id: s.id,
              storeId: s.storeId,
              date: s.saleDate,
              reference: s.invoiceNumber,
              status: s.status,
              type: s.saleType,
              profileId: s.customerProfileId,
              validProfileId: storeCustomers.id,
              profileCode: storeCustomers.publicCode,
              guestSaleId: readGuestEvidence
                ? sql<
                    string | null
                  >`(SELECT ${customerGuestSales.saleId} FROM ${customerGuestSales} WHERE ${customerGuestSales.storeId} = ${storeId} AND ${customerGuestSales.saleId} = ${s.id})`
                : sql<null>`NULL`,
              iqd: s.totalPriceDinar,
              usd: s.totalPriceUSD,
              discount: s.discountAmount,
              payment: s.paymentMethod,
              debtId: s.linkedDebtId,
              installmentId: s.linkedInstallmentId,
              deliveryId: s.linkedDeliveryId,
              companyId: s.deliveryCompanyId,
              seller: s.sellerName,
              employeeId: s.performedByEmployeeId,
              userId: s.userId,
            })
            .from(s)
            .leftJoin(
              storeCustomers,
              and(
                eq(storeCustomers.storeId, storeId),
                eq(storeCustomers.id, s.customerProfileId),
              ),
            )
            .where(
              and(
                eq(s.storeId, storeId),
                eq(s.status, "posted"),
                or(and(...bounds(s.saleDate)), ...activity),
              ),
            )
            .orderBy(asc(s.id))
            .limit(DIRECT_SOURCE_LIMIT + 1)
        : [];
      function bounded(rows: unknown[], limit: number) {
        if (rows.length > limit)
          throw new TRPCError({
            code: "PRECONDITION_FAILED",
            message:
              "الفترة كبيرة؛ ضيّق التواريخ للحصول على تقرير كامل دون إجماليات مبتورة",
          });
      }
      bounded(sales, DIRECT_SOURCE_LIMIT);
      const ids = sales.map((sale) => sale.id);
      const [returns, exchanges, items, repairs] = await Promise.all([
        ids.length && sections.returns
          ? db
              .select({
                id: r.id,
                storeId: r.storeId,
                saleId: r.saleId,
                itemId: r.saleItemId,
                date: r.returnDate,
                status: r.status,
                iqd: r.refundAmountDinar,
                usd: r.refundAmountUSD,
                quantity: r.quantity,
              })
              .from(r)
              .where(
                and(
                  eq(r.storeId, storeId),
                  inArray(r.saleId, ids),
                  eq(r.status, "completed"),
                  ...bounds(r.returnDate),
                ),
              )
              .limit(DIRECT_CHILD_LIMIT + 1)
          : Promise.resolve([]),
        // Unfiltered history, bounded fail-closed: never normalise a revised invoice from a date/page slice.
        ids.length && sections.returns
          ? db
              .select({
                id: e.id,
                storeId: e.storeId,
                saleId: e.saleId,
                date: e.exchangeDate,
                status: e.status,
                iqd: e.priceDifferenceDinar,
                usd: e.priceDifferenceUSD,
                originalItemId: e.originalItemId,
                newItemId: e.newItemId,
              })
              .from(e)
              .where(
                and(
                  eq(e.storeId, storeId),
                  inArray(e.saleId, ids),
                  eq(e.status, "completed"),
                ),
              )
              .limit(DIRECT_CHILD_LIMIT + 1)
          : Promise.resolve([]),
        ids.length
          ? db
              .select({
                id: i.id,
                storeId: i.storeId,
                saleId: i.saleId,
                name: i.name,
                productType: i.productType,
                quantity: i.quantity,
                price: i.priceDinar,
                usd: i.priceUSD,
                ...(sections.costs ? { cost: i.purchaseCostDinar } : {}),
              })
              .from(i)
              .where(and(eq(i.storeId, storeId), inArray(i.saleId, ids)))
              .limit(DIRECT_CHILD_LIMIT + 1)
          : Promise.resolve([]),
        sections.repairs
          ? db
              .select({
                id: m.id,
                storeId: m.storeId,
                profileId: m.customerProfileId,
                validProfileId: storeCustomers.id,
                profileCode: storeCustomers.publicCode,
                date: m.completedDate,
                status: m.status,
                charge: m.chargeAmount,
              })
              .from(m)
              .leftJoin(
                storeCustomers,
                and(
                  eq(storeCustomers.storeId, storeId),
                  eq(storeCustomers.id, m.customerProfileId),
                ),
              )
              .where(
                and(
                  eq(m.storeId, storeId),
                  inArray(m.status, ["completed", "delivered"]),
                  ...bounds(m.completedDate),
                ),
              )
              .limit(DIRECT_SOURCE_LIMIT + 1)
          : Promise.resolve([]),
      ]);
      for (const child of [returns, exchanges, items])
        bounded(child, DIRECT_CHILD_LIMIT);
      bounded(repairs, DIRECT_SOURCE_LIMIT);
      return buildDirectStatement(
        { sales, returns, exchanges, items, repairs },
        storeId,
        from,
        to,
        sections,
      );
    }),
});
