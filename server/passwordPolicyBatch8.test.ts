import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { MIN_PASSWORD_LENGTH, MAX_PASSWORD_LENGTH, isAcceptablePassword, newPasswordSchema } from "../shared/passwordPolicy";

const root = path.resolve(import.meta.dirname, "..");
const read = (f: string) => readFileSync(path.join(root, f), "utf8");

describe("SEC-05: one password minimum for create, change and reset", () => {
  it("accepts 8..128 characters and rejects shorter or longer", () => {
    expect(MIN_PASSWORD_LENGTH).toBe(8);
    expect(newPasswordSchema.safeParse("1234567").success).toBe(false);
    expect(newPasswordSchema.safeParse("12345678").success).toBe(true);
    expect(newPasswordSchema.safeParse("a".repeat(MAX_PASSWORD_LENGTH)).success).toBe(true);
    expect(newPasswordSchema.safeParse("a".repeat(MAX_PASSWORD_LENGTH + 1)).success).toBe(false);
    expect(isAcceptablePassword("1234")).toBe(false);
    expect(isAcceptablePassword(undefined)).toBe(false);
  });
  it("every server path that sets a password uses the shared schema (static)", () => {
    const sites: Array<[string, RegExp]> = [
      ["server/usersRouter.ts", /password: newPasswordSchema/],
      ["server/usersRouter.ts", /newPassword: newPasswordSchema/],
      ["server/superAdminRouter.ts", /password: newPasswordSchema/],
      ["server/superAdminRouter.ts", /newPassword: newPasswordSchema/],
      ["server/agentRouter.ts", /password: newPasswordSchema/],
      ["server/agentRouter.ts", /newPassword: newPasswordSchema/],
    ];
    for (const [file, re] of sites) expect(read(file), `${file} ${re}`).toMatch(re);
    for (const file of ["server/usersRouter.ts", "server/superAdminRouter.ts", "server/agentRouter.ts"]) {
      expect(read(file)).not.toMatch(/[pP]assword: z\.string\(\)\.min\([2-7]\b/);
    }
  });
  it("login still accepts any non-empty password so older accounts can sign in and change it (static)", () => {
    expect(read("server/usersRouter.ts")).toMatch(/password: z\.string\(\)\.min\(1\),\s*\n\s*rememberMe/);
  });
  it("client forms use the shared minimum instead of 4 or 6 (static)", () => {
    const forms = [
      "client/src/components/hr/workspace/HRStaffAccountsPanel.tsx",
      ...["AgentDashboard.tsx", "Profile.tsx", "Settings.tsx", "SuperAdminManagement.tsx"].map(f => `client/src/pages/${f}`),
    ];
    for (const f of forms) {
      const src = read(f);
      expect(src, f).toContain("MIN_PASSWORD_LENGTH");
      expect(src, f).not.toMatch(/[pP]assword(?:Data\.newPassword|Data\.password)?\.length < [46]\b/);
    }
    const staffAccounts = read(forms[0]);
    expect(staffAccounts).toContain('import { MIN_PASSWORD_LENGTH } from "@shared/passwordPolicy"');
    expect(staffAccounts).toContain("passwordData.newPassword.length < MIN_PASSWORD_LENGTH");
    expect(staffAccounts).toContain("if (formData.password.length < MIN_PASSWORD_LENGTH)");
    expect(staffAccounts).toContain("formData.password && formData.password.length < MIN_PASSWORD_LENGTH");
  });
});
