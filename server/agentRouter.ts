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
import { db, schema } from "./db";
import { eq, desc, sql, and, count } from "drizzle-orm";
import { nanoid } from "nanoid";
import { TRPCError } from "@trpc/server";
import bcrypt from "bcryptjs";
import { generateToken, setSessionCookie, checkLoginRateLimit, resetLoginRateLimit, logAuditEvent, verifyToken, getRealClientIp } from "./auth";
import { agents, agentCommissions, agentNotifications, stores, subscriptions, storeMembers, users } from "../drizzle/schema";
import type { Request, Response } from "express";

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

// Helper to extract agent from request
function getAgentFromRequest(req?: Request): AgentContext["agent"] | null {
  if (!req) return null;
  
  // Check cookie first
  const token = req.cookies?.["milon-agent-session"] || 
    req.headers.authorization?.replace("Bearer ", "");
  
  if (!token) return null;
  
  const payload = verifyToken(token);
  if (!payload || payload.role !== "agent") return null;
  
  return {
    id: payload.userId,
    name: payload.name,
    username: payload.storeId, // we store username in storeId field for agents
  };
}

// Agent-protected procedure
const t = initTRPC.context<AgentContext>().create({ transformer: superjson });

const agentMiddleware = t.middleware(async ({ ctx, next }) => {
  const agent = getAgentFromRequest(ctx.req);
  if (!agent) {
    // SECURITY: NOT_FOUND instead of UNAUTHORIZED to prevent API enumeration
    throw new TRPCError({ code: "NOT_FOUND", message: "يرجى تسجيل الدخول كوكيل" });
  }
  return next({ ctx: { ...ctx, agent } });
});

const agentProcedure = publicProcedure.use(async ({ ctx, next }) => {
  const agent = getAgentFromRequest(ctx.req as Request);
  if (!agent) {
    // SECURITY: NOT_FOUND instead of UNAUTHORIZED to prevent API enumeration
    throw new TRPCError({ code: "NOT_FOUND", message: "يرجى تسجيل الدخول كوكيل" });
  }
  return next({ ctx: { ...ctx, agent } });
});

// ==================== AGENT ROUTER ====================
export const agentRouter = router({
  // ==================== AUTH ====================
  login: publicProcedure
    .input(z.object({
      username: z.string().min(1),
      password: z.string().min(1),
    }))
    .mutation(async ({ input, ctx }) => {
      const clientIp = getRealClientIp(ctx.req);
      
      // Rate limiting
      const rateCheck = checkLoginRateLimit(clientIp);
      if (!rateCheck.allowed) {
        throw new TRPCError({
          code: "TOO_MANY_REQUESTS",
          message: `محاولات كثيرة - انتظر ${rateCheck.retryAfter || 60} ثانية`,
        });
      }

      // Find agent
      const [agent] = await db.select().from(agents).where(eq(agents.username, input.username));
      if (!agent) {
        throw new TRPCError({ code: "UNAUTHORIZED", message: "اسم المستخدم أو كلمة المرور غير صحيحة" });
      }

      // Verify password
      const passwordValid = await bcrypt.compare(input.password, agent.password);
      if (!passwordValid) {
        await logAuditEvent({
          userId: agent.id,
          storeId: "agent",
          action: "agent_login_failed",
          resource: "auth",
          details: { message: `Failed agent login: ${input.username}` },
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

      // Generate token with role=agent
      const token = generateToken({
        userId: agent.id,
        storeId: agent.username, // store username for reference
        role: "agent",
        name: agent.name,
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

  logout: publicProcedure.mutation(async ({ ctx }) => {
    if (ctx.res) {
      ctx.res.clearCookie("milon-agent-session", { path: "/" });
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

  // ==================== CREATE STORE ====================
  createStore: agentProcedure
    .input(z.object({
      storeName: z.string().min(1, "اسم المتجر مطلوب"),
      ownerName: z.string().min(1, "اسم المالك مطلوب"),
      phone: z.string().min(1, "رقم الهاتف مطلوب"),
      city: z.string().optional(),
      plan: z.string().default("basic"),
      saleAmount: z.number().min(0, "مبلغ البيع مطلوب"), // e.g. 75000
      username: z.string().min(3, "اسم المستخدم يجب أن يكون 3 أحرف على الأقل"),
      password: z.string().min(4, "كلمة المرور يجب أن تكون 4 أحرف على الأقل"),
    }))
    .mutation(async ({ input, ctx }) => {
      const agentId = ctx.agent.id;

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

      // Calculate commission
      let commissionAmount: number;
      let ownerAmount: number;
      
      if (agent.commissionType === "fixed") {
        commissionAmount = parseFloat(agent.fixedCommission || "15000");
        ownerAmount = input.saleAmount - commissionAmount;
      } else {
        // percentage
        const rate = parseFloat(agent.commissionRate) / 100;
        commissionAmount = input.saleAmount * rate;
        ownerAmount = input.saleAmount - commissionAmount;
      }

      // Create store (wrapped in transaction for atomicity)
      const storeId = nanoid();
      const slug = input.storeName.toLowerCase().replace(/\s+/g, "-").replace(/[^a-z0-9-]/g, "") + "-" + nanoid(6);
      const now = new Date();
      const hashedPassword = await bcrypt.hash(input.password, 12);
      const userOpenId = nanoid();
      const subscriptionId = nanoid();
      const endDate = new Date();
      endDate.setMonth(endDate.getMonth() + 1); // 1 month subscription
      const commissionId = nanoid();

      await db.transaction(async (tx) => {
        await tx.insert(stores).values({
          id: storeId,
          name: input.storeName,
          slug,
          ownerOpenId: storeId, // will be linked to user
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
          maxUsers: 5,
          maxProducts: 1000,
          maxMonthlySales: 5000,
          storageQuotaMB: 500,
          amount: input.saleAmount.toString(),
          currency: "IQD",
          paymentMethod: "cash",
          notes: `تم التفعيل بواسطة الوكيل: ${agent.name}`,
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

        // Update store ownerOpenId
        await tx.update(stores).set({ ownerOpenId: userOpenId }).where(eq(stores.id, storeId));

        // Record commission
        await tx.insert(agentCommissions).values({
          id: commissionId,
          agentId,
          storeId,
          subscriptionId,
          saleAmount: input.saleAmount.toString(),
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
                content: `الوكيل: ${agent.name}\nالمتجر: ${input.storeName}\nالمبلغ: ${input.saleAmount.toLocaleString()} د.ع\nالعمولة: ${commissionAmount.toLocaleString()} د.ع\nللمالك: ${ownerAmount.toLocaleString()} د.ع`,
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
      plan: z.string().default("basic"),
      saleAmount: z.number().min(0),
      months: z.number().min(1).max(12).default(1),
    }))
    .mutation(async ({ input, ctx }) => {
      const agentId = ctx.agent.id;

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

      // Calculate commission
      let commissionAmount: number;
      let ownerAmount: number;
      
      if (agent.commissionType === "fixed") {
        commissionAmount = parseFloat(agent.fixedCommission || "15000");
        ownerAmount = input.saleAmount - commissionAmount;
      } else {
        const rate = parseFloat(agent.commissionRate) / 100;
        commissionAmount = input.saleAmount * rate;
        ownerAmount = input.saleAmount - commissionAmount;
      }

      // Create new subscription (wrapped in transaction for atomicity)
      const now = new Date();
      const endDate = new Date();
      endDate.setMonth(endDate.getMonth() + input.months);
      const subscriptionId = nanoid();

      await db.transaction(async (tx) => {
        await tx.insert(subscriptions).values({
          id: subscriptionId,
          storeId: input.storeId,
          plan: input.plan,
          status: "active",
          startDate: now,
          endDate,
          maxUsers: 5,
          maxProducts: 1000,
          maxMonthlySales: 5000,
          storageQuotaMB: 500,
          amount: input.saleAmount.toString(),
          currency: "IQD",
          paymentMethod: "cash",
          notes: `تجديد بواسطة الوكيل: ${agent.name}`,
          createdAt: now,
          updatedAt: now,
        });

        // Record commission
        await tx.insert(agentCommissions).values({
          id: nanoid(),
          agentId,
          storeId: input.storeId,
          subscriptionId,
          saleAmount: input.saleAmount.toString(),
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
      newPassword: z.string().min(4),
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
