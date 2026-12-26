import { storeCustomers } from '../drizzle/customerDirectorySchema';
import { createDirectoryCustomer } from './customerDirectoryService';
import { directoryRights } from './accountAlias';
import type { TRPCContext } from './trpc';
import type { Tx } from './unifiedDirectory';
import { partyVouchers as vouchers } from "../drizzle/partyVouchers";
import { createHash, randomUUID } from "node:crypto";
import { TRPCError } from "@trpc/server";
import { and, desc, eq, or, ne, isNull, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "./db";
import { router, protectedProcedure } from "./trpc";
import { requirePermission, userHasPermission } from "./permissionMiddleware";
import {
  assertPartyActivated,
  partyDenied,
  requireParty,
  requirePartyStore,
  type PartyReader,
} from "./partyAccess";
import {
  xmParties as p,
  xmPartyDocs as docs,
  xmPartyEvents as events,
  xmPartyLinks as links,
  xmPartyPrefs as prefs,
} from "../drizzle/partyDirectory";
import {
  customerNameKey,
  customerPhoneKey,
  normalizeNewCustomerPhone,
} from "../shared/customerDirectory";
import { customerDirectoryWritesEnabled } from "./customerProfileGate";
import { isUnifiedOn } from "./unifiedGate";
import { partyRoles } from "../shared/unified";
import { inspectPartyArchive, inspectPartyRemoval, removalReceiptId } from "./partyRemoval";
const view = protectedProcedure.use(requirePermission("accountingView"));
const manage = view.use(requirePermission("accountingManage"));
const hash = (x: unknown) =>
  createHash("sha256").update(JSON.stringify(x)).digest("hex");
const conflict = (message = "ACCOUNT_CHANGED"): never => {
  throw new TRPCError({ code: "CONFLICT", message });
};
const key = z
  .string()
  .regex(/^(party|customer|supplier|employee|delivery):[A-Za-z0-9_-]{1,64}$/);
const id = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);
const clean = (n: number) =>
  z
    .string()
    .trim()
    .max(n)
    .refine((v) => !/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(v));
const name = clean(160).refine(
  (s) => !!customerNameKey(s) && customerNameKey(s).length <= 180,
);
const phone = clean(32)
  .default("")
  .transform((x) => (x ? normalizeNewCustomerPhone(x) : ""))
  .refine((v) => v !== null && v !== undefined);
const fields = z
  .object({
    kind: z.enum(["company", "person"]),
    name,
    phone,
    category: clean(64).refine(Boolean),
    address: clean(255).default(""),
    note: clean(500).default(""),
  })
  .strict();
const version = z.number().int().positive();
const accountIdentity = z.object({ id, code: z.string().min(1).max(40), version }).strict();
const accountAction = accountIdentity.extend({ reason: clean(500).refine(value => value.length >= 3), confirmed: z.literal(true) }).strict();
const review = z
  .string()
  .regex(/^[a-f0-9]{64}$/)
  .optional();
const txEvent = async (
  tx: Pick<typeof db, "insert">,
  storeId: string,
  userId: string,
  partyKey: string,
  action: string,
  details: unknown,
) => {
  await tx
    .insert(events)
    .values({
      id: randomUUID(),
      storeId,
      userId,
      partyKey,
      action,
      details: JSON.stringify(details),
    });
};
async function matches(
  reader: PartyReader,
  storeId: string,
  data: { name: string; phone?: string | null; secondaryPhone?: string | null },
  except?: string,
  locked = false,
  checkCustomers: boolean | NonNullable<Awaited<ReturnType<typeof directoryRights>>> = false,
) {
  if (data.secondaryPhone && !isUnifiedOn()) return partyDenied();
  const phones = [...new Set([data.phone, data.secondaryPhone].filter((v): v is string => !!v))];
  const q = reader
    .select({
      id: p.id,
      name: p.name,
      code: p.code,
      phone: p.phone,
      archived: p.archived,
      version: p.version,
    })
    .from(p)
    .where(
      and(
        eq(p.storeId, storeId),
        except ? ne(p.id, except) : undefined,
        or(
          eq(p.nameKey, customerNameKey(data.name)),
          ...phones.map(number => eq(p.phone, number)),
          ...(isUnifiedOn() ? phones.map(number => sql`secondary_phone = ${number}`) : []),
        ),
      ),
    )
    .orderBy(p.id)
    .limit(21);
  const rows = locked ? await q.for("update") : await q;
  // The legacy V1 editor and the customer directory used to review only their own kind.
  // Return deep-linkable customer codes; never turn a name/phone match into a link.
  if (checkCustomers) {
    const c = storeCustomers;
    const query = reader.select({id:c.id,code:c.publicCode,name:c.name,phone:c.phone,...(except ? {note:c.note} : {})}).from(c).where(and(
      eq(c.storeId,storeId), or(eq(c.nameKey, customerNameKey(data.name)), ...phones.map(n => eq(c.phoneKey,n))),
      except
        ? sql`NOT EXISTS (SELECT 1 FROM xm_party_links cl WHERE cl.store_id=${storeId} AND cl.party_id=${except} AND cl.role='customer' AND BINARY cl.source_key=BINARY CONCAT('customer:',${sql.raw('`store_customers`.`id`')}))`
        : sql`NOT EXISTS (SELECT 1 FROM xm_party_links cl WHERE cl.store_id=${storeId} AND cl.source_key=CONCAT('customer:',${sql.raw('`store_customers`.`id`')}))`,
      except && typeof checkCustomers === 'object' ? sql`NOT EXISTS (SELECT 1 FROM xm_party_links cl INNER JOIN xm_party_links h ON h.store_id=cl.store_id AND h.party_id=cl.party_id
        WHERE cl.store_id=${storeId} AND cl.role='customer' AND BINARY cl.source_key=BINARY CONCAT('customer:',${sql.raw('`store_customers`.`id`')})
          AND ((${checkCustomers.employee?1:0}=0 AND h.role='employee') OR (${checkCustomers.delivery?1:0}=0 AND h.role='delivery')))` : undefined
    )).orderBy(c.id).limit(21);
    const customers=locked ? await query.for('update') : await query;
    for (const x of customers) rows.push({ ...x, id:`customer:${x.id}`, archived:false, version:1 });
  }
  if (rows.length > 20) return conflict("TOO_MANY_SIMILAR_ACCOUNTS");
  return {
    items: rows.map((r) => ({
      code: r.code,
      name: r.name,
      id: r.id,
      archived: r.archived,
      last4: r.phone?.slice(-4),
    })),
    version: hash([storeId, except, data.name, data.phone, ...(data.secondaryPhone ? [data.secondaryPhone] : []), rows]),
  };
}
async function assertReviewVisible(reader: PartyReader, ctx: TRPCContext, storeId: string, items: {id:string}[], locked = false) {
  // A review token is not a permission grant. Recheck physical sensitive roles
  // on the mutation too, using current reads under the same parent-store lock.
  const [he,hp,ha,hr,delivery] = await Promise.all([
    userHasPermission(ctx.user, "hrEmployeesView"), userHasPermission(ctx.user, "hrPayrollView"),
    userHasPermission(ctx.user, "hrAdvancesView"), userHasPermission(ctx.user, "hrRewardsView"),
    userHasPermission(ctx.user, "salesView"),
  ]);
  const hidden = [...(he && hp && ha && hr ? [] : ["employee"]), ...(delivery ? [] : ["delivery"])];
  const ids = items.filter(item => !item.id.startsWith('customer:')).map(item => item.id);
  if (!hidden.length || !ids.length) return;
  const query = reader.select({id:links.id}).from(links).where(and(
    eq(links.storeId,storeId),inArray(links.partyId,ids),inArray(links.role,hidden),
  )).limit(1);
  const [blocked] = locked ? await query.for('update') : await query;
  if (blocked) return partyDenied();
}
const preferenceKey = z
  .string()
  .regex(
    /^(party|customer|supplier|delivery|employee|maintenance|debt|installment):[a-zA-Z0-9_-]{1,64}$/,
  );
const settings = z
  .object({
    stars: z.array(preferenceKey).max(200),
    recent: z.array(preferenceKey).max(12),
    list: z.boolean(),
  })
  .strict();
async function forUpdate(
  tx: PartyReader,
  storeId: string,
  partyId: string,
  v?: number,
) {
  const [row] = await tx
    .select()
    .from(p)
    .where(and(eq(p.storeId, storeId), eq(p.id, partyId)))
    .limit(1)
    .for("update");
  if (!row || row.storeId !== storeId || row.id !== partyId || v !== undefined && row.version !== v) return conflict();
  return row;
}
const sourceKey = z.string().regex(/^(supplier|customer|delivery|employee):[A-Za-z0-9_-]{1,64}$/);
async function requireLinkPermission(ctx: Parameters<typeof requireParty>[1], source: string) {
  const role = source.split(":")[0];
  if (!partyRoles.some(value => value === role) ||
      (role === "delivery" || role === "employee") && !isUnifiedOn()) return partyDenied();
  const permission = role === "supplier" ? "suppliersManage" :
    role === "employee" ? "hrEmployeesManage" : "salesAdd";
  if (!(await userHasPermission(ctx.user, permission))) return partyDenied();
  return role;
}
const partyView = {
  id: p.id,
  kind: p.kind,
  code: p.code,
  name: p.name,
  category: p.category,
  phone: p.phone,
  note: p.note,
  address: p.address,
  archived: p.archived,
  version: p.version,
};
async function linkV1(tx: Tx, ctx: TRPCContext & {user: NonNullable<TRPCContext['user']>}, input:{id:string;version:number;sourceKey:string;expectedName:string;confirmed:true}) {
  const { storeId } = await requireParty(
    tx,
    ctx,
    "party:" + input.id,
    true,
  );
  const role = await requireLinkPermission(ctx, input.sourceKey);
  // requirePartyStore(write=true) already holds the active store row lock.
  // It serializes competing owners before these current locked reads;
  // xm_source_role/xm_unique_role remain the final database ownership fence.
  const row = await forUpdate(tx, storeId, input.id);
  if (role === "delivery" && row.kind !== "company") return conflict("DELIVERY_REQUIRES_COMPANY");
  const source = await requireParty(tx, ctx, input.sourceKey, true);
  if (source.name !== input.expectedName || storeId !== source.storeId)
    return conflict();
  const [clash] = await tx
    .select()
    .from(links)
    .where(
      and(
        eq(links.storeId, storeId),
        or(
          eq(links.sourceKey, input.sourceKey),
          and(eq(links.partyId, input.id), eq(links.role, role)),
        ),
      ),
    )
    .limit(1)
    .for("update");
  if (clash?.partyId === row.id && clash.sourceKey === input.sourceKey &&
      clash.role === role && input.version <= row.version) return { id: row.id };
  if (clash) return conflict("ROLE_IN_USE");
  if (row.version !== input.version) return conflict();
  await tx
    .insert(links)
    .values({
      id: randomUUID(),
      storeId,
      partyId: row.id,
      role,
      sourceKey: input.sourceKey,
      userId: ctx.user.userId,
    });
  await tx
    .update(p)
    .set({ version: row.version + 1 })
    .where(and(eq(p.id, row.id), eq(p.storeId, storeId)));
  await txEvent(tx, storeId, ctx.user.userId, "party:" + row.id, "link", {
    sourceKey: input.sourceKey,
    version: input.version,
  });
  return { id: row.id };
 }

export const partyDirectoryRouter = router({
  preferences: view.query(async ({ ctx }) => {
    const storeId = await requirePartyStore(db, ctx);
    const [row] = await db
      .select()
      .from(prefs)
      .where(and(eq(prefs.storeId, storeId), eq(prefs.userId, ctx.user.userId)))
      .limit(1);
    return {
      ...(isUnifiedOn(storeId, "read") ? { unified: {
        enabled: true,
        write: isUnifiedOn() && customerDirectoryWritesEnabled() && await userHasPermission(ctx.user,"accountingManage"),
      } } : {}),
      version: row?.version ?? 0,
      settings: row ? settings.parse(JSON.parse(row.settings)) : null,
    };
  }),
  savePreferences: view
    .input(z.object({ settings, version: z.number().int().min(0) }).strict())
    .mutation(({ ctx, input }) =>
      db.transaction(async (tx) => {
        assertPartyActivated();
        const storeId = await requirePartyStore(tx, ctx, false, true);
        if (!customerDirectoryWritesEnabled()) return partyDenied();
        const userId = ctx.user.userId;
        const cond = and(eq(prefs.storeId, storeId), eq(prefs.userId, userId));
        const [old] = await tx
          .select()
          .from(prefs)
          .where(cond)
          .limit(1)
          .for("update");
        if ((old?.version ?? 0) !== input.version)
          return conflict("PREFERENCES_CHANGED");
        const values = {
          storeId,
          userId,
          settings: JSON.stringify(input.settings),
          version: input.version + 1,
          updatedAt: new Date(),
        };
        if (old) await tx.update(prefs).set(values).where(cond);
        else await tx.insert(prefs).values(values);
        return { settings: input.settings, version: values.version };
      }),
    ),
  check: manage
    .input(
      fields
        .pick({ name: true, phone: true })
        .extend({ except: id.optional(), secondaryPhone: clean(32)
          .transform(value => value ? normalizeNewCustomerPhone(value) : "")
          .refine(value => value !== null && value !== undefined).optional() })
        .strict(),
    )
    .query(async ({ ctx, input }) => {
      const storeId = await requirePartyStore(db, ctx);
      const rights = await directoryRights(ctx);
      const result = await matches(db, storeId, input, input.except, false, input.except ? rights?.phone ? rights : false : !!rights?.phone);
      if (!result.items.length) return result;
      // Never suggest a physically restricted identity, or hand out a review
      // token authorizing a distinct creation against a hidden candidate.
      await assertReviewVisible(db,ctx,storeId,result.items);
      const phone = await userHasPermission(ctx.user, "salesAdd");
      return { ...result, items: result.items.map(x => ({ ...x, last4: phone ? x.last4 : undefined })) };
    }),
  create: manage
    .input(fields.extend({ requestId: z.string().uuid(), review,
      email: clean(254).refine(value => value === "" || z.string().email().safeParse(value).success).optional(),
      secondaryPhone: clean(32)
        .transform(value => value ? normalizeNewCustomerPhone(value) : "")
        .refine(value => value !== null && value !== undefined).optional(),
    }).strict())
    .mutation(({ ctx, input }) =>
      db.transaction(async (tx) => {
        const storeId = await requirePartyStore(tx, ctx, true);
        const userId = ctx.user.userId;
        const { requestId, review, email, secondaryPhone, ...rest } = input;
        const hasContacts = email !== undefined || secondaryPhone !== undefined;
        if (hasContacts && !isUnifiedOn()) return partyDenied();
        const requestHash = hash([storeId, userId, requestId]);
        const payloadHash = hash({ ...rest,
          ...(email !== undefined ? { email } : {}),
          ...(secondaryPhone !== undefined ? { secondaryPhone } : {}),
        });
        // A removed create request must never recreate/reactivate its account,
        // even after an explicit restore. The receipt contains no contact data.
        const [removed] = await tx.select({ id: events.id }).from(events)
          .where(and(eq(events.storeId, storeId), eq(events.id, removalReceiptId(storeId, requestHash))))
          .limit(1).for("update");
        if (removed) return conflict("CREATE_REQUEST_REMOVED");
        const [old] = await tx
          .select()
          .from(p)
          .where(and(eq(p.storeId, storeId), eq(p.requestHash, requestHash)))
          .limit(1)
          .for("update");
        if (old) {
          if (old.payloadHash !== payloadHash) return conflict();
          return { id: old.id, code: old.code };
        }
        const dupe = await matches(tx, storeId, { ...rest, secondaryPhone }, undefined, true, !!(await directoryRights(ctx))?.phone);
        if ((dupe.items.length || review) && dupe.version !== review)
          return conflict("IDENTITY_REVIEW_REQUIRED");
        const partyId = randomUUID();
        const code =
          "A-" + partyId.replaceAll("-", "").slice(0, 12).toUpperCase();
        await tx
          .insert(p)
          .values({
            ...rest,
            id: partyId,
            storeId,
            userId,
            phone: rest.phone || null,
            nameKey: customerNameKey(rest.name),
            requestHash,
            payloadHash,
            code,
          });
        // Additive columns intentionally stay out of the legacy Drizzle model.
        // These writes require explicit fields; the pilot also checks both phone columns for matches.
        if (hasContacts) {
          const assignments = [
            ...(email !== undefined ? [sql`email = ${email || null}`] : []),
            ...(secondaryPhone !== undefined ? [sql`secondary_phone = ${secondaryPhone || null}`] : []),
          ];
          await tx.execute(sql`UPDATE xm_parties SET ${sql.join(assignments, sql`, `)}
            WHERE store_id = ${storeId} AND id = ${partyId}`);
        }
        await txEvent(tx, storeId, userId, "party:" + partyId, "create", {
          code,
          reviewed: dupe.items.map((x) => x.id),
          removalEvidence: hasContacts ? 0 : 1,
          requestHash,
          payloadHash,
        });
        return { id: partyId, code };
      }),
    ),
  edit: manage
    .input(fields.extend({ id, version, review }).strict())
    .mutation(({ ctx, input }) =>
      db.transaction(async (tx) => {
        const { id, version, review, ...data } = input;
        const { storeId } = await requireParty(tx, ctx, "party:" + id, true);
        const row = await forUpdate(tx, storeId, id, version);
        if (data.kind !== "company") {
          const [delivery] = await tx.select({ id: links.id }).from(links)
            .where(and(eq(links.storeId, storeId), eq(links.partyId, id), eq(links.role, "delivery")))
            .limit(1).for("update");
          if (delivery) return conflict("DELIVERY_REQUIRES_COMPANY");
        }
        const identityChanged = customerNameKey(row.name) !== customerNameKey(data.name) ||
          customerPhoneKey(row.phone || "") !== customerPhoneKey(data.phone || "");
        const rights = identityChanged ? await directoryRights(ctx) : undefined;
        const dupe = identityChanged ? await matches(tx, storeId, data, id, true, rights?.phone ? rights : false) : {items:[],version:""};
        if (identityChanged) {
          await assertReviewVisible(tx,ctx,storeId,dupe.items,true);
          if ((dupe.items.length || review) && dupe.version !== review)
            return conflict("IDENTITY_REVIEW_REQUIRED");
        }
        await tx
          .update(p)
          .set({
            ...data,
            phone: data.phone || null,
            nameKey: customerNameKey(data.name),
            version: version + 1,
          })
          .where(and(eq(p.storeId, storeId), eq(p.id, id)));
        const changed = Object.keys(data).filter(
          (k) =>
            (row[k as keyof typeof data] ?? "") !==
            data[k as keyof typeof data],
        );
        await txEvent(tx, storeId, ctx.user.userId, "party:" + id, "edit", {
          version,
          changed,
          reviewed: dupe.items.map((r) => r.id),
        });
        return { id };
      }),
    ),
  removalReview: manage.input(accountIdentity).query(({ ctx, input }) =>
    db.transaction(async (tx) => {
      const storeId = await requirePartyStore(tx, ctx, true);
      await requireParty(tx, ctx, "party:" + input.id, false);
      const row = await forUpdate(tx, storeId, input.id, input.version);
      if (row.code !== input.code) return conflict();
      return {
        id: row.id, code: row.code, version: row.version,
        removal: await inspectPartyRemoval(tx, storeId, row),
        archive: await inspectPartyArchive(tx, storeId, row),
      };
    })),
  removeEmpty: manage.input(accountAction).mutation(({ ctx, input }) =>
    db.transaction(async (tx) => {
      const storeId = await requirePartyStore(tx, ctx, true);
      await requireParty(tx, ctx, "party:" + input.id, false);
      const row = await forUpdate(tx, storeId, input.id, input.version);
      if (row.code !== input.code) return conflict();
      const check = await inspectPartyRemoval(tx, storeId, row);
      if (!check.allowed) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "REMOVAL_BLOCKED" });
      const receiptId = removalReceiptId(storeId, row.requestHash);
      const [receipt] = await tx.select().from(events)
        .where(and(eq(events.storeId, storeId), eq(events.id, receiptId))).limit(1).for("update");
      if (receipt && (receipt.partyKey !== "party:" + row.id || receipt.action !== "removal_receipt")) return conflict();
      if (!receipt) await tx.insert(events).values({
        id: receiptId, storeId, userId: ctx.user.userId, partyKey: "party:" + row.id,
        action: "removal_receipt", details: JSON.stringify({ requestHash: row.requestHash }),
      });
      // No DELETE or cascade: retain the unique create-request row and recovery
      // evidence. This is an audited archive, not physical erasure.
      await tx.update(p).set({ archived: true, version: row.version + 1 })
        .where(and(eq(p.storeId, storeId), eq(p.id, row.id), eq(p.version, input.version)));
      await txEvent(tx, storeId, ctx.user.userId, "party:" + row.id, "remove_empty", {
        version: row.version, code: row.code, reason: input.reason, kind: "reversible", physicalDelete: false,
      });
      return { id: row.id, kind: "reversible" as const };
    })),
  archive: manage
    .input(accountAction.extend({ archived: z.boolean() }).strict())
    .mutation(({ ctx, input }) =>
      db.transaction(async (tx) => {
        const storeId = await requirePartyStore(tx, ctx, true);
        await requireParty(tx, ctx, "party:" + input.id, false);
        const row = await forUpdate(tx, storeId, input.id, input.version);
        if (row.code !== input.code) return conflict();
        if (input.archived === row.archived) return conflict();
        const [link] = await tx
          .select({ id: links.id })
          .from(links)
          .where(and(eq(links.storeId, storeId), eq(links.partyId, input.id)))
          .limit(1)
          .for("update");
        if (link && input.archived) return conflict("ACTIVE_ROLE");
        if (input.archived) {
          const [live] = await tx
            .select({ id: vouchers.id })
            .from(vouchers)
            .where(
              and(
                eq(vouchers.storeId, storeId),
                eq(vouchers.partyKey, "party:" + row.id),
                isNull(vouchers.reversalOf),
                sql`NOT EXISTS (SELECT 1 FROM xm_party_vouchers rev WHERE rev.store_id=${storeId} AND rev.reversal_of=${vouchers.id})`,
              ),
            )
            .limit(1)
            .for("update");
          if (live) return conflict("ACTIVE_VOUCHER");
        }
        await tx
          .update(p)
          .set({ archived: input.archived, version: input.version + 1 })
          .where(and(eq(p.storeId, storeId), eq(p.id, input.id)));
        await txEvent(
          tx,
          storeId,
          ctx.user.userId,
          "party:" + input.id,
          input.archived ? "archive" : "restore",
          { version: input.version, code: row.code, reason: input.reason },
        );
        return { id: row.id };
      }),
    ),
  link: manage
    .input(
      z
        .object({
          id,
          version,
          sourceKey,
          expectedName: z.string().min(1).max(255),
          confirmed: z.literal(true),
        })
        .strict(),
    )
    .mutation(({ ctx, input }) =>
      db.transaction(tx => linkV1(tx, ctx, input)),
    ),
  // V1 only: compose the same two existing, authorized operations atomically.
  // No V2 tables/columns or rollout writes. A match in the customer directory
  // requires an explicit link of that profile instead of a duplicate creation.
  useAsCustomer: manage.use(requirePermission('salesAdd')).input(z.object({
    id, code: accountIdentity.shape.code, version, confirmed: z.literal(true),
    expectedName: name,
  }).strict()).mutation(({ctx,input}) => db.transaction(async tx=>{
    const rights = await directoryRights(ctx);
    if (!rights?.manage || !rights.phone) return partyDenied();
    const {storeId} = await requireParty(tx, ctx, 'party:'+input.id, true);
    const card = await forUpdate(tx, storeId, input.id, input.version);
    if (card.code!==input.code || card.name!==input.expectedName || card.archived) return conflict();
    const [reserved] = await tx.select({id:links.id}).from(links).where(and(eq(links.storeId,storeId),eq(links.partyId,card.id),inArray(links.role,['customer','delivery','employee']))).limit(1).for('update');
    if (reserved) return conflict('ROLE_IN_USE');
    const number = normalizeNewCustomerPhone(card.phone || '');
    if (number===null) return conflict('INVALID_CONTACT');
    // Use a server-only random creation key: never let a caller replay an
    // arbitrary existing customer's creation request as proof of identity.
    const customer=await createDirectoryCustomer(tx,storeId,{name:card.name,phone:number,scope:'sale',requestId:randomUUID()},ctx.user.userId);
    await linkV1(tx,ctx,{id:card.id,version:input.version,confirmed:true,sourceKey:'customer:'+customer.id,expectedName:customer.name});
    return {id:customer.id,name:customer.name,phone:customer.phone,publicCode:customer.publicCode};
  })),
  unlink: manage
    .input(
      z
        .object({ id, version, sourceKey, confirmed: z.literal(true) })
        .strict(),
    )
    .mutation(({ ctx, input }) =>
      db.transaction(async (tx) => {
        const { storeId } = await requireParty(
          tx,
          ctx,
          "party:" + input.id,
          true,
        );
        await requireLinkPermission(ctx, input.sourceKey);
        const row = await forUpdate(tx, storeId, input.id);
        // Detaching an existing inactive profile is not creating/reactivating it.
        await requireParty(tx, ctx, input.sourceKey, false);
        const where = and(
          eq(links.storeId, storeId),
          eq(links.sourceKey, input.sourceKey),
          eq(links.partyId, input.id),
        );
        const [link] = await tx
          .select()
          .from(links)
          .where(where)
          .limit(1)
          .for("update");
        if (!link) {
          const [last] = await tx.select({ action: events.action, details: events.details }).from(events)
            .where(and(eq(events.storeId, storeId), eq(events.partyKey, "party:" + row.id),
              eq(events.action, "unlink"),
              sql`JSON_EXTRACT(${events.details}, '$.version') = ${input.version}`,
              sql`JSON_UNQUOTE(JSON_EXTRACT(${events.details}, '$.sourceKey')) = ${input.sourceKey}`))
            .orderBy(desc(events.createdAt), desc(events.id)).limit(1).for("update");
          if (last?.action === "unlink" && JSON.parse(last.details).version === input.version &&
              row.version === input.version + 1) return { id: row.id };
        }
        if (!link || link.sourceKey !== input.sourceKey) return conflict();
        if (row.version !== input.version) return conflict();
        if ((await import("./partyObligation")).partyFinanceEnabled() && input.sourceKey.startsWith("customer:")) {
          const [owned] = await tx.execute(sql`SELECT po.id FROM xm_party_obligations po
            INNER JOIN debts d ON d.store_id=po.store_id AND d.id=po.debt_id
            WHERE po.store_id=${storeId} AND po.party_id=${input.id}
              AND BINARY d.customer_profile_id=BINARY ${input.sourceKey.slice(9)} LIMIT 1 FOR UPDATE`);
          if (Array.isArray(owned) && owned.length) return conflict("لا يمكن فصل ملف يحمل ملكية التزامات موثقة؛ راجع المحاسب دون نقل التاريخ المالي");
        }
        await tx.delete(links).where(where);
        await tx
          .update(p)
          .set({ version: row.version + 1 })
          .where(and(eq(p.id, row.id), eq(p.storeId, storeId)));
        await txEvent(
          tx,
          storeId,
          ctx.user.userId,
          "party:" + row.id,
          "unlink",
          { sourceKey: link.sourceKey, version: input.version },
        );
        return { id: row.id };
      }),
    ),
  detail: view
    .input(
      z.object({ key, offset: z.number().int().min(0).default(0) }).strict(),
    )
    .query(async ({ ctx, input }) => {
      const { storeId, name } = await requireParty(db, ctx, input.key, false);
      const admin = await userHasPermission(ctx.user, "accountingManage");
      const [profile] = input.key.startsWith("party:")
        ? await db
            .select(partyView)
            .from(p)
            .where(and(eq(p.storeId, storeId), eq(p.id, input.key.slice(6))))
            .limit(1)
        : [];
      const t = schema.expenses;
      const rows = await db
        .select({
          id: docs.id,
          kind: docs.kind,
          note: docs.note,
          sourceId: docs.sourceId,
          createdAt: docs.createdAt,
          description: t.description,
          iqd: t.amountDinar,
          usd: t.amountUSD,
          date: t.expenseDate,
        })
        .from(docs)
        .leftJoin(
          t,
          and(
            eq(t.storeId, storeId),
            eq(t.id, docs.sourceId),
            eq(docs.kind, "expense"),
          ),
        )
        .where(and(eq(docs.storeId, storeId), eq(docs.partyKey, input.key)))
        .orderBy(desc(docs.createdAt), desc(docs.id))
        .offset(input.offset)
        .limit(31);
      const log = admin
        ? await db
            .select({
              id: events.id,
              action: events.action,
              at: events.createdAt,
              actor: events.userId,
              details: events.details,
            })
            .from(events)
            .where(
              and(eq(events.storeId, storeId), eq(events.partyKey, input.key),
                // This is the legacy detail contract, not the unified role log.
                // Filter BEFORE pagination so even counts cannot disclose roles.
                sql`COALESCE(JSON_UNQUOTE(JSON_EXTRACT(${events.details}, '$.sourceKey')), '') NOT REGEXP '^(employee|delivery):'`),
            )
            .orderBy(desc(events.createdAt), desc(events.id))
            .limit(30)
            .offset(input.offset)
        : [];
      return {
        key: input.key,
        name,
        profile: profile ?? null,
        admin,
        rows: rows.slice(0, 30),
        more: rows.length > 30 || log.length === 30,
        log: log.map(({ details, ...r }) => ({
          ...r,
          changed: (JSON.parse(details).changed ?? []) as string[],
          reason: ["archive", "restore", "remove_empty"].includes(r.action) &&
            typeof JSON.parse(details).reason === "string" ? JSON.parse(details).reason as string : null,
        })),
      };
    }),
  expenseOptions: manage
    .input(
      z.object({ q: clean(100), offset: z.number().int().min(0) }).strict(),
    )
    .query(async ({ ctx, input }) => {
      const storeId = await requirePartyStore(db, ctx);
      const t = schema.expenses;
      return db
        .select({
          id: t.id,
          label: t.description,
          category: t.category,
          reference: t.reference,
          iqd: t.amountDinar,
          usd: t.amountUSD,
          date: t.expenseDate,
        })
        .from(t)
        .leftJoin(
          docs,
          and(
            eq(docs.storeId, storeId),
            eq(docs.kind, "expense"),
            eq(docs.sourceId, t.id),
          ),
        )
        .where(
          and(
            eq(t.storeId, storeId),
            isNull(docs.id),
            input.q
              ? or(
                  ...[
                    t.description,
                    t.category,
                    t.reference,
                    t.expenseDate,
                    t.id,
                  ].map((col) => sql`locate(${input.q},${col}) > 0`),
                )
              : undefined,
          ),
        )
        .orderBy(desc(t.expenseDate), desc(t.id))
        .limit(21)
        .offset(input.offset);
    }),
  attach: manage
    .input(
      z
        .object({
          key,
          kind: z.enum(["expense", "note", "reference"]),
          sourceId: id.optional(),
          note: clean(500),
          requestId: z.string().uuid(),
        })
        .strict(),
    )
    .mutation(({ ctx, input }) =>
      db.transaction(async (tx) => {
        const { storeId } = await requireParty(tx, ctx, input.key, true);
        const sourceId =
          input.kind === "expense" ? input.sourceId : input.requestId;
        if (!sourceId || (!input.note && input.kind !== "expense"))
          return conflict("DOCUMENT_REQUIRED");
        if (input.kind === "expense") {
          const t = schema.expenses;
          const [row] = await tx
            .select({ id: t.id })
            .from(t)
            .where(and(eq(t.storeId, storeId), eq(t.id, sourceId)))
            .limit(1)
            .for("update");
          if (row?.id !== sourceId) return partyDenied();
        }
        const [used] = await tx
          .select()
          .from(docs)
          .where(
            and(
              eq(docs.storeId, storeId),
              eq(docs.kind, input.kind),
              eq(docs.sourceId, sourceId),
            ),
          )
          .limit(1)
          .for("update");
        if (used) {
          if (used.partyKey === input.key && used.note === input.note)
            return { id: used.id };
          return conflict("DOCUMENT_ASSIGNED");
        }
        const docId = randomUUID();
        await tx
          .insert(docs)
          .values({
            id: docId,
            userId: ctx.user.userId,
            storeId,
            partyKey: input.key,
            sourceId,
            kind: input.kind,
            note: input.note,
          });
        await txEvent(tx, storeId, ctx.user.userId, input.key, input.kind, {
          docId,
          sourceId,
        });
        return { id: docId };
      }),
    ),
  detachExpense: manage
    .input(z.object({ key, id, confirmed: z.literal(true) }).strict())
    .mutation(({ ctx, input }) =>
      db.transaction(async (tx) => {
        const { storeId } = await requireParty(tx, ctx, input.key, true);
        const where = and(
          eq(docs.storeId, storeId),
          eq(docs.partyKey, input.key),
          eq(docs.id, input.id),
          eq(docs.kind, "expense"),
        );
        const [row] = await tx
          .select()
          .from(docs)
          .where(where)
          .limit(1)
          .for("update");
        if (!row) return conflict();
        await tx.delete(docs).where(where);
        await txEvent(tx, storeId, ctx.user.userId, input.key, "detach", {
          id: row.id,
          sourceId: row.sourceId,
        });
        return { id: input.id };
      }),
    ),
});
