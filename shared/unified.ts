export const partyRoles = [
  "customer",
  "supplier",
  "delivery",
  "employee",
] as const;
export type PartyRole = (typeof partyRoles)[number];
export type UnifiedHit = {
  id: string;
  name: string;
  code: string;
  phone: string | null;
  kind: "person" | "company";
  version: number;
  links: { role: PartyRole; sourceKey: string; name: string }[];
};
export type UnifiedSection =
  | "sale"
  | "maintenance"
  | "debt"
  | "installment"
  | "purchase"
  | "supplier"
  | "delivery"
  | "voucher"
  | "document"
  | "activity";
export const unifiedViews = [
  "receivable",
  "payable",
  "late",
  "undated",
  "payments",
  "reversals",
  "incomplete",
] as const;
export type UnifiedView = (typeof unifiedViews)[number];
export type UnifiedLine = {
  lateDays?: number | null;
  dueState?:
    "settled" | "undated" | "invalid" | "today" | "late" | "future" | null;
  key: string;
  section: UnifiedSection;
  sourceId: string;
  ref: string;
  date: string | null;
  label: string;
  currency: "IQD" | "USD" | null;
  amount: string | null;
  remaining: string | null;
  side: "receivable" | "payable" | null;
  due: string | null;
  paid: string | null;
  method: string | null;
  reversalOf: string | null;
  incomplete: boolean;
};
export type UnifiedScope = {
  storeId: string;
  partyId: string;
  customer?: string;
  supplier?: string;
  delivery?: string;
  employee?: string;
  can: {
    debt: boolean;
    sale: boolean;
    maintenance: boolean;
    installment: boolean;
    supplier: boolean;
    delivery: boolean;
    voucher: boolean;
  };
};
export type UnifiedTotals = {
  currency: "IQD" | "USD";
  receivable: string;
  payable: string;
  net: string;
  late: string;
  undated: string;
  contracts: string;
  incomplete: boolean;
};
export type UnifiedReport = {
  fullExport?: true;
  email?: string | null;
  secondaryPhone?: string | null;
  deliveryPeriod?: { currency: string; net: string | null }[];
  party: UnifiedHit;
  address: string | null;
  note: string | null;
  createdAt: string;
  totals: UnifiedTotals[];
  lines: UnifiedLine[];
  total: number;
  sections: UnifiedSection[];
  incomplete: boolean;
  restricted: boolean;
};
