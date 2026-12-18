import { createHash } from "node:crypto";
import { TRPCError } from "@trpc/server";
import { eq } from "drizzle-orm";
import { nanoid } from "nanoid";
import type { db as database } from "./db";
import { supportTickets, supportReplies } from "../drizzle/schema";

export function supportReplyId(actorId: string, ticketId: string, requestId: string) {
  return createHash("sha256").update(JSON.stringify(["support-admin-reply", actorId, ticketId, requestId])).digest("hex");
}
/** Lock the ticket so same-ticket concurrent retries serialize. No schema changes. */
export async function writeAdminSupportReply(db: typeof database, actorId: string, input: {
  ticketId: string; message: string; attachments?: string[]; requestId?: string;
}) {
  const replyId = input.requestId ? supportReplyId(actorId, input.ticketId, input.requestId) : nanoid();
  const attachments = input.attachments ? JSON.stringify(input.attachments) : null;
  return db.transaction(async tx => {
    const [ticket] = await tx.select().from(supportTickets).where(eq(supportTickets.id, input.ticketId)).for("update");
    if (!ticket) throw new TRPCError({ code: "NOT_FOUND", message: "التذكرة غير موجودة" });
    if (input.requestId) {
      const [existing] = await tx.select().from(supportReplies).where(eq(supportReplies.id, replyId));
      if (existing) {
        if (existing.ticketId !== input.ticketId || existing.senderId !== actorId || existing.message !== input.message || existing.attachments !== attachments) {
          throw new TRPCError({ code: "CONFLICT", message: "طلب الرد تغير؛ راجع المحادثة قبل الإرسال" });
        }
        return { ticket, replyId, replayed: true };
      }
    }
    const now = new Date();
    await tx.insert(supportReplies).values({
      id: replyId, ticketId: input.ticketId, senderId: actorId, senderName: "فريق الدعم", senderRole: "admin",
      message: input.message, attachments, createdAt: now,
    });
    await tx.update(supportTickets).set({
      lastReplyAt: now, lastReplyBy: "admin", updatedAt: now,
      status: ticket.status === "open" ? "in_progress" : ticket.status,
    }).where(eq(supportTickets.id, input.ticketId));
    return { ticket, replyId, replayed: false };
  });
}
