import { afterEach, expect, it, vi } from "vitest";
import { allowedByRollout, isUnifiedOn } from "./unifiedGate";
const file = { version: "xm-unified-read-v1", stores: ["one", "two"], exclude: ["two"], deliveryCheck: false };
const raw = JSON.stringify(file);
afterEach(() => vi.unstubAllEnvs());
it("store scope, immediate exclusion, default deny and no extended writes", () => {
  expect(allowedByRollout(raw, "one", "read")).toBe(true);
  for (const id of ["ONE", "two", "three", "default", "", "one "]) expect(allowedByRollout(raw,id,"read")).toBe(false);
  expect(allowedByRollout(raw, "one", "delivery-check")).toBe(false);
  const all = JSON.stringify({...file,stores:"*",deliveryCheck:true});
  expect(allowedByRollout(all, "one", "delivery-check")).toBe(true);
  expect(allowedByRollout(all, "two", "delivery-check")).toBe(false);
  expect(allowedByRollout(all, "one", "extended")).toBe(false);
});
it.each(["", "{", "null", "[]", "{}", JSON.stringify({...file,allowWrite:true}),JSON.stringify({...file,exclude:[2]}), JSON.stringify({...file,version:1})])("rejects malformed or ambiguous configuration %s", text => {
  expect(allowedByRollout(text,"one","read")).toBeFalsy();
});
it("an environment flag cannot turn on production writes or bypass the operator file", () => {
  vi.stubEnv("NODE_ENV","production");
  for(const name of ["MILON_CUSTOMER_WORKFLOW_ENABLED", "MILON_CUSTOMER_DIRECTORY_ENABLED", "MILON_UNIFIED_PARTIES"]) vi.stubEnv(name,"1");
  expect(isUnifiedOn()).toBe(false);
  expect(isUnifiedOn("one","read")).toBe(false);
  expect(isUnifiedOn("one","delivery-check")).toBe(false);
});
