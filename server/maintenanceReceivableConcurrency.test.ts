import { describe, expect, it } from "vitest";
import { schema } from "./db";
import { addExternalMaintenanceReceivable } from "./maintenanceRouter";

type DebtState = {
  id: string;
  customerName: string;
  customerPhone: string | null;
  direction: "receivable";
  currency: "IQD";
  status: "active";
  totalAmount: string;
  paidAmount: string;
  remainingAmount: string;
  legacyOpeningTotalAmount: string | null;
};

describe("maintenance receivable concurrency", () => {
  it("serializes two credit deliveries for the same customer and preserves the exact total", async () => {
    let lockOwner: symbol | null = null;
    const waiters: Array<{ owner: symbol; resolve: () => void }> = [];
    let activeHolders = 0;
    let maxActiveHolders = 0;
    let debt: DebtState | null = null;
    const debtTransactions: Array<{ debtId: string; amount: string; externalMaintenanceId: string }> = [];

    const acquire = async (owner: symbol) => {
      if (lockOwner === owner) return;
      if (lockOwner) {
        await new Promise<void>((resolve) => waiters.push({ owner, resolve }));
      } else {
        lockOwner = owner;
        activeHolders += 1;
        maxActiveHolders = Math.max(maxActiveHolders, activeHolders);
      }
    };
    const release = (owner: symbol) => {
      if (lockOwner !== owner) return;
      const next = waiters.shift();
      if (next) {
        lockOwner = next.owner;
        next.resolve();
      } else {
        lockOwner = null;
        activeHolders -= 1;
      }
    };

    const createTx = () => {
      const owner = Symbol("transaction");
      let holdsLock = false;
      const insert = (table: unknown) => ({
        values: (values: any) => {
          if (table === schema.maintenanceReceivableLocks) {
            return { onDuplicateKeyUpdate: async () => undefined };
          }
          if (table === schema.debts) {
            debt = {
              id: values.id,
              customerName: values.customerName,
              customerPhone: values.customerPhone,
              direction: values.direction,
              currency: values.currency,
              status: values.status,
              totalAmount: values.totalAmount,
              paidAmount: values.paidAmount,
              remainingAmount: values.remainingAmount,
              legacyOpeningTotalAmount: values.legacyOpeningTotalAmount ?? null,
            };
          }
          if (table === schema.debtTransactions) debtTransactions.push(values);
          return Promise.resolve(undefined);
        },
      });
      const select = () => {
        let table: unknown;
        const chain: any = {
          from(nextTable: unknown) { table = nextTable; return chain; },
          where() { return chain; },
          limit() { return chain; },
          async for() {
            await acquire(owner);
            holdsLock = true;
            if (table === schema.debts) return debt ? [{ ...debt }] : [];
            if (table === schema.debtTransactions) return debtTransactions.map(({ debtId, amount }) => ({ id: `${debtId}-${amount}` }));
            return [];
          },
        };
        return chain;
      };
      const update = (table: unknown) => ({
        set: (values: any) => ({
          where: async () => {
            if (table === schema.debts && debt) {
              debt.totalAmount = values.totalAmount;
              debt.remainingAmount = values.remainingAmount;
              debt.status = values.status;
              debt.legacyOpeningTotalAmount = values.legacyOpeningTotalAmount ?? debt.legacyOpeningTotalAmount;
            }
          },
        }),
      });
      return { tx: { insert, select, update }, release: () => holdsLock && release(owner) };
    };

    const deliver = async (amount: number, repairId: string) => {
      const { tx, release: releaseTx } = createTx();
      try {
        return await addExternalMaintenanceReceivable(tx, {
          storeId: "store-a",
          userId: "owner-a",
          amount,
          transactionDate: "2026-09-07",
          record: { id: repairId, customerName: "عميل", customerPhone: "07700000000", deviceModel: "iPhone", issueDescription: "شاشة" },
        });
      } finally {
        releaseTx();
      }
    };

    const [firstDebtId, secondDebtId] = await Promise.all([
      deliver(20_000, "repair-a"),
      deliver(30_000, "repair-b"),
    ]);

    expect(firstDebtId).toBe(secondDebtId);
    expect(debt).toMatchObject({ totalAmount: "50000.00", remainingAmount: "50000.00", paidAmount: "0.00" });
    expect(debtTransactions).toHaveLength(2);
    expect(debtTransactions.map((row) => row.amount).sort()).toEqual(["20000.00", "30000.00"]);
    expect(maxActiveHolders).toBe(1);
  });
});
