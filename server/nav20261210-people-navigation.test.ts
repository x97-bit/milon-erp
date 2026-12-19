import { describe, expect, it } from "vitest";
import { resolveHRWorkspaceRoute } from "@/lib/hrWorkspaceNavigation";
const allow = (...pages: string[]) => (page: string) => pages.includes(page);
describe("PPL-01 canonical task reload and scope", () => {
  it.each([
    ["departments", "people", "departments", "hrEmployees"],
    ["performance", "people", "performance", "hrEmployees"],
    ["holidays", "time-off", "holidays", "hrHolidays"],
    ["rewards", "entitlements", "rewards", "hrRewards"],
    ["attendance&section=schedule", "schedule", "shifts", "hrShifts"],
  ])("retains %s when the URL is copied or reloaded", (alias, destination, task, grant) => {
    const first = resolveHRWorkspaceRoute(`tab=${alias}&date=2026-12-10`, allow(grant));
    expect(first).toMatchObject({ destination, initialTask: task, status: "ready" });
    const reload = resolveHRWorkspaceRoute(first.canonicalSearch!, allow(grant));
    expect(reload).toMatchObject({ destination, initialTask: task, status: "ready", canonicalSearch: null });
    expect(new URLSearchParams(first.canonicalSearch!).get("date")).toBe("2026-12-10");
  });
  it.each([["time-off", "holidays", "hrLeaves"], ["entitlements", "rewards", "hrAdvances"], ["schedule", "shifts", "hrAttendance"]])("does not broaden a denied %s/%s task", (destination, task, grant) => {
    expect(resolveHRWorkspaceRoute(`tab=${destination}&task=${task}`, allow(grant), allow("hrAttendance"))).toMatchObject({ status: "denied", canonicalSearch: null });
  });
  it.each(["accounts", "profile"])("keeps explicit employee-scoped %s task untouched", task => {
    const search = `tab=people&task=${task}&employeeId=synthetic-person`;
    expect(resolveHRWorkspaceRoute(search, allow("hrEmployees"))).toMatchObject({ destination: "people", initialTask: null, canonicalSearch: null });
    expect(new URLSearchParams(search).get("employeeId")).toBe("synthetic-person");
  });
});
