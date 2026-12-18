import { beforeAll, afterAll, describe, expect, it, vi } from "vitest";
import { and, eq, inArray } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import { assertDatabaseIntegrationEnvironment } from "../vitest.integration.config";

const enabled = process.env.RUN_LOCAL_MAINTENANCE_CUSTOMER_ACCOUNT_TEST === "1";
if (enabled) {
  const parsed = new URL(assertDatabaseIntegrationEnvironment());
  if (
    parsed.hostname !== "127.0.0.1" ||
    parsed.port !== "3307" ||
    parsed.pathname !== "/milon_maintenance_grouped_20261028_test" ||
    parsed.username !== "milon_maintenance_group_runner"
  ) {
    throw new Error(
      "Maintenance integration accepts its new isolated localhost test database only."
    );
  }
}
// Optional cache is deliberately unavailable: every financial read/write still uses real MySQL.
vi.mock("./infrastructure/redis", () => ({
  getRedis: () => {
    throw new Error("Synthetic SQL cache unavailable");
  },
}));

describe.skipIf(!enabled)(
  "maintenance customer account — real isolated MySQL",
  () => {
    let db: any, schema: any, pool: any, router: any;
    let today = "",
      snapshot: (amount: number) => string;
    const suffix = randomUUID().slice(0, 8);
    const storeA = `mg-a-${suffix}`,
      storeB = `mg-b-${suffix}`;
    const managerA = `mg-owner-a-${suffix}`,
      managerB = `mg-owner-b-${suffix}`;
    let serial = 0;
    const ctx = (storeId = storeA, userId = managerA) => ({
      req: { socket: { remoteAddress: "127.0.0.1" } },
      res: {},
      user: {
        userId,
        storeId,
        role: "store_admin",
        name: "Synthetic maintenance owner",
      },
    });
    const api = (storeId = storeA, userId = managerA) =>
      router.createCaller(ctx(storeId, userId));
    const phoneKey = (phone: string) => ({
      kind: "phone" as const,
      normalizedPhone: phone.replace(/\D/g, ""),
    });
    const nextPhone = () => `07701${String(++serial).padStart(6, "0")}`;
    async function seedRepairs(
      phone: string | null,
      amounts: number[],
      storeId = storeA
    ) {
      const ids = amounts.map((_, i) => `mg-repair-${suffix}-${++serial}-${i}`);
      await db.insert(schema.externalMaintenance).values(
        ids.map((id, i) => ({
          id,
          storeId,
          customerName: "زبون مختبر الصيانة",
          customerPhone: phone,
          deviceModel: `جهاز صناعي ${i + 1}`,
          issueDescription: "عطل صناعي للاختبار فقط",
          receivedDate: today,
          completedDate: today,
          status: "completed",
          chargeAmount: amounts[i],
          partCost: 0,
          laborCost: 0,
          workflowTemplateSnapshot: snapshot(amounts[i]),
        }))
      );
      return ids;
    }
    async function counts() {
      const out: Record<string, number> = {};
      for (const key of [
        "debtPayments",
        "debtTransactions",
        "cashRegisterTransactions",
        "journalEntries",
        "maintenanceEvents",
      ]) {
        const rows =
          key === "debtPayments" || key === "debtTransactions"
            ? await db
                .select({ id: schema[key].id })
                .from(schema[key])
                .innerJoin(
                  schema.debts,
                  eq(schema[key].debtId, schema.debts.id)
                )
                .where(eq(schema.debts.storeId, storeA))
            : await db
                .select()
                .from(schema[key])
                .where(eq(schema[key].storeId, storeA));
        out[key] = rows.length;
      }
      return out;
    }
    async function repairRows(ids: string[]) {
      return db
        .select()
        .from(schema.externalMaintenance)
        .where(
          and(
            eq(schema.externalMaintenance.storeId, storeA),
            inArray(schema.externalMaintenance.id, ids)
          )
        );
    }
    async function settle(
      phone: string,
      ids: string[],
      method: "cash" | "card" | "credit"
    ) {
      const preview = await api().customerAccounts.previewSettlement({
        customerKey: phoneKey(phone),
        selectionMode: "selected",
        maintenanceIds: ids,
        paymentMethod: method,
        confirmSelectedRepairWithoutPhone: false,
      });
      const input = {
        requestId: randomUUID(),
        previewRevision: preview.previewRevision,
        plan: preview.plan,
        confirmSelectedRepairWithoutPhone: false,
      };
      const receipt = await api().customerAccounts.executeSettlement(input);
      return { preview, input, receipt };
    }
    async function debtPreview(phone: string, selectedIds?: string[]) {
      return api().customerAccounts.previewDebtPayment({
        customerKey: phoneKey(phone),
        selectionMode: selectedIds ? "selected" : "all_remaining",
        paymentMethod: "cash",
        targets: selectedIds
          ? selectedIds.map(maintenanceId => ({
              target: "repair",
              maintenanceId,
            }))
          : [],
        confirmSelectedRepairWithoutPhone: false,
      });
    }
    async function collect(phone: string, selectedIds?: string[]) {
      const preview = await debtPreview(phone, selectedIds);
      const input = {
        requestId: randomUUID(),
        previewRevision: preview.previewRevision,
        plan: preview.plan,
        confirmSelectedRepairWithoutPhone: false,
      };
      const receipt = await api().customerAccounts.executeDebtPayment(input);
      return { preview, input, receipt };
    }
    async function rejectsWithoutEffects(operation: () => Promise<unknown>) {
      const before = await counts();
      const result = await operation().then(
        () => ({ success: true as const }),
        error => ({ success: false as const, error })
      );
      expect(result.success).toBe(false);
      if (!result.success) expect(result.error).toBeInstanceOf(TRPCError);
      expect(await counts()).toEqual(before);
    }
    async function invoiceAll(phone: string, maintenanceIds?: string[]) {
      let page = await api().customerAccounts.invoice({
        customerKey: phoneKey(phone),
        maintenanceIds,
        lineLimit: 2,
      });
      const first = page,
        lines = [...page.lines],
        cursors = new Set<string>();
      while (!page.linesComplete) {
        expect(page.nextLineCursor).toBeTruthy();
        expect(cursors.has(page.nextLineCursor)).toBe(false);
        cursors.add(page.nextLineCursor);
        page = await api().customerAccounts.invoice({
          customerKey: phoneKey(phone),
          maintenanceIds,
          lineLimit: 2,
          lineCursor: page.nextLineCursor,
          snapshotRevision: first.snapshotRevision,
        });
        expect(page.snapshotRevision).toBe(first.snapshotRevision);
        expect(page.totals).toEqual(first.totals);
        lines.push(...page.lines);
      }
      return { ...first, lines, linesComplete: true, nextLineCursor: null };
    }
    beforeAll(async () => {
      ({ db, schema, pool } = await import("./db"));
      ({ externalMaintenanceRouter: router } =
        await import("./maintenanceRouter"));
      expect(
        router._def.procedures["customerAccounts.previewSettlement"]._def.type
      ).toBe("mutation");
      expect(
        router._def.procedures["customerAccounts.previewDebtPayment"]._def.type
      ).toBe("mutation");
      const { businessDate } = await import("../shared/businessDate");
      today = businessDate();
      const { createSimpleMaintenanceSnapshot } =
        await import("../shared/simpleMaintenance");
      snapshot = amount =>
        JSON.stringify(
          createSimpleMaintenanceSnapshot({
            partSource: "none",
            quantity: 1,
            partCharge: 0,
            laborCharge: amount,
            actualPartCost: null,
            actualLaborCost: 0,
            chargeAmount: amount,
          })
        );
      await db.insert(schema.stores).values([
        {
          id: storeA,
          name: "Synthetic maintenance A",
          slug: storeA,
          ownerOpenId: managerA,
        },
        {
          id: storeB,
          name: "Synthetic maintenance B",
          slug: storeB,
          ownerOpenId: managerB,
        },
      ]);
      await db
        .insert(schema.cashRegisterSessions)
        .values({
          id: `mg-till-${suffix}`,
          storeId: storeA,
          openedBy: managerA,
          sessionDate: today,
          status: "open",
          openingBalanceIQD: 0,
        });
    }, 60_000);
    afterAll(async () => {
      await pool?.end();
    });

    it("four devices: one already cash-paid, three source-backed credit; selected then all remaining, one effect per receipt", async () => {
      const phone = nextPhone(),
        ids = await seedRepairs(phone, [10_000, 20_000, 30_000, 40_000]);
      await settle(phone, [ids[0]], "cash");
      const beforeCredit = await counts();
      const credit = await settle(phone, ids.slice(1), "credit");
      const afterCredit = await counts();
      expect(afterCredit.debtPayments).toBe(beforeCredit.debtPayments);
      expect(afterCredit.cashRegisterTransactions).toBe(
        beforeCredit.cashRegisterTransactions
      );
      expect(afterCredit.debtTransactions - beforeCredit.debtTransactions).toBe(
        3
      );
      expect(
        (await repairRows(ids.slice(1))).every(
          (r: any) => r.paymentMethod === "credit" && r.status === "delivered"
        )
      ).toBe(true);
      const account = await api().customerAccounts.get({
        customerKey: phoneKey(phone),
        deviceLimit: 2,
      });
      expect(account.account.totals).toMatchObject({
        deviceCount: 4,
        serviceTotalIqd: 100_000,
        statementPaidIqd: 10_000,
        statementRemainingIqd: 90_000,
      });
      expect(account.devicesComplete).toBe(false);
      const fullSyntheticAccount = await api().customerAccounts.get({
        customerKey: phoneKey(phone),
        deviceLimit: 50,
      });
      fs.writeFileSync(
        "../SYNTHETIC_SOURCE_ACCOUNT.json",
        JSON.stringify(fullSyntheticAccount, null, 2) + "\n",
        { mode: 0o600 }
      );
      fs.writeFileSync(
        "../SYNTHETIC_SOURCE_INVOICE_UNPAID.json",
        JSON.stringify(await invoiceAll(phone), null, 2) + "\n",
        { mode: 0o600 }
      );
      fs.writeFileSync(
        "../SYNTHETIC_DEBT_PREVIEW.json",
        JSON.stringify(await debtPreview(phone), null, 2) + "\n",
        { mode: 0o600 }
      );
      const beforeSelected = await counts();
      const selected = await collect(phone, [ids[1]]);
      const afterSelected = await counts();
      expect(selected.receipt.totalIqd).toBe(20_000);
      expect(
        afterSelected.cashRegisterTransactions -
          beforeSelected.cashRegisterTransactions
      ).toBe(1);
      expect(afterSelected.journalEntries - beforeSelected.journalEntries).toBe(
        1
      );
      const replay = await api().customerAccounts.executeDebtPayment(
        selected.input
      );
      expect(replay.alreadyApplied).toBe(true);
      expect(await counts()).toEqual(afterSelected);
      const beforeAll = await counts();
      const all = await collect(phone);
      const afterAll = await counts();
      expect(all.receipt.totalIqd).toBe(70_000);
      expect(
        afterAll.cashRegisterTransactions - beforeAll.cashRegisterTransactions
      ).toBe(1);
      expect(afterAll.journalEntries - beforeAll.journalEntries).toBe(1);
      const paid = await api().customerAccounts.get({
        customerKey: phoneKey(phone),
        deviceLimit: 50,
      });
      expect(paid.account.totals).toMatchObject({
        statementPaidIqd: 100_000,
        statementRemainingIqd: 0,
      });
      expect(
        (await repairRows(ids.slice(1))).every(
          (r: any) => r.paymentMethod === "credit" && r.status === "delivered"
        )
      ).toBe(true);
      const beforePrint = await counts(),
        doc = await invoiceAll(phone);
      expect(doc.lines).toHaveLength(4);
      expect(doc.totals.statementPaidIqd).toBe(100_000);
      expect(await counts()).toEqual(beforePrint);
      fs.writeFileSync(
        "../SYNTHETIC_SOURCE_INVOICE.json",
        JSON.stringify(doc, null, 2) + "\n",
        { mode: 0o600 }
      );
      const selectedDoc = await invoiceAll(phone, [ids[0], ids[2]]);
      expect(selectedDoc.lines.map((x: any) => x.maintenanceId).sort()).toEqual(
        [ids[0], ids[2]].sort()
      );
      expect(selectedDoc.totals).toMatchObject({
        deviceCount: 2,
        serviceTotalIqd: 40_000,
        statementPaidIqd: 40_000,
        statementRemainingIqd: 0,
      });
      expect(credit.receipt.debtTransactionIds).toHaveLength(3);
    }, 60_000);

    it("receipt verification reads only original settled and collected effects, and never executes an unconfirmed intent", async () => {
      const phone = nextPhone();
      const ids = await seedRepairs(phone, [13000, 17000]);
      const accounts = api().customerAccounts;
      expect(router._def.procedures["customerAccounts.receiptStatus"]._def.type).toBe("query");
      const preview = await accounts.previewSettlement({
        customerKey: phoneKey(phone), selectionMode: "selected",
        maintenanceIds: ids, paymentMethod: "credit",
        confirmSelectedRepairWithoutPhone: false,
      });
      const requestId = randomUUID();
      const check = { requestId, operation: "settlement", previewRevision: preview.previewRevision };
      const pending = { status: "unconfirmed" };
      const before = await counts();
      const ready = await repairRows(ids);
      expect(await accounts.receiptStatus(check)).toEqual(pending);
      expect(await accounts.receiptStatus(check)).toEqual(pending);
      expect(await counts()).toEqual(before);
      expect(await repairRows(ids)).toEqual(ready);
      const credit = await accounts.executeSettlement({ ...preview, requestId, confirmSelectedRepairWithoutPhone: false });
      const afterCredit = await counts();
      expect(await accounts.receiptStatus(check)).toEqual({status: "applied", receiptId: credit.receiptId});
      expect(await api(storeB, managerB).customerAccounts.receiptStatus(check)).toEqual(pending);
      expect(await accounts.receiptStatus({...check, operation: "debt_payment"})).toEqual(pending);
      expect(await accounts.receiptStatus({...check, previewRevision: "0".repeat(64)})).toEqual(pending);
      expect(await accounts.receiptStatus({...check, requestId: randomUUID()})).toEqual(pending);
      expect(await counts()).toEqual(afterCredit);
      const paid = await collect(phone, [ids[0]]);
      const paidCheck = {operation: "debt_payment", requestId: paid.input.requestId, previewRevision: paid.input.previewRevision};
      const afterPaid = await counts();
      const delivered = await repairRows(ids);
      for (let n = 0; n < 2; n++) {
        expect(await accounts.receiptStatus(paidCheck)).toEqual({status: "applied", receiptId: paid.receipt.receiptId});
        expect(await accounts.receiptStatus({...paidCheck, previewRevision: check.previewRevision})).toEqual(pending);
        expect(await api(storeB, managerB).customerAccounts.receiptStatus(paidCheck)).toEqual(pending);
      }
      expect(await counts()).toEqual(afterPaid);
      expect(await repairRows(ids)).toEqual(delivered);
    }, 60_000);

    it("grouped ready cash/card posts shared IDs and exact one journal/cash, not loops per device", async () => {
      const phone = nextPhone(),
        ids = await seedRepairs(phone, [11_000, 22_000, 33_000]);
      const before = await counts();
      const result = await settle(phone, ids, "cash");
      const after = await counts();
      expect(result.receipt.totalIqd).toBe(66_000);
      expect(
        after.cashRegisterTransactions - before.cashRegisterTransactions
      ).toBe(1);
      expect(after.journalEntries - before.journalEntries).toBe(1);
      const rows = await repairRows(ids);
      expect(new Set(rows.map((r: any) => r.cashTransactionId)).size).toBe(1);
      expect(new Set(rows.map((r: any) => r.journalEntryId)).size).toBe(1);
      const phone2 = nextPhone(),
        ids2 = await seedRepairs(phone2, [12_000, 24_000]);
      const beforeCard = await counts();
      await settle(phone2, ids2, "card");
      const afterCard = await counts();
      expect(afterCard.cashRegisterTransactions).toBe(
        beforeCard.cashRegisterTransactions
      );
      expect(afterCard.journalEntries - beforeCard.journalEntries).toBe(1);
    }, 60_000);

    it("closed till rolls back all ready-device financial and lifecycle changes", async () => {
      const phone = nextPhone(),
        ids = await seedRepairs(phone, [13_000, 26_000]);
      const preview = await api().customerAccounts.previewSettlement({
        customerKey: phoneKey(phone),
        selectionMode: "selected",
        maintenanceIds: ids,
        paymentMethod: "cash",
      });
      await db
        .update(schema.cashRegisterSessions)
        .set({ status: "closed" })
        .where(eq(schema.cashRegisterSessions.storeId, storeA));
      try {
        await rejectsWithoutEffects(() =>
          api().customerAccounts.executeSettlement({
            requestId: randomUUID(),
            previewRevision: preview.previewRevision,
            plan: preview.plan,
          })
        );
        expect(
          (await repairRows(ids)).every(
            (r: any) =>
              r.status === "completed" &&
              !r.cashTransactionId &&
              !r.journalEntryId
          )
        ).toBe(true);
      } finally {
        await db
          .update(schema.cashRegisterSessions)
          .set({ status: "open" })
          .where(eq(schema.cashRegisterSessions.storeId, storeA));
      }
    }, 60_000);

    it("closed accounting period rejects original credit delivery before any debt increase", async () => {
      const phone = nextPhone(),
        ids = await seedRepairs(phone, [14_000]);
      const preview = await api().customerAccounts.previewSettlement({
        customerKey: phoneKey(phone),
        selectionMode: "selected",
        maintenanceIds: ids,
        paymentMethod: "credit",
      });
      const periodId = `mg-closed-${suffix}`;
      await db
        .insert(schema.accountingPeriods)
        .values({
          id: periodId,
          storeId: storeA,
          periodStart: today,
          periodEnd: today,
          status: "closed",
        });
      try {
        await rejectsWithoutEffects(() =>
          api().customerAccounts.executeSettlement({
            requestId: randomUUID(),
            previewRevision: preview.previewRevision,
            plan: preview.plan,
          })
        );
        expect((await repairRows(ids))[0].status).toBe("completed");
      } finally {
        await db
          .delete(schema.accountingPeriods)
          .where(eq(schema.accountingPeriods.id, periodId));
      }
    }, 60_000);

    it("stale or edited plans and changed reused payloads cannot move money", async () => {
      const phone = nextPhone(),
        ids = await seedRepairs(phone, [15_000, 25_000]);
      await settle(phone, ids, "credit");
      const stale = await debtPreview(phone);
      await collect(phone, [ids[0]]);
      await rejectsWithoutEffects(() =>
        api().customerAccounts.executeDebtPayment({
          requestId: randomUUID(),
          previewRevision: stale.previewRevision,
          plan: stale.plan,
        })
      );
      const fresh = await debtPreview(phone);
      await rejectsWithoutEffects(() =>
        api().customerAccounts.executeDebtPayment({
          requestId: randomUUID(),
          previewRevision: fresh.previewRevision,
          plan: { ...fresh.plan, totalIqd: fresh.plan.totalIqd + 1 },
        })
      );
      const receipt = await collect(phone);
      await rejectsWithoutEffects(() =>
        api().customerAccounts.executeDebtPayment({
          ...receipt.input,
          plan: { ...receipt.input.plan, paymentMethod: "card" },
        })
      );
    }, 60_000);

    it("concurrent same UUID returns original receipt once and two fresh stale contenders cannot double-pay", async () => {
      const phone = nextPhone(),
        ids = await seedRepairs(phone, [17_000, 23_000]);
      await settle(phone, ids, "credit");
      const preview = await debtPreview(phone),
        input = {
          requestId: randomUUID(),
          previewRevision: preview.previewRevision,
          plan: preview.plan,
        };
      const before = await counts();
      const results = await Promise.all([
        api().customerAccounts.executeDebtPayment(input),
        api().customerAccounts.executeDebtPayment(input),
      ]);
      const after = await counts();
      expect(new Set(results.map(r => r.receiptId)).size).toBe(1);
      expect(results.filter(r => r.alreadyApplied)).toHaveLength(1);
      expect(
        after.cashRegisterTransactions - before.cashRegisterTransactions
      ).toBe(1);
      expect(after.journalEntries - before.journalEntries).toBe(1);
      const phone2 = nextPhone(),
        ids2 = await seedRepairs(phone2, [19_000]);
      await settle(phone2, ids2, "credit");
      const p2 = await debtPreview(phone2),
        b2 = await counts();
      const contenders = await Promise.allSettled([
        api().customerAccounts.executeDebtPayment({
          requestId: randomUUID(),
          previewRevision: p2.previewRevision,
          plan: p2.plan,
        }),
        api().customerAccounts.executeDebtPayment({
          requestId: randomUUID(),
          previewRevision: p2.previewRevision,
          plan: p2.plan,
        }),
      ]);
      expect(contenders.filter(r => r.status === "fulfilled")).toHaveLength(1);
      const a2 = await counts();
      expect(a2.cashRegisterTransactions - b2.cashRegisterTransactions).toBe(1);
      expect(a2.journalEntries - b2.journalEntries).toBe(1);
    }, 60_000);

    it("real repeatable-read fallback still rejects the second stale writer through the atomic balance fence", async () => {
      const phone = nextPhone(),
        ids = await seedRepairs(phone, [35_000]);
      await settle(phone, ids, "credit");
      const preview = await debtPreview(phone),
        before = await counts();
      const originalTransaction = db.transaction.bind(db);
      // The only fixture override is isolation configuration; queries, locks,
      // finance effects, rollback and two connections all remain actual MySQL.
      const isolation = vi
        .spyOn(db, "transaction")
        .mockImplementation((callback: any) =>
          originalTransaction(callback, { isolationLevel: "repeatable read" })
        );
      let outcomes: PromiseSettledResult<any>[];
      try {
        outcomes = await Promise.allSettled([
          api().customerAccounts.executeDebtPayment({
            requestId: randomUUID(),
            previewRevision: preview.previewRevision,
            plan: preview.plan,
          }),
          api().customerAccounts.executeDebtPayment({
            requestId: randomUUID(),
            previewRevision: preview.previewRevision,
            plan: preview.plan,
          }),
        ]);
      } finally {
        isolation.mockRestore();
      }
      expect(
        outcomes!.filter(result => result.status === "fulfilled")
      ).toHaveLength(1);
      const after = await counts();
      expect(
        after.cashRegisterTransactions - before.cashRegisterTransactions
      ).toBe(1);
      expect(after.journalEntries - before.journalEntries).toBe(1);
      expect(after.debtPayments - before.debtPayments).toBe(1);
    }, 60_000);

    it("unallocated historical maintenance-only payment remains group-known, not falsely divided among devices", async () => {
      const phone = nextPhone(),
        ids = await seedRepairs(phone, [20_000, 30_000]);
      await settle(phone, ids, "credit");
      const [row] = await repairRows(ids);
      const debtId = row.linkedDebtId;
      expect(debtId).toBeTruthy();
      await db
        .insert(schema.debtPayments)
        .values({
          id: `mg-oldpay-${suffix}-${serial}`,
          storeId: storeA,
          debtId,
          amount: "10000.00",
          paymentDate: today,
          paymentMethod: "card",
        });
      await db
        .update(schema.debts)
        .set({
          paidAmount: "10000.00",
          remainingAmount: "40000.00",
          status: "active",
        })
        .where(eq(schema.debts.id, debtId));
      const before = await counts(),
        view = await api().customerAccounts.get({
          customerKey: phoneKey(phone),
        });
      expect(view.account.debtAccounts[0].allocationState).toBe(
        "maintenance_group_aggregate_only"
      );
      expect(
        view.devices.every(
          (r: any) =>
            r.confirmedRemainingIqd === null &&
            r.historicallyAllocatedPaidIqd === null
        )
      ).toBe(true);
      expect(view.account.totals).toMatchObject({
        statementPaidIqd: 10_000,
        statementRemainingIqd: 40_000,
      });
      await rejectsWithoutEffects(() => debtPreview(phone, [ids[0]]));
      const partial = await invoiceAll(phone, [ids[0]]);
      expect(partial.totals.statementPaidIqd).toBeNull();
      expect(partial.totals.statementRemainingIqd).toBeNull();
      const all = await collect(phone);
      expect(all.receipt.totalIqd).toBe(40_000);
      expect(all.receipt.allocations).toHaveLength(1);
      expect(all.receipt.allocations[0].target).toBe("debt_account");
      expect((await counts()).debtPayments - before.debtPayments).toBe(1);
    }, 60_000);

    it("mixed source debt blocks repair-specific collection instead of assigning sale/opening payments to maintenance", async () => {
      const phone = nextPhone(),
        ids = await seedRepairs(phone, [31_000]);
      await settle(phone, ids, "credit");
      const debtId = (await repairRows(ids))[0].linkedDebtId;
      await db
        .insert(schema.debtTransactions)
        .values({
          id: `mg-mixed-${suffix}-${serial}`,
          debtId,
          type: "addition",
          description: "Synthetic unrelated manual debt source",
          amount: "9000.00",
          transactionDate: today,
        });
      await db
        .update(schema.debts)
        .set({ totalAmount: "40000.00", remainingAmount: "40000.00" })
        .where(eq(schema.debts.id, debtId));
      const view = await api().customerAccounts.get({
        customerKey: phoneKey(phone),
      });
      expect(view.account.review.required).toBe(true);
      expect(view.devices[0].confirmedRemainingIqd).toBeNull();
      await rejectsWithoutEffects(() => debtPreview(phone, ids));
      await rejectsWithoutEffects(() => debtPreview(phone));
    }, 60_000);

    it("no-phone same-name repairs stay separate and a foreign store device cannot enter invoice or payment", async () => {
      const ids = await seedRepairs(null, [21_000, 29_000]);
      const one = await api().customerAccounts.get({
        customerKey: { kind: "repair", maintenanceId: ids[0] },
      });
      expect(one.account.totals.deviceCount).toBe(1);
      const preview = await api().customerAccounts.previewSettlement({
        customerKey: { kind: "repair", maintenanceId: ids[0] },
        selectionMode: "selected",
        maintenanceIds: [ids[0]],
        paymentMethod: "card",
        confirmSelectedRepairWithoutPhone: true,
      });
      await api().customerAccounts.executeSettlement({
        requestId: randomUUID(),
        previewRevision: preview.previewRevision,
        plan: preview.plan,
        confirmSelectedRepairWithoutPhone: true,
      });
      const phone = nextPhone(),
        local = await seedRepairs(phone, [32_000]),
        foreign = await seedRepairs(phone, [48_000], storeB);
      await rejectsWithoutEffects(() =>
        api().customerAccounts.invoice({
          customerKey: phoneKey(phone),
          maintenanceIds: [local[0], foreign[0]],
        })
      );
      await rejectsWithoutEffects(() =>
        api().customerAccounts.previewSettlement({
          customerKey: phoneKey(phone),
          selectionMode: "selected",
          maintenanceIds: foreign,
          paymentMethod: "card",
        })
      );
      const other = await api(storeB, managerB).customerAccounts.get({
        customerKey: phoneKey(phone),
      });
      expect(other.account.totals.deviceCount).toBe(1);
      expect(other.devices[0].maintenanceId).toBe(foreign[0]);
    }, 60_000);

    it("same-phone legacy remains exclusively in old access and cannot enter simple account/invoice/settlement", async () => {
      const phone = nextPhone(),
        simple = await seedRepairs(phone, [26_000]),
        legacy = `mg-legacy-${suffix}-${serial}`;
      await db
        .insert(schema.externalMaintenance)
        .values({
          id: legacy,
          storeId: storeA,
          customerName: "زبون مختبر الصيانة",
          customerPhone: phone,
          deviceModel: "Legacy synthetic repair",
          issueDescription: "Legacy only",
          receivedDate: today,
          completedDate: today,
          status: "completed",
          qaStatus: "passed",
          chargeAmount: 47_000,
          workflowTemplateSnapshot: null,
        });
      const list = await api().customerAccounts.list({ search: phone });
      expect(list.items).toHaveLength(1);
      expect(list.items[0].totals.deviceCount).toBe(1);
      const get = await api().customerAccounts.get({
        customerKey: phoneKey(phone),
      });
      expect(get.devices.map((d: any) => d.maintenanceId)).toEqual(simple);
      expect(
        (await invoiceAll(phone)).lines.map((d: any) => d.maintenanceId)
      ).toEqual(simple);
      await rejectsWithoutEffects(() =>
        api().customerAccounts.previewSettlement({
          customerKey: phoneKey(phone),
          selectionMode: "selected",
          maintenanceIds: [legacy],
          paymentMethod: "cash",
        })
      );
      expect(
        (
          await db
            .select()
            .from(schema.externalMaintenance)
            .where(eq(schema.externalMaintenance.id, legacy))
        )[0].status
      ).toBe("completed");
    }, 60_000);

    it("maintenance-only employee can see verified cash/card as paid but no linked debt amounts or collection", async () => {
      const phone = nextPhone(),
        ids = await seedRepairs(phone, [10_000, 20_000, 30_000]);
      await settle(phone, [ids[0]], "cash");
      await settle(phone, [ids[1]], "card");
      await settle(phone, [ids[2]], "credit");
      const employee = `mg-viewer-${suffix}-${serial}`;
      await db
        .insert(schema.userPermissions)
        .values({
          id: `perm-${suffix}-${serial}`,
          userId: employee,
          maintenanceView: true,
          maintenanceFinancialDelivery: false,
          debtsView: false,
          debtsManage: false,
        });
      const caller = router.createCaller({
        ...ctx(),
        user: { ...ctx().user, userId: employee, role: "user" },
      });
      const view = await caller.customerAccounts.get({
        customerKey: phoneKey(phone),
      });
      expect(view.account.debtAccounts).toEqual([]);
      expect(view.account.capabilities.canCollectDeliveredCredit).toBe(false);
      for (const id of ids.slice(0, 2))
        expect(
          view.devices.find((d: any) => d.maintenanceId === id).financialState
        ).toBe("settled");
      const credit = view.devices.find((d: any) => d.maintenanceId === ids[2]);
      expect(credit.creditSourceAmountIqd).toBeNull();
      expect(credit.confirmedRemainingIqd).toBeNull();
      expect(credit.review.reasons).toContain("linked_debt_view_not_permitted");
      const invoice = await caller.customerAccounts.invoice({
        customerKey: phoneKey(phone),
        maintenanceIds: ids.slice(0, 2),
      });
      expect(invoice.totals).toMatchObject({
        statementPaidIqd: 30_000,
        statementRemainingIqd: 0,
      });
      await rejectsWithoutEffects(() =>
        caller.customerAccounts.previewDebtPayment({
          customerKey: phoneKey(phone),
          selectionMode: "all_remaining",
          targets: [],
          paymentMethod: "cash",
        })
      );
    }, 60_000);

    it("tampered synthetic receipt cash reference becomes review and cannot return alreadyApplied or allocate payment", async () => {
      const phone = nextPhone(),
        ids = await seedRepairs(phone, [37_000]);
      await settle(phone, ids, "credit");
      const paid = await collect(phone);
      await db
        .update(schema.cashRegisterTransactions)
        .set({ referenceType: "synthetic_wrong_reference" })
        .where(
          eq(schema.cashRegisterTransactions.id, paid.receipt.cashTransactionId)
        );
      const view = await api().customerAccounts.get({
        customerKey: phoneKey(phone),
      });
      expect(view.account.review.required).toBe(true);
      expect(view.devices[0].confirmedRemainingIqd).toBeNull();
      await rejectsWithoutEffects(() =>
        api().customerAccounts.executeDebtPayment(paid.input)
      );
    }, 60_000);

    it("over-50 source devices remain complete; invoice page stale guard and read-only behavior hold", async () => {
      const phone = nextPhone(),
        ids = await seedRepairs(
          phone,
          Array.from({ length: 55 }, () => 1_000)
        );
      const before = await counts(),
        list = await api().customerAccounts.list({ limit: 50, search: phone });
      expect(list.items).toHaveLength(1);
      expect(list.items[0].totals.deviceCount).toBe(55);
      const get = await api().customerAccounts.get({
        customerKey: phoneKey(phone),
        deviceLimit: 50,
      });
      expect(get.devices).toHaveLength(50);
      expect(get.account.totals.deviceCount).toBe(55);
      const doc = await invoiceAll(phone);
      expect(doc.lines).toHaveLength(55);
      expect(doc.totals.serviceTotalIqd).toBe(55_000);
      expect(await counts()).toEqual(before);
      const first = await api().customerAccounts.invoice({
        customerKey: phoneKey(phone),
        lineLimit: 2,
      });
      await db
        .update(schema.externalMaintenance)
        .set({ chargeAmount: 1_001, workflowTemplateSnapshot: snapshot(1_001) })
        .where(eq(schema.externalMaintenance.id, ids[0]));
      await rejectsWithoutEffects(() =>
        api().customerAccounts.invoice({
          customerKey: phoneKey(phone),
          lineLimit: 2,
          lineCursor: first.nextLineCursor,
          snapshotRevision: first.snapshotRevision,
        })
      );
    }, 60_000);
  }
);
