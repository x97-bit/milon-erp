import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const projectRoot = new URL("../", import.meta.url);
const read = (relativePath: string) => readFileSync(new URL(relativePath, projectRoot), "utf8");

describe("authentication UI contract", () => {
  it("uses the tRPC logout hook everywhere instead of raw CSRF-sensitive fetch calls", () => {
    const files = [
      "client/src/components/ProtectedRoute.tsx",
      "client/src/components/SuperAdminLayout.tsx",
      "client/src/components/hr/workspace/HRStaffAccountsPanel.tsx",
      "client/src/pages/SubscriptionBlocked.tsx",
    ];

    for (const file of files) {
      const source = read(file);
      expect(source).toContain("useSessionLogout");
      expect(source).not.toContain('fetch("/api/logout"');
    }

    const hook = read("client/src/hooks/useSessionLogout.ts");
    expect(hook).toContain("trpc.users.logout.useMutation");
    expect(hook).toContain("clearClientSession");
  });

  it("keeps guided registration on the tRPC client and routes an established session to the dashboard", () => {
    const source = read("client/src/pages/Register.tsx");
    expect(source).toContain("trpc.trial.register.useMutation");
    expect(source).not.toContain('fetch("/api/trpc/trial.register"');
    expect(source).toContain('setLocation("/dashboard")');
    expect(source).toContain('name="email"');
    expect(source).not.toContain('name="username"');
    expect(source).toContain("if (isBusy)");
    expect(source).not.toContain("if (preparingWorkspace) {");
    const busyStart = source.indexOf("if (isBusy) {");
    const formStart = source.indexOf("  return (", source.indexOf("    );", busyStart));
    expect(busyStart).toBeGreaterThan(-1);
    expect(formStart).toBeGreaterThan(busyStart);
    expect(source.slice(busyStart, formStart).match(/role="status"/g)).toHaveLength(1);
    expect(source.slice(formStart).match(/role="status"/g)).toHaveLength(1);
  });
});
