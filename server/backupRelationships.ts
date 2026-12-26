// TEN-02: a portable backup carries cross-table ids. The importer rewrites every row's storeId, but it
// used to trust the relationship ids inside the file. A poisoned file could therefore point a child
// row (a sale item, return, payment, ...) at a parent id that belongs to ANOTHER store, and later
// reports that join on the parent id alone would read the foreign row.
//
// The preflight below is schema-aware and pure: every relationship id must resolve to a parent row
// that is (a) in the same file, or (b) already stored for the SAME store (only when the import does not
// clear existing data). Anything else is rejected before a single row is written.
export type BackupRelation = {
  child: string;          // key in backup `data`
  column: string;         // relationship column on the child row
  parent: string;         // key in backup `data` that holds the parent table
  optional: boolean;      // null/empty is allowed
  customerSentinel?: boolean; // "__customer__" is a valid value (purchase from a customer)
};

export const BACKUP_RELATIONS: BackupRelation[] = [
  { child: "supplierPurchases", column: "supplierId", parent: "suppliers", optional: false, customerSentinel: true },
  { child: "supplierPayments", column: "supplierId", parent: "suppliers", optional: false, customerSentinel: true },
  { child: "customerPurchases", column: "purchaseId", parent: "supplierPurchases", optional: false },
  { child: "purchasePaymentTerms", column: "purchaseId", parent: "supplierPurchases", optional: false },
  { child: "purchasePaymentTerms", column: "supplierPaymentId", parent: "supplierPayments", optional: true },
  { child: "inventory", column: "purchaseId", parent: "supplierPurchases", optional: true },
  { child: "inventory", column: "supplierId", parent: "suppliers", optional: true, customerSentinel: true },
  { child: "inventory", column: "saleId", parent: "sales", optional: true },
  { child: "maintenance", column: "purchaseId", parent: "supplierPurchases", optional: false },
  { child: "maintenance", column: "inventoryId", parent: "inventory", optional: true },
  { child: "saleItems", column: "saleId", parent: "sales", optional: false },
  { child: "saleItems", column: "inventoryId", parent: "inventory", optional: false },
  { child: "returns", column: "saleId", parent: "sales", optional: false },
  { child: "returns", column: "saleItemId", parent: "saleItems", optional: false },
  { child: "exchanges", column: "saleId", parent: "sales", optional: false },
  { child: "exchanges", column: "originalItemId", parent: "saleItems", optional: false },
  { child: "exchanges", column: "newItemId", parent: "saleItems", optional: true },
  { child: "externalMaintenance", column: "linkedDebtId", parent: "debts", optional: true },
];

export const CUSTOMER_SUPPLIER_SENTINEL = "__customer__";

type Rows = Array<Record<string, unknown>> | undefined;
export type MissingParents = Map<string, Set<string>>; // parent key -> ids that are not in the file
export type RelationshipProblem = { relation: BackupRelation; count: number };

function idsOf(rows: Rows): Set<string> {
  const ids = new Set<string>();
  for (const row of rows || []) if (typeof row.id === "string" && row.id) ids.add(row.id);
  return ids;
}

/** Structural problems that cannot be fixed by looking at stored rows (wrong type, required id absent). */
export function collectRelationshipShapeProblems(data: Record<string, Rows>): RelationshipProblem[] {
  const problems: RelationshipProblem[] = [];
  for (const relation of BACKUP_RELATIONS) {
    let count = 0;
    for (const row of data[relation.child] || []) {
      const value = row[relation.column];
      const empty = value === undefined || value === null || value === "";
      if (empty) { if (!relation.optional) count++; continue; }
      if (typeof value !== "string") count++;
    }
    if (count > 0) problems.push({ relation, count });
  }
  return problems;
}

/** Parent ids referenced by the file that the file itself does not contain. */
export function collectMissingParents(data: Record<string, Rows>): MissingParents {
  const present = new Map<string, Set<string>>();
  const idsFor = (key: string) => {
    if (!present.has(key)) present.set(key, idsOf(data[key]));
    return present.get(key)!;
  };
  const missing: MissingParents = new Map();
  for (const relation of BACKUP_RELATIONS) {
    const parentIds = idsFor(relation.parent);
    for (const row of data[relation.child] || []) {
      const value = row[relation.column];
      if (typeof value !== "string" || !value) continue;
      if (relation.customerSentinel && value === CUSTOMER_SUPPLIER_SENTINEL) continue;
      if (parentIds.has(value)) continue;
      if (!missing.has(relation.parent)) missing.set(relation.parent, new Set());
      missing.get(relation.parent)!.add(value);
    }
  }
  return missing;
}

/** Relations that still have an unresolved reference once `resolved` (parent key -> ids found in-store) is known. */
export function unresolvedRelations(
  data: Record<string, Rows>,
  resolved: Map<string, Set<string>>,
): RelationshipProblem[] {
  const problems: RelationshipProblem[] = [];
  for (const relation of BACKUP_RELATIONS) {
    const inFile = idsOf(data[relation.parent]);
    const inStore = resolved.get(relation.parent) || new Set<string>();
    let count = 0;
    for (const row of data[relation.child] || []) {
      const value = row[relation.column];
      if (typeof value !== "string" || !value) continue;
      if (relation.customerSentinel && value === CUSTOMER_SUPPLIER_SENTINEL) continue;
      if (!inFile.has(value) && !inStore.has(value)) count++;
    }
    if (count > 0) problems.push({ relation, count });
  }
  return problems;
}

export function describeRelationshipProblems(problems: RelationshipProblem[]): string {
  return problems.map((p) => `${p.relation.child}.${p.relation.column} (${p.count})`).join(", ");
}
