import { readFileSync } from "node:fs";
import { customerWorkflowEnabled } from "./customerWorkflow";
import { customerDirectoryWritesEnabled } from "./customerProfileGate";

type Operation = "read" | "delivery-check" | "extended";
// No implicit production grant. Only an operator outside the release tree can
// select stores; the switch cannot grant a user a permission or enable DDL.
export function allowedByRollout(raw: string, store: string, op: Operation) {
  const valid = (v: unknown): v is string =>
    typeof v === "string" && v !== "default" && /^[A-Za-z0-9_-]{1,64}$/.test(v);
  if (!valid(store) || op === "extended" || raw.length > 65536) return false;
  try {
    const cfg = JSON.parse(raw);
    return cfg?.version === "xm-unified-read-v1" &&
      Object.keys(cfg).sort().join(",") === "deliveryCheck,exclude,stores,version" &&
      typeof cfg.deliveryCheck === "boolean" && (op === "read" || cfg.deliveryCheck) &&
      Array.isArray(cfg.exclude) && cfg.exclude.every(valid) && !cfg.exclude.includes(store) &&
      (cfg.stores === "*" || (Array.isArray(cfg.stores) && cfg.stores.every(valid) && cfg.stores.includes(store)));
  } catch { return false; }
}
// No arguments means V2-only columns, HR/delivery links and role creation.
// Those stay lab-only, even if a production env flag is inadvertently set.
export function isUnifiedOn(store?: string | null, op: Operation = "extended"): boolean {
  if (!customerWorkflowEnabled()) return false;
  if (process.env.NODE_ENV !== "production") {
    if (process.env.MILON_UNIFIED_PARTIES === "read") return !!store && op === "read";
    return process.env.MILON_UNIFIED_PARTIES === "1";
  }
  if (!store || op === "extended" || (op !== "read" && !customerDirectoryWritesEnabled())) return false;
  try {
    const base = new URL("../../../", import.meta.url);
    if (readFileSync(new URL(".xm-party-v1-active", base), "utf8").trim() !== "xm-party-v1") return false;
    return allowedByRollout(readFileSync(new URL(".xm-unified-read-v1", base), "utf8"), store, op);
  } catch { return false; }
}
