import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const source = (path: string) => readFileSync(resolve(process.cwd(), path), "utf8");
const indexOfOrThrow = (text: string, fragment: string) => {
  const index = text.indexOf(fragment);
  expect(index, `Expected source to contain ${fragment}`).toBeGreaterThanOrEqual(0);
  return index;
};

describe("authentication query-cache boundaries", () => {
  const cacheBoundary = source("client/src/lib/sessionQueryCache.ts");
  const logout = source("client/src/hooks/useSessionLogout.ts");
  const login = source("client/src/pages/Login.tsx");
  const main = source("client/src/main.tsx");

  it("keeps the session on server logout failure, then clears all caches before navigation on success", () => {
    const cancelIndex = indexOfOrThrow(cacheBoundary, "await queryClient.cancelQueries()");
    const clearIndex = indexOfOrThrow(cacheBoundary, "queryClient.clear()");
    expect(cancelIndex).toBeLessThan(clearIndex);

    const revokeIndex = indexOfOrThrow(logout, "await logoutMutation.mutateAsync()");
    const failureIndex = indexOfOrThrow(logout, "catch {");
    const retryIndex = indexOfOrThrow(logout, "return;");
    const resetIndex = indexOfOrThrow(logout, "await cancelAndClearSessionQueryCache(queryClient)");
    const storageIndex = indexOfOrThrow(logout, "clearClientSession()");
    const navigationIndex = indexOfOrThrow(logout, 'setLocation("/login")');
    expect(revokeIndex).toBeLessThan(failureIndex);
    expect(failureIndex).toBeLessThan(retryIndex);
    expect(retryIndex).toBeLessThan(resetIndex);
    expect(logout).not.toContain("finally {");
    expect(resetIndex).toBeLessThan(storageIndex);
    expect(storageIndex).toBeLessThan(navigationIndex);
  });

  it("clears QueryClient query and mutation caches when any global request becomes unauthorized before redirecting", () => {
    expect(main).toContain("queryClient.getQueryCache().subscribe");
    expect(main).toContain("queryClient.getMutationCache().subscribe");
    expect(main).toContain("queryClient.clear()");

    const clearIndex = indexOfOrThrow(main, "queryClient.clear()");
    const redirectIndex = indexOfOrThrow(main, 'window.location.href = "/login"');
    expect(clearIndex).toBeLessThan(redirectIndex);
  });

  it("removes and cancels previous-session queries before seeding the new user's permissions without clearing the login mutation", () => {
    const cancelIndex = indexOfOrThrow(cacheBoundary, "void queryClient.cancelQueries()");
    const removeIndex = indexOfOrThrow(cacheBoundary, "queryClient.removeQueries()");
    expect(cancelIndex).toBeLessThan(removeIndex);

    const handoffIndex = indexOfOrThrow(login, "resetSessionQueriesForIdentityHandoff(queryClient)");
    const permissionSeedIndex = indexOfOrThrow(login, "utils.permissions.get.setData(undefined, data.permissions)");
    expect(handoffIndex).toBeLessThan(permissionSeedIndex);
    expect(login).not.toContain("queryClient.clear()");
    expect(login).toContain("void warmStoreWorkspace()");
  });
});
