import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

// Every date in the super-admin panel must come from client/src/lib/adminDateFormat.ts
// so tables, cards, toasts and charts all read "28/11/2026 22:15" (Baghdad, Latin digits)
// in Arabic and English alike.
const root = path.resolve(import.meta.dirname, "..");
const pagesDir = path.join(root, "client/src/pages");
const pages = readdirSync(pagesDir).filter((f) => /^SuperAdmin.*\.tsx$/.test(f)).sort();
const read = (f: string) => readFileSync(path.join(pagesDir, f), "utf8");

// Pages that display dates or times. A new date-bearing super-admin page must be added here.
const DATE_PAGES = [
  "SuperAdminAgents.tsx",
  "SuperAdminAuditLog.tsx",
  "SuperAdminBackups.tsx",
  "SuperAdminManagement.tsx",
  "SuperAdminMonitoring.tsx",
  "SuperAdminOverview.tsx",
  "SuperAdminSubscriptionPlans.tsx",
  "SuperAdminSupport.tsx",
];

describe("super-admin dates use one shared format", () => {
  it("finds the super-admin pages", () => {
    for (const p of DATE_PAGES) expect(pages).toContain(p);
  });

  it.each(pages)("%s has no locale-dependent date formatting", (file) => {
    const src = read(file);
    expect(src).not.toMatch(/\.toLocaleDateString\s*\(/);
    expect(src).not.toMatch(/\.toLocaleTimeString\s*\(/);
    expect(src).not.toMatch(/dateStyle\s*:/);
    expect(src).not.toMatch(/timeStyle\s*:/);
    expect(src).not.toMatch(/new Intl\.DateTimeFormat/);
  });

  it.each(pages)("%s has no page-local date helper copies", (file) => {
    const src = read(file);
    expect(src).not.toMatch(/function formatBaghdadDateTime\b/);
    expect(src).not.toMatch(/function formatTicketDate\b/);
    expect(src).not.toMatch(/const formatDate\s*=/);
  });

  it.each(DATE_PAGES)("%s imports the shared admin date formatter", (file) => {
    expect(read(file)).toMatch(/from "@\/lib\/adminDateFormat";/);
  });

  it("shows overview chart axes, tooltips and table days as DD/MM(/YYYY), not raw ISO slices", () => {
    const overview = read("SuperAdminOverview.tsx");
    expect(overview).not.toMatch(/\.slice\(5\)/);
    expect(overview).toMatch(/formatAdminShortDay\(/);
    expect(overview).toMatch(/<bdi dir="ltr">\{formatAdminDate\(row\.date\)\}<\/bdi>/);
    expect(overview.match(/labelFormatter=\{v => `\$\{text\("التاريخ", "Date"\)\}: \$\{formatAdminDate\(v\)\}`\}/g)?.length).toBe(3);
  });

  it("shows the audit summary range through the shared formatter", () => {
    const audit = read("SuperAdminAuditLog.tsx");
    expect(audit).toMatch(/\{formatAdminDate\(summary\.startDate\)\}/);
    expect(audit).toMatch(/formatAdminDate\(summary\.endDate\)/);
  });
});
