import { describe, expect, it } from "vitest";
import { drizzle } from "drizzle-orm/mysql2";
import { eq } from "drizzle-orm";
import * as schema from "../drizzle/schema";
import { currentAgentId, effectiveSubscriptionId } from "./renewalRequestDomain";

// Compile actual mysql2 Drizzle SQL without opening a connection. A direct
// column SQL chunk in a single-table projection becomes an unqualified `id`;
// correlated subqueries must preserve `stores`.`id` despite that rewrite.
const db = drizzle.mock({ schema, mode: "default" });
const now = new Date("2026-12-09T20:00:00.987Z");
describe("B2 MySQL correlated SQL projection qualification", () => {
  it("qualifies the store id in the directly selected current-agent relation", () => {
    const query = db.select({ agentId: currentAgentId(schema.stores.id, now) })
      .from(schema.stores).where(eq(schema.stores.id, "synthetic-store")).limit(1).toSQL();
    expect(query.sql).toContain("where rel.store_id = `stores`.`id`");
    expect(query.sql).toContain("where es.store_id = `stores`.`id`");
    expect(query.sql).not.toContain("where rel.store_id = `id`");
    expect(query.params).toContain("2026-12-09 20:00:00.987");
  });
  it("qualifies the store id when selecting the effective-subscription locator alone", () => {
    const query = db.select({ subscriptionId: effectiveSubscriptionId(schema.stores.id, now) })
      .from(schema.stores).toSQL();
    expect(query.sql).toContain("where es.store_id = `stores`.`id`");
    expect(query.sql).not.toContain("where es.store_id = `id`");
  });
});
