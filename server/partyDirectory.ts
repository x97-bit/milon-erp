import { partyVouchers as vouchers } from "../drizzle/partyVouchers";
import { createHash, randomUUID } from "node:crypto";
import { TRPCError } from "@trpc/server";
import { and, desc, eq, or, ne, isNull, sql } from "drizzle-orm";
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
  normalizeNewCustomerPhone,
} from "../shared/customerDirectory";
import { customerDirectoryWritesEnabled } from "./customerProfileGate";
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
  data: { name: string; phone?: string | null },
  except?: string,
  locked = false,
) {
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
          data.phone ? eq(p.phone, data.phone) : undefined,
        ),
      ),
    )
    .orderBy(p.id)
    .limit(21);
  const rows = locked ? await q.for("update") : await q;
  if (rows.length > 20) return conflict("TOO_MANY_SIMILAR_ACCOUNTS");
  return {
    items: rows.map((r) => ({
      code: r.code,
      name: r.name,
      id: r.id,
      archived: r.archived,
      last4: r.phone?.slice(-4),
    })),
    version: hash([storeId, except, data.name, data.phone, rows]),
  };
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
  v: number,
) {
  const [row] = await tx
    .select()
    .from(p)
    .where(and(eq(p.storeId, storeId), eq(p.id, partyId)))
    .limit(1)
    .for("update");
  if (!row || row.id !== partyId || row.version !== v) return conflict();
  return row;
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
export const partyDirectoryRouter = router({
  preferences: view.query(async ({ ctx }) => {
    const storeId = await requirePartyStore(db, ctx);
    const [row] = await db
      .select()
      .from(prefs)
      .where(and(eq(prefs.storeId, storeId), eq(prefs.userId, ctx.user.userId)))
      .limit(1);
    return {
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
        .extend({ except: id.optional() })
        .strict(),
    )
    .query(async ({ ctx, input }) =>
      matches(db, await requirePartyStore(db, ctx), input, input.except),
    ),
  create: manage
    .input(fields.extend({ requestId: z.string().uuid(), review }).strict())
    .mutation(({ ctx, input }) =>
      db.transaction(async (tx) => {
        const storeId = await requirePartyStore(tx, ctx, true);
        const userId = ctx.user.userId;
        const { requestId, review, ...rest } = input;
        const requestHash = hash([storeId, userId, requestId]);
        const payloadHash = hash(rest);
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
        const dupe = await matches(tx, storeId, rest, undefined, true);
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
        await txEvent(tx, storeId, userId, "party:" + partyId, "create", {
          code,
          reviewed: dupe.items.map((x) => x.id),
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
        const dupe = await matches(tx, storeId, data, id, true);
        if ((dupe.items.length || review) && dupe.version !== review)
          return conflict("IDENTITY_REVIEW_REQUIRED");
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
  archive: manage
    .input(z.object({ id, version, archived: z.boolean() }).strict())
    .mutation(({ ctx, input }) =>
      db.transaction(async (tx) => {
        const storeId = await requirePartyStore(tx, ctx, true);
        const row = await forUpdate(tx, storeId, input.id, input.version);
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
          { version: input.version },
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
          sourceKey: z
            .string()
            .regex(/^(supplier|customer):[a-zA-Z0-9_-]{1,64}$/),
          expectedName: z.string().min(1).max(255),
          confirmed: z.literal(true),
        })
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
        const role = input.sourceKey.split(":")[0];
        if (
          !(await userHasPermission(
            ctx.user,
            role === "supplier" ? "suppliersManage" : "salesAdd",
          ))
        )
          return partyDenied();
        const row = await forUpdate(tx, storeId, input.id, input.version);
        const source = await requireParty(tx, ctx, input.sourceKey, true);
        if (source.name !== input.expectedName || storeId !== source.storeId)
          return conflict();
        const [clash] = await tx
          .select({ id: links.id })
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
        if (clash) return conflict("ROLE_IN_USE");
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
        });
        return { id: row.id };
      }),
    ),
  unlink: manage
    .input(
      z
        .object({ id, version, sourceKey: key, confirmed: z.literal(true) })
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
        const row = await forUpdate(tx, storeId, input.id, input.version);
        if (
          !(await userHasPermission(
            ctx.user,
            input.sourceKey.startsWith("supplier:")
              ? "suppliersManage"
              : "salesAdd",
          ))
        )
          return partyDenied();
        await requireParty(tx, ctx, input.sourceKey, true);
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
        if (!link || link.sourceKey !== input.sourceKey) return conflict();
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
          { sourceKey: link.sourceKey },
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
              and(eq(events.storeId, storeId), eq(events.partyKey, input.key)),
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
