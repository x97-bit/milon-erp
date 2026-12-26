import { z } from "zod";

export const CUSTOMER_DIRECTORY_PAGE_SIZE = 20;
export const customerDirectoryScopeSchema = z.enum(["sale", "debt", "installment", "maintenance"]);
export type CustomerDirectoryScope = z.infer<typeof customerDirectoryScopeSchema>;

/** Display values remain separate from search keys; keys are NEVER identity. */
export function customerNameKey(value: string): string {
  return value.normalize("NFC")
    .replace(/[\u064B-\u065F\u0670\u06D6-\u06ED]/g, "")
    .replace(/\u0640/g, "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/[۰-۹]/g, digit => String(digit.charCodeAt(0) - 0x06f0))
    .replace(/[٠-٩]/g, digit => String(digit.charCodeAt(0) - 0x0660))
    .trim().replace(/\s+/g, " ").toLowerCase();
}

/** Lookup only, never account linking. */
export function customerPhoneKey(value: string): string | null {
  const ascii = value
    .replace(/[۰-۹]/g, digit => String(digit.charCodeAt(0) - 0x06f0))
    .replace(/[٠-٩]/g, digit => String(digit.charCodeAt(0) - 0x0660))
    .trim();
  if (!ascii || !/^[+\d\s().-]+$/.test(ascii)) return null;
  let digits = ascii.replace(/\D/g, "");
  if (digits.startsWith("009647")) digits = `0${digits.slice(5)}`;
  else if (digits.startsWith("9647")) digits = `0${digits.slice(3)}`;
  else if (/^7\d{9}$/.test(digits)) digits = `0${digits}`;
  return digits || null;
}

/** New contact input only: do not rewrite existing historical contact values. */
export function normalizeNewCustomerPhone(value: string): string | null {
  if (!value.trim()) return "";
  const key = customerPhoneKey(value);
  return key && /^07\d{9}$/.test(key) ? key : null;
}

export function customerCreatePrefill(value: string): { name: string; phone: string } {
  const query = value.trim();
  if (/^(?:C(?:UST)?|A)-/i.test(query)) return { name: "", phone: "" };
  if (customerPhoneKey(query)) return { name: "", phone: query };
  return { name: query, phone: "" };
}

/** Use with SQL LIKE ... ESCAPE '!'; parameters still bind the whole pattern. */
export function escapeCustomerLike(value: string): string {
  return value.replace(/[!%_]/g, character => `!${character}`);
}

export const customerDirectorySearchSchema = z.object({
  query: z.string().max(255),
  offset: z.number().int().min(0).max(100_000).optional(),
  unlinkedOffset: z.number().int().min(0).max(100_000).optional(),
  scope: customerDirectoryScopeSchema.optional(),
}).strict();

export const customerDirectoryCreateSchema = z.object({
  name: z.string().trim().min(1).max(255)
    .transform(value => value.replace(/\s+/g, " "))
    .refine(value => customerNameKey(value).length > 0, "يرجى إدخال اسم واضح"),
  phone: z.string().trim().max(20, "رقم الهاتف يجب ألا يتجاوز 20 حرفاً؛ يرجى تعديله أو تركه فارغاً").optional(),
  note: z.string().trim().max(500).optional(),
  requestId: z.string().min(1).max(128),
  identityReviewVersion: z.string().regex(/^[0-9a-f]{64}$/).optional(),
  scope: customerDirectoryScopeSchema.optional(),
}).strict();

// This is an acknowledgement of a specific set of candidates, not an identity key.
export const customerIdentityReviewSchema = customerDirectoryCreateSchema
  .pick({ name: true, scope: true })
  .extend({ phone: z.string().trim().max(50).optional(), id: z.string().min(1).max(64).optional() })
  .strict();

export const customerDirectoryDetailSchema = z.object({ id: z.string().min(1).max(64) }).strict();
export const customerDirectoryExactPhoneSchema = z.object({
  phone: z.string().max(50),
  offset: z.number().int().min(0).max(100_000).optional(),
  scope: customerDirectoryScopeSchema.optional(),
}).strict();
export const customerDirectoryUpdateSchema = customerDirectoryCreateSchema
  .omit({ requestId: true, scope: true })
  .extend({ id: z.string().min(1).max(64), version: z.string().min(1).max(128), phone: z.string().trim().max(50).optional() }).strict();

export type CustomerDirectoryItem = {
  id: string;
  publicCode: string;
  name: string;
  phone: string | null;
  note?: string | null;
};
export type CustomerDirectoryDetail = CustomerDirectoryItem & { canEdit: boolean; version: string };
export type CustomerDirectorySearchInput = z.input<typeof customerDirectorySearchSchema>;
export type CustomerDirectoryCreateInput = z.input<typeof customerDirectoryCreateSchema>;
export type CustomerDirectorySearchResult = {
  unlinkedHasMore?: boolean;
  unlinked?: { id:string; name:string; code:string; phone:string|null; version:number }[];
  items: CustomerDirectoryItem[];
  exactNameCount: number;
  hasMore: boolean;
};
