import { QueryClient } from "@tanstack/react-query";
import { afterEach, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  installBusinessQueryFreshness,
  isBusinessMutation,
  isBusinessQuery,
} from "../client/src/lib/businessQueryFreshness";

const key = (path: string, input?: unknown) => [path.split("."), { ...(input === undefined ? {} : { input }), type: "query" }];
const mutationKey = (path: string) => [path.split(".")];
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

let uninstall: (() => void) | undefined;
afterEach(() => {
  uninstall?.();
  uninstall = undefined;
});

function client() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { staleTime: 300_000, retry: false }, mutations: { retry: 0 } } });
  uninstall = installBusinessQueryFreshness(queryClient);
  queryClient.setQueryData(key("accounting.overview", { period: "month" }), { revenue: 100 });
  queryClient.setQueryData(key("cashRegister.currentSession"), { balance: 50 });
  queryClient.setQueryData(key("accounting.statements.customers"), []);
  queryClient.setQueryData(key("auth.me"), { id: "u1" });
  queryClient.setQueryData(key("permissions.get"), { sales: true });
  return queryClient;
}

async function runMutation(queryClient: QueryClient, path: string, fn: () => Promise<unknown>) {
  const mutation = queryClient.getMutationCache().build(queryClient, { mutationKey: mutationKey(path), mutationFn: fn });
  await mutation.execute(undefined).catch(() => undefined);
  await wait(120);
}

const invalidated = (queryClient: QueryClient, path: string, input?: unknown) =>
  queryClient.getQueryCache().find({ queryKey: key(path, input), exact: true })?.state.isInvalidated;

describe("business query freshness", () => {
  it("classifies business writes and business reads by tRPC router", () => {
    expect(isBusinessMutation(mutationKey("sales.create"))).toBe(true);
    expect(isBusinessMutation(mutationKey("debts.recordPayment"))).toBe(true);
    expect(isBusinessMutation(mutationKey("hr.advances.approve"))).toBe(true);
    expect(isBusinessMutation(mutationKey("hr.notifications.markRead"))).toBe(false);
    expect(isBusinessMutation(mutationKey("storeNotifications.markRead"))).toBe(false);
    expect(isBusinessMutation(mutationKey("users.login"))).toBe(false);
    expect(isBusinessMutation(undefined)).toBe(false);
    expect(isBusinessQuery(key("accounting.reports.period", { from: "2026-10-01" }))).toBe(true);
    expect(isBusinessQuery(key("maintenanceAnalytics.overview"))).toBe(true);
    expect(isBusinessQuery(key("auth.me"))).toBe(false);
    expect(isBusinessQuery(key("permissions.get"))).toBe(false);
  });

  it("invalidates every cached summary after a successful sale, but not session or permission data", async () => {
    const queryClient = client();
    await runMutation(queryClient, "sales.create", async () => ({ id: "s1" }));
    expect(invalidated(queryClient, "accounting.overview", { period: "month" })).toBe(true);
    expect(invalidated(queryClient, "cashRegister.currentSession")).toBe(true);
    expect(invalidated(queryClient, "accounting.statements.customers")).toBe(true);
    expect(invalidated(queryClient, "auth.me")).toBe(false);
    expect(invalidated(queryClient, "permissions.get")).toBe(false);
  });

  it("does not invalidate after a failed write or a notification read receipt", async () => {
    const queryClient = client();
    await runMutation(queryClient, "debts.recordPayment", async () => {
      throw new Error("period locked");
    });
    expect(invalidated(queryClient, "accounting.overview", { period: "month" })).toBe(false);
    await runMutation(queryClient, "hr.notifications.markRead", async () => ({ success: true }));
    expect(invalidated(queryClient, "accounting.overview", { period: "month" })).toBe(false);
  });

  it("refreshes payroll, combined reports and attendance after an accepted punch or approved correction only", async () => {
    for (const path of ["attendance.employee.punch", "attendance.admin.correctMissingCheckout"]) {
      const queryClient = client();
      queryClient.setQueryData(key("hr.payroll.list", { month: 10, year: 2026 }), []);
      queryClient.setQueryData(key("hr.payroll.attendanceReport", { month: 10, year: 2026 }), {});
      queryClient.setQueryData(key("attendance.admin.overview"), {});
      queryClient.setQueryData(key("attendance.employee.myMonth", { month: "2026-10" }), {});
      queryClient.setQueryData(key("attendance.admin.punchImages", { id: "private" }), {});
      await runMutation(queryClient, path, async () => ({ success: true }));
      expect(invalidated(queryClient, "hr.payroll.list", { month: 10, year: 2026 })).toBe(true);
      expect(invalidated(queryClient, "hr.payroll.attendanceReport", { month: 10, year: 2026 })).toBe(true);
      expect(invalidated(queryClient, "attendance.admin.overview")).toBe(true);
      expect(invalidated(queryClient, "attendance.employee.myMonth", { month: "2026-10" })).toBe(true);
      expect(invalidated(queryClient, "attendance.admin.punchImages", { id: "private" })).toBe(false);
      expect(invalidated(queryClient, "permissions.get")).toBe(false);
      uninstall?.();
    }
  });

  it("does not invalidate salaries for face challenges, enrollment reads, failed corrections or passkey begin", async () => {
    const queryClient = client();
    for (const path of ["attendance.employee.faceChallenge", "attendance.employee.punchBegin", "attendance.enroll.faceChallenge", "attendance.enroll.begin"]) {
      expect(isBusinessMutation(mutationKey(path))).toBe(false);
      await runMutation(queryClient, path, async () => ({ challenge: "not-business-data" }));
      expect(invalidated(queryClient, "accounting.overview", { period: "month" })).toBe(false);
    }
    await runMutation(queryClient, "attendance.admin.correctMissingCheckout", async () => { throw new Error("locked period"); });
    expect(invalidated(queryClient, "accounting.overview", { period: "month" })).toBe(false);
    expect(isBusinessQuery(key("attendance.enroll.info"))).toBe(false);
    expect(isBusinessQuery(key("attendance.admin.searchPlace"))).toBe(false);
    expect(isBusinessMutation(mutationKey("attendance.admin.saveSettings"))).toBe(true);
  });

  it("is installed at the app root and lets invalidated pages refetch when they are opened", () => {
    const main = readFileSync(join(__dirname, "../client/src/main.tsx"), "utf8");
    expect(main).toContain("installBusinessQueryFreshness(queryClient)");
    expect(main).toContain("refetchOnMount: true");
    expect(main).toContain("staleTime: 300_000");
  });
});
