import { describe, expect, it } from "vitest";
import { HR_WORKSPACE_DESTINATIONS, canOpenHRDestination, resolveHRWorkspaceRoute } from "../client/src/lib/hrWorkspaceNavigation";

const allow = (...pages: string[]) => (page: string) => pages.includes(page);
const deny = () => false;
describe("HR one-level navigation and unchanged permission contract", () => {
  it("has exactly the six approved destinations, no dashboard or secondary tab", () => {
    expect(HR_WORKSPACE_DESTINATIONS.map((item) => item.id)).toEqual(["people", "attendance", "schedule", "time-off", "entitlements", "payroll"]);
    expect(resolveHRWorkspaceRoute("", allow("hr"), deny).status).toBe("empty");
  });
  it.each([
    ["employees", "people", "directory", "hrEmployees"],
    ["departments", "people", "departments", "hrEmployees"],
    ["performance", "people", "performance", "hrEmployees"],
    ["shifts", "schedule", "shifts", "hrShifts"],
    ["leaves", "time-off", "leaves", "hrLeaves"],
    ["holidays", "time-off", "holidays", "hrHolidays"],
    ["advances", "entitlements", "advances", "hrAdvances"],
    ["rewards", "entitlements", "rewards", "hrRewards"],
  ])("keeps permitted legacy link %s as a context intent, not another tab", (tab, destination, task, permission) => {
    const result = resolveHRWorkspaceRoute(`tab=${tab}&date=2026-10-26`, allow(permission));
    expect(result).toMatchObject({ destination, initialTask: task, status: "ready" });
    expect(result.canonicalSearch).toBe(`?tab=${destination}&date=2026-10-26&task=${task}`);
    expect(resolveHRWorkspaceRoute(result.canonicalSearch!, allow(permission))).toMatchObject({ destination, initialTask: task, status: "ready", canonicalSearch: null });
  });
  it.each(["employees", "departments", "performance", "shifts", "leaves", "holidays", "advances", "rewards"])("does not redirect a forbidden legacy %s to another granted workspace", (tab) => {
    const result = resolveHRWorkspaceRoute(`tab=${tab}`, allow("hr", "hrPayroll"));
    expect(result.status).toBe("denied");
    expect(result.canonicalSearch).toBeNull();
  });
  it("handles the historic attendance schedule link for a shifts-only viewer", () => {
    expect(resolveHRWorkspaceRoute("tab=attendance&section=schedule", allow("hrShifts"))).toMatchObject({ destination: "schedule", initialTask: "shifts", status: "ready", canonicalSearch: "?tab=schedule&task=shifts" });
    expect(resolveHRWorkspaceRoute("tab=attendance&section=schedule", allow("hrAttendance"), allow("hrAttendance")).status).toBe("denied");
  });
  it("allows setup-only managers without granting them shift viewing", () => {
    expect(canOpenHRDestination("schedule", allow("hrAttendance"), allow("hrAttendance"))).toBe(true);
    expect(canOpenHRDestination("schedule", allow("hrAttendance"), deny)).toBe(false);
    expect(resolveHRWorkspaceRoute("tab=schedule", allow("hrAttendance"), allow("hrAttendance")).status).toBe("ready");
    expect(resolveHRWorkspaceRoute("tab=shifts", allow("hrAttendance"), allow("hrAttendance")).status).toBe("denied");
  });
  it("combines time-off availability, not management or the individual task authority", () => {
    expect(canOpenHRDestination("time-off", allow("hrHolidays"))).toBe(true);
    expect(resolveHRWorkspaceRoute("tab=leaves", allow("hrHolidays")).status).toBe("denied");
    expect(resolveHRWorkspaceRoute("tab=holidays", allow("hrLeaves")).status).toBe("denied");
  });
  it("separates advances and rewards within availability of their shared destination", () => {
    expect(canOpenHRDestination("entitlements", allow("hrRewards"))).toBe(true);
    expect(resolveHRWorkspaceRoute("tab=advances", allow("hrRewards")).status).toBe("denied");
    expect(resolveHRWorkspaceRoute("tab=rewards", allow("hrAdvances")).status).toBe("denied");
  });
  it("preserves an explicit payroll denial even when people and attendance are available", () => {
    expect(resolveHRWorkspaceRoute("tab=payroll", allow("hrEmployees", "hrAttendance")).status).toBe("denied");
  });
  it("chooses the first available destination only for an absent or unknown tab", () => {
    expect(resolveHRWorkspaceRoute("", allow("hrAttendance", "hrPayroll")).destination).toBe("attendance");
    expect(resolveHRWorkspaceRoute("tab=unknown", allow("hrPayroll"))).toMatchObject({ destination: "payroll", status: "ready", canonicalSearch: "?tab=payroll" });
  });
  it("removes a consumed section key, never unrelated query state", () => {
    expect(resolveHRWorkspaceRoute("tab=attendance&section=obsolete&date=2026-10-26", allow("hrAttendance")).canonicalSearch).toBe("?tab=attendance&date=2026-10-26");
    expect(resolveHRWorkspaceRoute("tab=people", allow("hrEmployees")).canonicalSearch).toBeNull();
  });
});
