import { z } from "zod";
import { db, schema } from "./db";
import { eq, desc, and, count, sql, or, like } from "drizzle-orm";
import { nanoid } from "nanoid";
import { TRPCError } from "@trpc/server";
import { router, protectedProcedure, superAdminProcedure } from "./trpc";
import { writeAdminSupportReply } from "./supportReplyWrite";

function canManageStoreSupportTickets(role: string) {
  return role === "admin" || role === "root" || role === "store_admin";
}

function assertStoreTicketAccess(
  user: { userId: string; role: string },
  ticket: { openedBy: string | null },
) {
  if (canManageStoreSupportTickets(user.role) || ticket.openedBy === user.userId) return;
  throw new TRPCError({ code: "FORBIDDEN", message: "ليس لديك صلاحية للوصول إلى هذه التذكرة" });
}

async function notifyOwner({ title, content }: { title: string; content: string }): Promise<boolean> {
  const forgeBaseUrl = process.env.BUILT_IN_FORGE_API_URL;
  const forgeKey = process.env.BUILT_IN_FORGE_API_KEY;
  if (!forgeBaseUrl || !forgeKey) return false;
  try {
    const resp = await fetch(
      `${forgeBaseUrl}/webdevtoken.v1.WebDevService/SendNotification`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${forgeKey}`,
          "connect-protocol-version": "1",
        },
        body: JSON.stringify({ title, content }),
      }
    );
    return resp.ok;
  } catch {
    return false;
  }
}

// ============================================
// SUPPORT TICKET ROUTER
// Store owners create/view tickets, Super Admin manages them
// ============================================

export const supportRouter = router({
  // ==================== STORE OWNER PROCEDURES ====================

  // Create a new support ticket
  create: protectedProcedure
    .input(z.object({
      subject: z.string().min(3).max(500),
      category: z.enum(["technical", "billing", "feature_request", "general"]),
      priority: z.enum(["low", "normal", "high", "urgent"]).default("normal"),
      message: z.string().min(5).max(5000),
      attachments: z.array(z.string()).optional(), // array of image URLs
    }))
    .mutation(async ({ input, ctx }) => {
      const ticketId = nanoid();
      const replyId = nanoid();
      const now = new Date();

      // Get the real store name
      const [store] = await db.select({ name: schema.stores.name })
        .from(schema.stores)
        .where(eq(schema.stores.id, ctx.user.storeId))
        .limit(1);
      const storeName = store?.name || "متجر";

      // Create the ticket
      await db.insert(schema.supportTickets).values({
        id: ticketId,
        storeId: ctx.user.storeId,
        storeName,
        openedBy: ctx.user.userId,
        openedByName: ctx.user.name || "مستخدم",
        subject: input.subject,
        category: input.category,
        priority: input.priority,
        status: "open",
        lastReplyAt: now,
        lastReplyBy: "store",
        createdAt: now,
        updatedAt: now,
      });

      // Create the first message as a reply
      await db.insert(schema.supportReplies).values({
        id: replyId,
        ticketId,
        senderId: ctx.user.userId,
        senderName: ctx.user.name || "مستخدم",
        senderRole: "store",
        message: input.message,
        attachments: input.attachments ? JSON.stringify(input.attachments) : null,
        createdAt: now,
      });

      return { id: ticketId };
    }),

  // List tickets for the current store
  list: protectedProcedure
    .input(z.object({
      status: z.enum(["all", "open", "in_progress", "resolved", "closed"]).default("all"),
      search: z.string().optional(),
    }).optional())
    .query(async ({ input, ctx }) => {
      const storeId = ctx.user.storeId;
      const status = input?.status || "all";
      const search = input?.search;

      const conditions = [eq(schema.supportTickets.storeId, storeId)];
      // The catalog has no supportView/supportManage fields. Store managers may
      // work all store tickets; employees may access only tickets they opened.
      if (!canManageStoreSupportTickets(ctx.user.role)) {
        conditions.push(eq(schema.supportTickets.openedBy, ctx.user.userId));
      }
      if (status !== "all") {
        conditions.push(eq(schema.supportTickets.status, status));
      }
      if (search) {
        conditions.push(
          or(
            like(schema.supportTickets.subject, `%${search}%`),
            like(schema.supportTickets.category, `%${search}%`)
          )!
        );
      }

      const tickets = await db
        .select()
        .from(schema.supportTickets)
        .where(and(...conditions))
        .orderBy(desc(schema.supportTickets.updatedAt));

      return tickets;
    }),

  // Get ticket details with all replies
  getById: protectedProcedure
    .input(z.object({ id: z.string() }))
    .query(async ({ input, ctx }) => {
      const [ticket] = await db
        .select()
        .from(schema.supportTickets)
        .where(
          and(
            eq(schema.supportTickets.id, input.id),
            eq(schema.supportTickets.storeId, ctx.user.storeId)
          )
        );

      if (!ticket) {
        throw new TRPCError({ code: "NOT_FOUND", message: "التذكرة غير موجودة" });
      }
      assertStoreTicketAccess(ctx.user, ticket);

      const replies = await db
        .select()
        .from(schema.supportReplies)
        .where(eq(schema.supportReplies.ticketId, input.id))
        .orderBy(schema.supportReplies.createdAt);

      return {
        ...ticket,
        replies: replies.map(r => ({
          ...r,
          attachments: r.attachments ? JSON.parse(r.attachments) : [],
        })),
      };
    }),

  // Reply to a ticket (store owner)
  reply: protectedProcedure
    .input(z.object({
      ticketId: z.string(),
      message: z.string().min(1).max(5000),
      attachments: z.array(z.string()).optional(),
    }))
    .mutation(async ({ input, ctx }) => {
      // Verify ticket belongs to this store
      const [ticket] = await db
        .select()
        .from(schema.supportTickets)
        .where(
          and(
            eq(schema.supportTickets.id, input.ticketId),
            eq(schema.supportTickets.storeId, ctx.user.storeId)
          )
        );

      if (!ticket) {
        throw new TRPCError({ code: "NOT_FOUND", message: "التذكرة غير موجودة" });
      }
      assertStoreTicketAccess(ctx.user, ticket);

      if (ticket.status === "closed") {
        throw new TRPCError({ code: "BAD_REQUEST", message: "لا يمكن الرد على تذكرة مغلقة" });
      }

      const now = new Date();
      const replyId = nanoid();

      await db.insert(schema.supportReplies).values({
        id: replyId,
        ticketId: input.ticketId,
        senderId: ctx.user.userId,
        senderName: ctx.user.name || "مستخدم",
        senderRole: "store",
        message: input.message,
        attachments: input.attachments ? JSON.stringify(input.attachments) : null,
        createdAt: now,
      });

      // Update ticket
      await db.update(schema.supportTickets)
        .set({
          lastReplyAt: now,
          lastReplyBy: "store",
          updatedAt: now,
          // If it was resolved, reopen it
          status: ticket.status === "resolved" ? "open" : ticket.status,
        })
        .where(eq(schema.supportTickets.id, input.ticketId));

      return { success: true };
    }),

  // Close a ticket (store owner)
  close: protectedProcedure
    .input(z.object({ ticketId: z.string() }))
    .mutation(async ({ input, ctx }) => {
      const [ticket] = await db
        .select()
        .from(schema.supportTickets)
        .where(
          and(
            eq(schema.supportTickets.id, input.ticketId),
            eq(schema.supportTickets.storeId, ctx.user.storeId)
          )
        );

      if (!ticket) {
        throw new TRPCError({ code: "NOT_FOUND", message: "التذكرة غير موجودة" });
      }
      assertStoreTicketAccess(ctx.user, ticket);

      await db.update(schema.supportTickets)
        .set({
          status: "closed",
          closedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(schema.supportTickets.id, input.ticketId));

      return { success: true };
    }),

  // Reopen a closed ticket
  reopen: protectedProcedure
    .input(z.object({ ticketId: z.string() }))
    .mutation(async ({ input, ctx }) => {
      const [ticket] = await db
        .select()
        .from(schema.supportTickets)
        .where(
          and(
            eq(schema.supportTickets.id, input.ticketId),
            eq(schema.supportTickets.storeId, ctx.user.storeId)
          )
        );

      if (!ticket) {
        throw new TRPCError({ code: "NOT_FOUND", message: "التذكرة غير موجودة" });
      }
      assertStoreTicketAccess(ctx.user, ticket);

      await db.update(schema.supportTickets)
        .set({
          status: "open",
          closedAt: null,
          updatedAt: new Date(),
        })
        .where(eq(schema.supportTickets.id, input.ticketId));

      return { success: true };
    }),

  // Get unread count (tickets with admin replies not yet read by store owner)
  unreadCount: protectedProcedure.query(async ({ ctx }) => {
    const storeId = ctx.user.storeId;
    if (!storeId) return { count: 0 };
    const ticketAccessConditions = [eq(schema.supportTickets.storeId, storeId)];
    if (!canManageStoreSupportTickets(ctx.user.role)) {
      ticketAccessConditions.push(eq(schema.supportTickets.openedBy, ctx.user.userId));
    }
    const [result] = await db
      .select({ count: count() })
      .from(schema.supportTickets)
      .where(
        and(
          ...ticketAccessConditions,
          eq(schema.supportTickets.lastReplyBy, "admin"),
          or(
            eq(schema.supportTickets.status, "open"),
            eq(schema.supportTickets.status, "in_progress")
          ),
          or(
            sql`${schema.supportTickets.storeLastReadAt} IS NULL`,
            sql`${schema.supportTickets.lastReplyAt} > ${schema.supportTickets.storeLastReadAt}`
          )
        )
      );
    return { count: result?.count || 0 };
  }),

  // Mark ticket as read by store owner
  markRead: protectedProcedure
    .input(z.object({ ticketId: z.string() }))
    .mutation(async ({ ctx, input }) => {
      const storeId = ctx.user.storeId;
      if (!storeId) return { success: false };
      const ticketAccessConditions = [
        eq(schema.supportTickets.id, input.ticketId),
        eq(schema.supportTickets.storeId, storeId),
      ];
      if (!canManageStoreSupportTickets(ctx.user.role)) {
        ticketAccessConditions.push(eq(schema.supportTickets.openedBy, ctx.user.userId));
      }
      await db
        .update(schema.supportTickets)
        .set({ storeLastReadAt: new Date() })
        .where(and(...ticketAccessConditions));
      return { success: true };
    }),

    // ==================== SUPER ADMIN PROCEDURES ====================

  // Get unread count for Super Admin (tickets with store replies not yet read by admin)
  adminUnreadCount: superAdminProcedure.query(async () => {
    const [result] = await db
      .select({ count: count() })
      .from(schema.supportTickets)
      .where(
        and(
          or(
            eq(schema.supportTickets.lastReplyBy, "store"),
            sql`${schema.supportTickets.lastReplyBy} IS NULL`
          ),
          or(
            eq(schema.supportTickets.status, "open"),
            eq(schema.supportTickets.status, "in_progress")
          ),
          or(
            sql`${schema.supportTickets.adminLastReadAt} IS NULL`,
            sql`${schema.supportTickets.lastReplyAt} > ${schema.supportTickets.adminLastReadAt}`
          )
        )
      );
    return { count: result?.count || 0 };
  }),

  // Mark ticket as read by admin
  adminMarkRead: superAdminProcedure
    .input(z.object({ ticketId: z.string() }))
    .mutation(async ({ input }) => {
      await db
        .update(schema.supportTickets)
        .set({ adminLastReadAt: new Date() })
        .where(eq(schema.supportTickets.id, input.ticketId));
      return { success: true };
    }),

  // List all tickets (Super Admin)
  adminList: superAdminProcedure
    .input(z.object({
      status: z.enum(["all", "open", "in_progress", "resolved", "closed"]).default("all"),
      storeId: z.string().optional(),
      search: z.string().optional(),
      limit: z.number().int().min(1).max(100).default(50),
      offset: z.number().int().min(0).default(0),
    }).optional())
    .query(async ({ input }) => {
      const status = input?.status || "all";
      const storeId = input?.storeId;
      const search = input?.search;
      const limit = input?.limit || 50;
      const offset = input?.offset || 0;

      const conditions: any[] = [];
      if (status !== "all") {
        conditions.push(eq(schema.supportTickets.status, status));
      }
      if (storeId) {
        conditions.push(eq(schema.supportTickets.storeId, storeId));
      }
      if (search) {
        conditions.push(
          or(
            like(schema.supportTickets.subject, `%${search}%`),
            like(schema.supportTickets.storeName, `%${search}%`)
          )
        );
      }

      const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

      const [tickets, [totalResult]] = await Promise.all([
        db
          .select()
          .from(schema.supportTickets)
          .where(whereClause)
          .orderBy(desc(schema.supportTickets.updatedAt), desc(schema.supportTickets.id))
          .limit(limit)
          .offset(offset),
        db
          .select({ count: count() })
          .from(schema.supportTickets)
          .where(whereClause),
      ]);

      return {
        tickets,
        total: totalResult?.count || 0,
      };
    }),

  // Get ticket details (Super Admin - no store restriction)
  adminGetById: superAdminProcedure
    .input(z.object({ id: z.string() }))
    .query(async ({ input }) => {
      const [ticket] = await db
        .select()
        .from(schema.supportTickets)
        .where(eq(schema.supportTickets.id, input.id));

      if (!ticket) {
        throw new TRPCError({ code: "NOT_FOUND", message: "التذكرة غير موجودة" });
      }

      const replies = await db
        .select()
        .from(schema.supportReplies)
        .where(eq(schema.supportReplies.ticketId, input.id))
        .orderBy(schema.supportReplies.createdAt);

      return {
        ...ticket,
        replies: replies.map(r => ({
          ...r,
          attachments: r.attachments ? JSON.parse(r.attachments) : [],
        })),
      };
    }),

  // Reply to a ticket (Super Admin)
  adminReply: superAdminProcedure
    .input(z.object({
      ticketId: z.string(),
      message: z.string().min(1).max(5000),
      attachments: z.array(z.string()).optional(),
      requestId: z.string().uuid().optional(),
    }))
    .mutation(async ({ input, ctx }) => {
      const { ticket, replyId, replayed } = await writeAdminSupportReply(db, ctx.user.userId, input);
      if (replayed) return { success: true, replyId, replayed };

      // Notify owner about the reply
      try {
        await notifyOwner({
          title: `رد جديد على تذكرة: ${ticket.subject}`,
          content: input.message.substring(0, 200),
        });
      } catch (e) {
        console.error("[Support] Failed to send notification:", e);
      }

      // Also add to unified store notifications
      try {
        const { createStoreNotification } = await import("./notificationRouter");
        await createStoreNotification({
          storeId: ticket.storeId,
          type: "support_reply",
          category: "support",
          title: `رد جديد على تذكرتك: ${ticket.subject}`,
          message: input.message.substring(0, 200),
          relatedEntityId: input.ticketId,
          relatedEntityType: "support_ticket",
          actionUrl: `/support?ticket=${encodeURIComponent(input.ticketId)}`,
          priority: "normal",
        });
      } catch (e) {
        console.error("[Support] Failed to create store notification:", e);
      }

      return { success: true, replyId, replayed };
    }),

  // Update ticket status (Super Admin)
  adminUpdateStatus: superAdminProcedure
    .input(z.object({
      ticketId: z.string(),
      status: z.enum(["open", "in_progress", "resolved", "closed"]),
    }))
    .mutation(async ({ input }) => {
      const [ticket] = await db.select().from(schema.supportTickets)
        .where(eq(schema.supportTickets.id, input.ticketId));
      if (!ticket) {
        throw new TRPCError({ code: "NOT_FOUND", message: "التذكرة غير موجودة" });
      }

      const now = new Date();
      const updates: any = {
        status: input.status,
        updatedAt: now,
      };
      if (input.status === "closed") {
        updates.closedAt = now;
      }
      if (input.status === "open" || input.status === "in_progress") {
        updates.closedAt = null;
      }

      await db.update(schema.supportTickets)
        .set(updates)
        .where(eq(schema.supportTickets.id, input.ticketId));

      return { success: true };
    }),

  // Update ticket priority (Super Admin)
  adminUpdatePriority: superAdminProcedure
    .input(z.object({
      ticketId: z.string(),
      priority: z.enum(["low", "normal", "high", "urgent"]),
    }))
    .mutation(async ({ input }) => {
      const [ticket] = await db.select().from(schema.supportTickets)
        .where(eq(schema.supportTickets.id, input.ticketId));
      if (!ticket) {
        throw new TRPCError({ code: "NOT_FOUND", message: "التذكرة غير موجودة" });
      }

      await db.update(schema.supportTickets)
        .set({ priority: input.priority, updatedAt: new Date() })
        .where(eq(schema.supportTickets.id, input.ticketId));

      return { success: true };
    }),

  // Get stats for Super Admin dashboard
  adminStats: superAdminProcedure.query(async () => {
    const [openCount] = await db
      .select({ count: count() })
      .from(schema.supportTickets)
      .where(eq(schema.supportTickets.status, "open"));

    const [inProgressCount] = await db
      .select({ count: count() })
      .from(schema.supportTickets)
      .where(eq(schema.supportTickets.status, "in_progress"));

    const [resolvedCount] = await db
      .select({ count: count() })
      .from(schema.supportTickets)
      .where(eq(schema.supportTickets.status, "resolved"));

    const [totalCount] = await db
      .select({ count: count() })
      .from(schema.supportTickets);

    return {
      open: openCount?.count || 0,
      inProgress: inProgressCount?.count || 0,
      resolved: resolvedCount?.count || 0,
      total: totalCount?.count || 0,
    };
  }),
});
