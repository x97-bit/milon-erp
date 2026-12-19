import {
  mysqlTable,
  varchar,
  int,
  boolean,
  timestamp,
  index,
  uniqueIndex,
  text,
  primaryKey,
} from "drizzle-orm/mysql-core";
const id = () => varchar("id", { length: 64 }).primaryKey();
const store = () => varchar("store_id", { length: 64 }).notNull();
const actor = () => varchar("user_id", { length: 255 }).notNull();
const ref = () => varchar("party_key", { length: 128 }).notNull();
const created = () => timestamp("created_at").defaultNow().notNull();
export const xmParties = mysqlTable(
  "xm_parties",
  {
    id: id(),
    storeId: store(),
    code: varchar("code", { length: 40 }).notNull(),
    kind: varchar("kind", { length: 16 }).notNull(),
    name: varchar("name", { length: 160 }).notNull(),
    nameKey: varchar("name_key", { length: 180 }).notNull(),
    phone: varchar("phone", { length: 32 }),
    category: varchar("category", { length: 64 }).notNull(),
    address: varchar("address", { length: 255 }),
    note: varchar("note", { length: 500 }),
    archived: boolean("archived").default(false).notNull(),
    version: int("version").notNull().default(1),
    requestHash: varchar("request_hash", { length: 64 }).notNull(),
    payloadHash: varchar("payload_hash", { length: 64 }).notNull(),
    userId: actor(),
    createdAt: created(),
  },
  (t) => [
    uniqueIndex("xm_party_request").on(t.storeId, t.requestHash),
    uniqueIndex("xm_party_code").on(t.storeId, t.code),
    index("xm_party_search").on(t.storeId, t.archived, t.nameKey),
    index("xm_party_phone").on(t.storeId, t.phone),
  ],
);
export const xmPartyLinks = mysqlTable(
  "xm_party_links",
  {
    id: id(),
    storeId: store(),
    partyId: varchar("party_id", { length: 64 }).notNull(),
    sourceKey: varchar("source_key", { length: 128 }).notNull(),
    role: varchar("role", { length: 20 }).notNull(),
    userId: actor(),
    createdAt: created(),
  },
  (t) => [
    uniqueIndex("xm_source_role").on(t.storeId, t.sourceKey),
    uniqueIndex("xm_unique_role").on(t.storeId, t.partyId, t.role),
  ],
);
export const xmPartyEvents = mysqlTable(
  "xm_party_events",
  {
    id: id(),
    storeId: store(),
    partyKey: ref(),
    action: varchar("action", { length: 32 }).notNull(),
    details: text("details").notNull(),
    userId: actor(),
    createdAt: created(),
  },
  (t) => [index("xm_party_history").on(t.storeId, t.partyKey, t.createdAt)],
);
export const xmPartyPrefs = mysqlTable(
  "xm_party_prefs",
  {
    storeId: store(),
    userId: actor(),
    settings: text("settings").notNull(),
    version: int("version").notNull().default(1),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  },
  (t) => [primaryKey({ columns: [t.storeId, t.userId] })],
);
export const xmPartyDocs = mysqlTable(
  "xm_party_docs",
  {
    id: id(),
    storeId: store(),
    partyKey: ref(),
    kind: varchar("kind", { length: 20 }).notNull(),
    sourceId: varchar("source_id", { length: 64 }).notNull(),
    note: varchar("note", { length: 500 }).notNull(),
    userId: actor(),
    createdAt: created(),
  },
  (t) => [
    uniqueIndex("xm_document_owner").on(t.storeId, t.kind, t.sourceId),
    index("xm_docs_by_party").on(t.storeId, t.partyKey, t.createdAt),
  ],
);
