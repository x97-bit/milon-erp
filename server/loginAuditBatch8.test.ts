import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { describeAttemptedIdentifier } from "./loginAudit";

const read = (f: string) => readFileSync(path.join(import.meta.dirname, f), "utf8");

describe("SEC-06: failed-login audit never stores the typed identifier", () => {
  it("returns a short fingerprint and a length, never the text", () => {
    const typed = "MyS3cretPassw0rd!";
    const out = describeAttemptedIdentifier(typed);
    expect(JSON.stringify(out)).not.toContain("S3cret");
    expect(JSON.stringify(out).toLowerCase()).not.toContain(typed.toLowerCase());
    expect(out.identifierFingerprint).toMatch(/^[0-9a-f]{16}$/);
    expect(out.identifierLength).toBe(typed.length);
  });
  it("is stable for the same identifier regardless of case and spaces, and differs between identifiers", () => {
    expect(describeAttemptedIdentifier(" Ahmed ").identifierFingerprint).toBe(describeAttemptedIdentifier("ahmed").identifierFingerprint);
    expect(describeAttemptedIdentifier("ahmed").identifierFingerprint).not.toBe(describeAttemptedIdentifier("omar").identifierFingerprint);
  });
  it("tolerates non-string input", () => {
    expect(describeAttemptedIdentifier(undefined).identifierLength).toBe(0);
  });
  it("no login route writes the typed username into the audit record (static)", () => {
    expect(read("usersRouter.ts")).not.toMatch(/Failed login attempt for username: \$\{/);
    expect(read("agentRouter.ts")).not.toMatch(/Failed agent login: \$\{/);
    expect(read("auth.ts")).not.toMatch(/details: \{ username, reason: "user_not_found" \}/);
    for (const f of ["usersRouter.ts", "agentRouter.ts", "auth.ts"]) expect(read(f)).toContain("describeAttemptedIdentifier");
  });
});
