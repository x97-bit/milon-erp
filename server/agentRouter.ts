/**
 * Agent/Reseller Router
 * 
 * Provides agent-specific capabilities:
 * - Agent login (separate from regular user login)
 * - Dashboard stats (clients, commissions)
 * - Create new stores and subscriptions
 * - View own clients list
 * - View commission history
 * - Renew subscriptions for existing clients
 */
import { z } from "zod";
import { router, publicProcedure } from "./trpc";
import { db, schema, queryCache } from "./db";
import { describeAttemptedIdentifier } from "./loginAudit";
import { newPasswordSchema } from "../shared/passwordPolicy";
import { pickEffectiveSubscription, renewalStartDate, addMonths } from "./subscriptionEffective";
import { eq, desc, sql, and, count } from "drizzle-orm";
import { nanoid } from "nanoid";
import { TRPCError } from "@trpc/server";
import bcrypt from "bcryptjs";
import { generateToken, isSessionActive, revokeSession, setSessionCookie, checkLoginRateLimit, resetLoginRateLimit, logAuditEvent, verifyToken, getRealClientIp, type TokenPayload } from "./auth";
import { loginAddressBucket, accountLoginGuard } from "./loginThrottle";
import { agents, agentCommissions, agentNotifications, stores, subscriptions, storeMembers, users } from "../drizzle/schema";
import type { Request, Response } from "express";
import { calculateAgentCommissionAmounts, quoteApprovedAgentSubscription } from "./agentSubscriptionPlans";
import { createHmac, timingSafeEqual } from "crypto";
import { renewalRequestsEnabled } from "./renewalRequestsFlag";
import { decisionInput, detailInput, queueFilterInput } from "./renewalRequestDomainInputs";

// ==================== AGENT MIDDLEWARE ====================
// Custom procedure that verifies agent JWT token
import { initTRPC } from "@trpc/server";
import superjson from "superjson";

interface AgentContext {
  req?: Request;
  res?: Response;
  agent?: {
    id: string;
    name: string;
    username: string;
  };
}

function agentCredentialVersion(credential: string): string {
  const secret = process.env.JWT_SECRET;
  if (!secret) throw new Error("JWT_SECRET environment variable is required");
  return createHmac("sha256", secret)
    .update(`milon-session-credential:${credential}`)
    .digest("base64url");
}

function agentCredentialsMatch(expected: string | undefined, actual: string): boolean {
  if (!expected) return false;
  const expectedBuffer = Buffer.from(expected, "utf8");
  const actualBuffer = Buffer.from(actual, "utf8");
  return expectedBuffer.length === actualBuffer.length && timingSafeEqual(expectedBuffer, actualBuffer);
}

function isExpressRequest(req: Request | undefined): req is Request {
  return Boolean(req && typeof (req as any).get === "function" && (req as any).app);
}

// Resolve the current agent on every protected call. This intentionally does
// not use the principal cache: super-admin agent disable/update mutations live
// outside this router and currently cannot invalidate it.
export async function resolveLiveAgent(token: TokenPayload): Promise<AgentContext["agent"] | null> {
  if (token.role !== "agent" || !await isSessionActive(token, "agent")) return null;

  const [agent] = await db.select({
    id: agents.id,
    name: agents.name,
    username: agents.username,
    password: agents.password,
    isActive: agents.isActive,
  }).from(agents).where(eq(agents.id, token.userId)).limit(1);

  if (!agent || agent.isActive !== true || token.storeId !== agent.username ||
      !agentCredentialsMatch(token.credentialVersion, agentCredentialVersion(agent.password))) {
    return null;
  }

  return { id: agent.id, name: agent.name, username: agent.username };
}

// Helper to extract and resolve an agent from the request.
async function getAgentFromRequest(req?: Request): Promise<AgentContext["agent"] | null> {
  if (!req) return null;
  
  // Check cookie first
  const token = req.cookies?.["milon-agent-session"] || 
    req.headers.authorization?.replace("Bearer ", "");
  
  if (!token) return null;
  
  const payload = verifyToken(token);
  if (!payload) return null;
  // Internal createCaller tests have no Express request. Real HTTP requests
  // always resolve the current active agent before authorization.
  if (!isExpressRequest(req)) {
    return payload.role === "agent"
      ? { id: payload.userId, name: payload.name, username: payload.storeId }
      : null;
  }
  return resolveLiveAgent(payload);
}

// Agent-protected procedure
const t = initTRPC.context<AgentContext>().create({ transformer: superjson });

const agentMiddleware = t.middleware(async ({ ctx, next }) => {
  const agent = await getAgentFromRequest(ctx.req);
  if (!agent) {
    // SECURITY: NOT_FOUND instead of UNAUTHORIZED to prevent API enumeration
    throw new TRPCError({ code: "NOT_FOUND", message: "يرجى تسجيل الدخول كوكيل" });
  }
  return next({ ctx: { ...ctx, agent } });
});

const agentProcedure = publicProcedure.use(async ({ ctx, next }) => {
  const agent = await getAgentFromRequest(ctx.req as Request);
  if (!agent) {
    // SECURITY: NOT_FOUND instead of UNAUTHORIZED to prevent API enumeration
    throw new TRPCError({ code: "NOT_FOUND", message: "يرجى تسجيل الدخول كوكيل" });
  }
  return next({ ctx: { ...ctx, agent } });
});

// ==================== AGENT ROUTER ====================
export const agentRouter = router({
  renewalQueue: agentProcedure.input(queueFilterInput).query(async ({ ctx, input }) => {
    if (!renewalRequestsEnabled()) throw new TRPCError({ code: "NOT_FOUND" });
    const { listForOperator } = await import("./renewalRequestsService");
    return listForOperator({ role: "agent", id: ctx.agent.id }, input);
  }),
  renewalDetail: agentProcedure.input(detailInput).query(async ({ ctx, input }) => {
    if (!renewalRequestsEnabled()) throw new TRPCError({ code: "NOT_FOUND" });
    const { detailForOperator } = await import("./renewalRequestsService");
    return detailForOperator({ role: "agent", id: ctx.agent.id }, input.id);
  }),
  renewalDecide: agentProcedure.input(decisionInput).mutation(async ({ ctx, input }) => {
    if (!renewalRequestsEnabled()) throw new TRPCError({ code: "NOT_FOUND" });
    if (input.action === "assign" || input.agentId !== undefined) throw new TRPCError({ code: "FORBIDDEN" });
    const { decideForOperator } = await import("./renewalRequestsService");
    return decideForOperator({ role: "agent", id: ctx.agent.id }, input);
  }),
  // ==================== AUTH ====================
  login: publicProcedure
    .input(z.object({
      username: z.string().min(1),
      password: z.string().min(1),
    }))
    .mutation(async ({ input, ctx }) => {
      const addressBucket = loginAddressBucket(ctx.req);
      const clientIp = addressBucket.ip;
      // Rate limiting
      const rateCheck = checkLoginRateLimit(clientIp, { limit: addressBucket.limit });
      if (!rateCheck.allowed) {
        throw new TRPCError({
          code: "TOO_MANY_REQUESTS",
          message: `محاولات كثيرة - انتظر ${rateCheck.retryAfter || 60} ثانية`,
        });
      }
      const accountKey = accountLoginGuard.key("agent", input.username);
      const accountCheck = accountLoginGuard.check(accountKey);
      if (!accountCheck.allowed) {
        throw new TRPCError({
          code: "TOO_MANY_REQUESTS",
          message: `محاولات كثيرة - انتظر ${accountCheck.retryAfter || 60} ثانية`,
        });
      }
      // Find agent
      const [agent] = await db.select().from(agents).where(eq(agents.username, input.username));
      if (!agent) {
        accountLoginGuard.fail(accountKey);
        throw new TRPCError({ code: "UNAUTHORIZED", message: "اسم المستخدم أو كلمة المرور غير صحيحة" });
      }

      // Verify password
      const passwordValid = await bcrypt.compare(input.password, agent.password);
      if (!passwordValid) {
        accountLoginGuard.fail(accountKey);
        await logAuditEvent({
          userId: agent.id,
          storeId: "agent",
          action: "agent_login_failed",
          resource: "auth",
          details: { message: "Failed agent login", ...describeAttemptedIdentifier(input.username) },
          ipAddress: clientIp,
        });
        throw new TRPCError({ code: "UNAUTHORIZED", message: "اسم المستخدم أو كلمة المرور غير صحيحة" });
      }

      // Check if active
      if (!agent.isActive) {
        throw new TRPCError({ code: "FORBIDDEN", message: "حساب الوكيل معطل - تواصل مع الإدارة" });
      }

      // Reset rate limit
      resetLoginRateLimit(clientIp);
      accountLoginGuard.clear(accountKey);
      // Generate token with role=agent
      const token = generateToken({
        userId: agent.id,
        storeId: agent.username, // store username for reference
        role: "agent",
        name: agent.name,
        credentialVersion: agentCredentialVersion(agent.password),
      });

      // Set cookie
      if (ctx.res) {
        ctx.res.cookie("milon-agent-session", token, {
          httpOnly: true,
          secure: process.env.NODE_ENV === "production",
          sameSite: "lax",
          path: "/",
          maxAge: 12 * 60 * 60 * 1000, // 12 hours (matches JWT expiry)
        });
      }

      // Log success
      await logAuditEvent({
        userId: agent.id,
        storeId: "agent",
        action: "agent_login_success",
        resource: "auth",
        details: { message: `Agent ${agent.name} logged in` },
        ipAddress: clientIp,
      });

      return {
        success: true,
        // SECURITY: Token is no longer returned; auth relies on the HttpOnly cookie
        agent: {
          id: agent.id,
          name: agent.name,
          username: agent.username,
          phone: agent.phone,
          city: agent.city,
          commissionType: agent.commissionType,
          fixedCommission: agent.fixedCommission,
          commissionRate: agent.commissionRate,
        },
      };
    }),

  logout: agentProcedure.mutation(async ({ ctx }) => {
    const token = ctx.req ? verifyToken(
      ctx.req.cookies?.["milon-agent-session"] || ctx.req.headers.authorization?.replace("Bearer ", "") || ""
    ) : null;
    if (token) {
      await revokeSession(token, "agent");
    }
    if (ctx.res) {
      ctx.res.clearCookie("milon-agent-session", {
        httpOnly: true,
        secure: process.env.NODE_ENV === "production",
        sameSite: "lax",
        path: "/",
      });
    }
    return { success: true };
  }),

  // Get current agent info
  me: agentProcedure.query(async ({ ctx }) => {
    const [agent] = await db.select().from(agents).where(eq(agents.id, ctx.agent.id));
    if (!agent) throw new TRPCError({ code: "NOT_FOUND", message: "الوكيل غير موجود" });
    
    return {
      id: agent.id,
      name: agent.name,
      username: agent.username,
      phone: agent.phone,
      city: agent.city,
      commissionType: agent.commissionType,
      fixedCommission: agent.fixedCommission,
      commissionRate: agent.commissionRate,
      totalEarnings: agent.totalEarnings,
      pendingBalance: agent.pendingBalance,
      isActive: agent.isActive,
    };
  }),

  // ==================== DASHBOARD ====================
  dashboard: agentProcedure.query(async ({ ctx }) => {
    const agentId = ctx.agent.id;

    // Total stores created by this agent
    const [storeCount] = await db
      .select({ count: count() })
      .from(agentCommissions)
      .where(and(
        eq(agentCommissions.agentId, agentId),
        eq(agentCommissions.type, "new_subscription")
      ));

    // Pending commissions (not yet settled)
    const [pendingResult] = await db
      .select({ total: sql<string>`COALESCE(SUM(commission_amount), 0)` })
      .from(agentCommissions)
      .where(and(
        eq(agentCommissions.agentId, agentId),
        eq(agentCommissions.status, "pending")
      ));

    // Settled commissions
    const [settledResult] = await db
      .select({ total: sql<string>`COALESCE(SUM(commission_amount), 0)` })
      .from(agentCommissions)
      .where(and(
        eq(agentCommissions.agentId, agentId),
        eq(agentCommissions.status, "settled")
      ));

    // Total sales amount
    const [totalSales] = await db
      .select({ total: sql<string>`COALESCE(SUM(sale_amount), 0)` })
      .from(agentCommissions)
      .where(eq(agentCommissions.agentId, agentId));

    // Owner's share (what agent owes)
    const [ownerShare] = await db
      .select({ total: sql<string>`COALESCE(SUM(owner_amount), 0)` })
      .from(agentCommissions)
      .where(and(
        eq(agentCommissions.agentId, agentId),
        eq(agentCommissions.status, "pending")
      ));

    // Recent commissions (last 5)
    const recentCommissions = await db
      .select()
      .from(agentCommissions)
      .where(eq(agentCommissions.agentId, agentId))
      .orderBy(desc(agentCommissions.createdAt))
      .limit(5);

    // Get agent info for referral link and limits
    const [agentInfo] = await db.select({
      referralCode: agents.referralCode,
      maxStores: agents.maxStores,
      name: agents.name,
    }).from(agents).where(eq(agents.id, agentId));

    return {
      totalClients: storeCount?.count || 0,
      pendingCommissions: pendingResult?.total || "0",
      settledCommissions: settledResult?.total || "0",
      totalSalesAmount: totalSales?.total || "0",
      ownerPendingAmount: ownerShare?.total || "0",
      recentCommissions,
      referralCode: agentInfo?.referralCode || null,
      maxStores: agentInfo?.maxStores || null,
      agentName: agentInfo?.name || "",
    };
  }),

  subscriptionQuote: agentProcedure
    .input(z.object({
      plan: z.literal("basic").default("basic"),
      months: z.number().int().min(1).max(12).default(12),
    }).strict())
    .query(async ({ input }) => quoteApprovedAgentSubscription(input.plan, input.months)),

  // ==================== CREATE STORE ====================
  createStore: agentProcedure
    .input(z.object({
      storeName: z.string().min(1, "اسم المتجر مطلوب"),
      ownerName: z.string().min(1, "اسم المالك مطلوب"),
      phone: z.string().min(1, "رقم الهاتف مطلوب"),
      city: z.string().optional(),
      plan: z.literal("basic").default("basic"),
      username: z.string().min(3, "اسم المستخدم يجب أن يكون 3 أحرف على الأقل"),
      password: newPasswordSchema,
    }).strict())
    .mutation(async ({ input, ctx }) => {
      const agentId = ctx.agent.id;
      const quote = await quoteApprovedAgentSubscription(input.plan, 12);

      // Get agent details for commission calculation
      const [agent] = await db.select().from(agents).where(eq(agents.id, agentId));
      if (!agent) throw new TRPCError({ code: "NOT_FOUND", message: "الوكيل غير موجود" });

      // Check max stores limit
      if (agent.maxStores) {
        const [currentCount] = await db
          .select({ count: count() })
          .from(agentCommissions)
          .where(and(
            eq(agentCommissions.agentId, agentId),
            eq(agentCommissions.type, "new_subscription")
          ));
        if ((currentCount?.count || 0) >= agent.maxStores) {
          throw new TRPCError({ code: "FORBIDDEN", message: "وصلت للحد الأقصى من المتاجر المسموحة" });
        }
      }

      // Check if username already exists
      const [existingUser] = await db.select().from(users).where(eq(users.username, input.username));
      if (existingUser) {
        throw new TRPCError({ code: "CONFLICT", message: "اسم المستخدم مستخدم بالفعل" });
      }

      const { commissionAmount, ownerAmount } = calculateAgentCommissionAmounts({
        commissionType: agent.commissionType, fixedCommission: agent.fixedCommission, commissionRate: agent.commissionRate, quoteAmountIQD: quote.amountIQD,
      });

      // Create store (wrapped in transaction for atomicity)
      const storeId = nanoid();
      const slug = input.storeName.toLowerCase().replace(/\s+/g, "-").replace(/[^a-z0-9-]/g, "") + "-" + nanoid(6);
      const now = new Date();
      const hashedPassword = await bcrypt.hash(input.password, 12);
      const userOpenId = nanoid();
      const subscriptionId = nanoid();
      const endDate = new Date();
      endDate.setMonth(endDate.getMonth() + 12); // approved annual basic subscription
      const commissionId = nanoid();

      await db.transaction(async (tx) => {
        await tx.insert(stores).values({
          id: storeId,
          name: input.storeName,
          slug,
          ownerOpenId: userOpenId,
          phone: input.phone,
          city: input.city || null,
          currency: "IQD",
          secondaryCurrency: "USD",
          exchangeRate: "1480",
          isActive: true,
          createdAt: now,
          updatedAt: now,
        });

        // Create subscription
        await tx.insert(subscriptions).values({
          id: subscriptionId,
          storeId,
          plan: input.plan,
          status: "active",
          startDate: now,
          endDate,
          maxUsers: quote.maxUsers,
          maxProducts: quote.maxProducts,
          maxMonthlySales: quote.maxMonthlySales,
          storageQuotaMB: quote.storageQuotaMB,
          amount: quote.amountIQD.toString(),
          currency: "IQD",
          paymentMethod: "cash",
          notes: `تم التفعيل بواسطة الوكيل: ${agent.name} — تسعير خادمي للخطة الأساسية`,
          createdAt: now,
          updatedAt: now,
        });

        // Create store owner user account
        await tx.insert(users).values({
          openId: userOpenId,
          storeId,
          name: input.ownerName,
          role: "store_admin",
          username: input.username,
          password: hashedPassword,
          displayName: input.ownerName,
          isActive: true,
          storeName: input.storeName,
          createdAt: now,
          updatedAt: now,
          lastSignedIn: now,
        });

        // Add as store member
        await tx.insert(storeMembers).values({
          id: nanoid(),
          storeId,
          userOpenId,
          role: "owner",
          invitedBy: agentId,
          isActive: true,
          joinedAt: now,
          updatedAt: now,
        });


        // Record commission
        await tx.insert(agentCommissions).values({
          id: commissionId,
          agentId,
          storeId,
          subscriptionId,
          saleAmount: quote.amountIQD.toString(),
          commissionAmount: commissionAmount.toString(),
          ownerAmount: ownerAmount.toString(),
          currency: "IQD",
          status: "pending",
          storeName: input.storeName,
          planName: input.plan,
          type: "new_subscription",
          createdAt: now,
        });

        // Update agent balances
        await tx.update(agents).set({
          totalEarnings: sql`total_earnings + ${commissionAmount}`,
          pendingBalance: sql`pending_balance + ${ownerAmount}`,
          updatedAt: now,
        }).where(eq(agents.id, agentId));
      });

      // Notify admin
      try {
        const forgeBaseUrl = process.env.BUILT_IN_FORGE_API_URL;
        const forgeKey = process.env.BUILT_IN_FORGE_API_KEY;
        if (forgeBaseUrl && forgeKey) {
          await fetch(
            `${forgeBaseUrl}/webdevtoken.v1.WebDevService/SendNotification`,
            {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${forgeKey}`,
                "connect-protocol-version": "1",
              },
              body: JSON.stringify({
                title: "🏪 بيع جديد من وكيل",
                content: `الوكيل: ${agent.name}\nالمتجر: ${input.storeName}\nالمبلغ: ${quote.amountIQD.toLocaleString()} د.ع\nالعمولة: ${commissionAmount.toLocaleString()} د.ع\nللمالك: ${ownerAmount.toLocaleString()} د.ع`,
              }),
            }
          );
        }
      } catch (e) {
        console.error("[Agent] Failed to notify about new sale:", e);
      }

      return {
        success: true,
        storeId,
        storeName: input.storeName,
        username: input.username,
        commissionAmount,
        ownerAmount,
      };
    }),

  // ==================== CLIENTS LIST ====================
  clients: agentProcedure.query(async ({ ctx }) => {
    const commissions = await db
      .select()
      .from(agentCommissions)
      .where(eq(agentCommissions.agentId, ctx.agent.id))
      .orderBy(desc(agentCommissions.createdAt));

    // Get unique store IDs
    const storeIds = Array.from(new Set(commissions.map(c => c.storeId)));
    
    // Get store details with subscription status
    const clientsData = await Promise.all(
      storeIds.map(async (storeId) => {
        const [store] = await db.select().from(stores).where(eq(stores.id, storeId));
        const [sub] = await db
          .select()
          .from(subscriptions)
          .where(eq(subscriptions.storeId, storeId))
          .orderBy(desc(subscriptions.createdAt))
          .limit(1);
        
        const storeCommissions = commissions.filter(c => c.storeId === storeId);
        
        return {
          storeId,
          storeName: store?.name || "غير معروف",
          phone: store?.phone || "",
          city: store?.city || "",
          isActive: store?.isActive || false,
          subscriptionStatus: sub?.status || "unknown",
          subscriptionEndDate: sub?.endDate,
          plan: sub?.plan || "free",
          totalPaid: storeCommissions.reduce((sum, c) => sum + parseFloat(c.saleAmount), 0),
          totalCommission: storeCommissions.reduce((sum, c) => sum + parseFloat(c.commissionAmount), 0),
          createdAt: store?.createdAt,
        };
      })
    );

    return clientsData;
  }),

  // ==================== COMMISSIONS HISTORY ====================
  commissions: agentProcedure
    .input(z.object({
      status: z.enum(["all", "pending", "settled", "cancelled"]).default("all"),
    }).optional())
    .query(async ({ ctx, input }) => {
      const conditions = [eq(agentCommissions.agentId, ctx.agent.id)];
      
      if (input?.status && input.status !== "all") {
        conditions.push(eq(agentCommissions.status, input.status));
      }

      const result = await db
        .select()
        .from(agentCommissions)
        .where(and(...conditions))
        .orderBy(desc(agentCommissions.createdAt));

      return result;
    }),

  // ==================== RENEW SUBSCRIPTION ====================
  renewSubscription: agentProcedure
    .input(z.object({
      storeId: z.string().min(1),
      plan: z.literal("basic").default("basic"),
      months: z.number().min(1).max(12).default(1),
    }).strict())
    .mutation(async ({ input, ctx }) => {
      const agentId = ctx.agent.id;
      if (renewalRequestsEnabled()) {
        const { renewUnmanagedAgentStore } = await import("./renewalRequestFinanceLegacyAgent");
        const result = await renewUnmanagedAgentStore(input, agentId);
        await queryCache.invalidate(`sub:${input.storeId}`);
        return result;
      }
      const quote = await quoteApprovedAgentSubscription(input.plan, input.months);

      // Verify this store belongs to this agent
      const [existingCommission] = await db
        .select()
        .from(agentCommissions)
        .where(and(
          eq(agentCommissions.agentId, agentId),
          eq(agentCommissions.storeId, input.storeId)
        ))
        .limit(1);

      if (!existingCommission) {
        throw new TRPCError({ code: "FORBIDDEN", message: "هذا المتجر ليس من عملائك" });
      }

      // Get agent for commission calc
      const [agent] = await db.select().from(agents).where(eq(agents.id, agentId));
      if (!agent) throw new TRPCError({ code: "NOT_FOUND" });

      const { commissionAmount, ownerAmount } = calculateAgentCommissionAmounts({
        commissionType: agent.commissionType, fixedCommission: agent.fixedCommission, commissionRate: agent.commissionRate, quoteAmountIQD: quote.amountIQD,
      });

      // Create new subscription (wrapped in transaction for atomicity)
      const now = new Date();
      const subscriptionId = nanoid();
      let endDate = now;
      await db.transaction(async (tx) => {
        // TEN-12: extend from the end of the live period (never from an old expired row, never back-dated),
        // and refuse to renew over an administrator freeze or cancellation.
        const effective = pickEffectiveSubscription(
          await tx.select().from(subscriptions).where(eq(subscriptions.storeId, input.storeId)) as any[],
          now,
        );
        if (effective && (effective.status === "suspended" || effective.status === "cancelled")) {
          throw new TRPCError({ code: "FORBIDDEN", message: "اشتراك هذا المتجر موقوف أو ملغى من قبل الإدارة ولا يمكن تجديده من الوكيل" });
        }
        const startDate = renewalStartDate(effective, now);
        endDate = addMonths(startDate, input.months);
        await tx.insert(subscriptions).values({
          id: subscriptionId,
          storeId: input.storeId,
          plan: input.plan,
          status: "active",
          startDate,
          endDate,
          maxUsers: quote.maxUsers,
          maxProducts: quote.maxProducts,
          maxMonthlySales: quote.maxMonthlySales,
          storageQuotaMB: quote.storageQuotaMB,
          amount: quote.amountIQD.toString(),
          currency: "IQD",
          paymentMethod: "cash",
          notes: `تجديد بواسطة الوكيل: ${agent.name} — تسعير خادمي للخطة الأساسية`,
          createdAt: now,
          updatedAt: now,
        });

        // Record commission
        await tx.insert(agentCommissions).values({
          id: nanoid(),
          agentId,
          storeId: input.storeId,
          subscriptionId,
          saleAmount: quote.amountIQD.toString(),
          commissionAmount: commissionAmount.toString(),
          ownerAmount: ownerAmount.toString(),
          currency: "IQD",
          status: "pending",
          storeName: existingCommission.storeName,
          planName: input.plan,
          type: "renewal",
          createdAt: now,
        });

        // Update agent balances
        await tx.update(agents).set({
          totalEarnings: sql`total_earnings + ${commissionAmount}`,
          pendingBalance: sql`pending_balance + ${ownerAmount}`,
          updatedAt: now,
        }).where(eq(agents.id, agentId));
      });

      // The access check caches the effective row for a minute: drop it so the renewal is seen at once.
      await queryCache.invalidate(`sub:${input.storeId}`);
      return {
        success: true,
        commissionAmount,
        ownerAmount,
        newEndDate: endDate,
      };
    }),

  // ==================== CHANGE PASSWORD ====================
  changePassword: agentProcedure
    .input(z.object({
      currentPassword: z.string().min(1),
      newPassword: newPasswordSchema,
    }))
    .mutation(async ({ input, ctx }) => {
      const [agent] = await db.select().from(agents).where(eq(agents.id, ctx.agent.id));
      if (!agent) throw new TRPCError({ code: "NOT_FOUND" });

      const valid = await bcrypt.compare(input.currentPassword, agent.password);
      if (!valid) {
        throw new TRPCError({ code: "UNAUTHORIZED", message: "كلمة المرور الحالية غير صحيحة" });
      }

      const hashed = await bcrypt.hash(input.newPassword, 12);
      await db.update(agents).set({ password: hashed, updatedAt: new Date() }).where(eq(agents.id, ctx.agent.id));

      return { success: true };
    }),

  // ==================== SETTLEMENT HISTORY ====================
  settlementHistory: agentProcedure.query(async ({ ctx }) => {
    // Get all settled commissions for this agent with settlement details
    const settled = await db
      .select()
      .from(agentCommissions)
      .where(and(
        eq(agentCommissions.agentId, ctx.agent.id),
        eq(agentCommissions.status, "settled")
      ))
      .orderBy(desc(agentCommissions.settledAt));

    return { settlements: settled };
  }),

  // ==================== NOTIFICATIONS ====================
  getNotifications: agentProcedure.query(async ({ ctx }) => {
    const notifications = await db
      .select()
      .from(agentNotifications)
      .where(eq(agentNotifications.agentId, ctx.agent.id))
      .orderBy(desc(agentNotifications.createdAt))
      .limit(50);

    const unreadCount = notifications.filter(n => !n.isRead).length;

    return { notifications, unreadCount };
  }),

  markNotificationRead: agentProcedure
    .input(z.object({ notificationId: z.string() }))
    .mutation(async ({ input, ctx }) => {
      await db.update(agentNotifications).set({
        isRead: true,
        readAt: new Date(),
      }).where(and(
        eq(agentNotifications.id, input.notificationId),
        eq(agentNotifications.agentId, ctx.agent.id)
      ));
      return { success: true };
    }),

  markAllNotificationsRead: agentProcedure.mutation(async ({ ctx }) => {
    await db.update(agentNotifications).set({
      isRead: true,
      readAt: new Date(),
    }).where(and(
      eq(agentNotifications.agentId, ctx.agent.id),
      eq(agentNotifications.isRead, false)
    ));
    return { success: true };
  }),
});
