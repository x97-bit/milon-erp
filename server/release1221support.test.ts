import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { initTRPC, TRPCError } from "@trpc/server";

type Ticket = { id: string; storeId: string; openedBy: string; subject: string; status: string };
type Condition = { kind: "eq" | "and"; args: any[] };
const fixture = vi.hoisted(() => ({
  tickets: [] as Ticket[],
  reads: [] as { table: any; condition?: Condition }[],
  writes: [] as { table: any; condition: Condition; data: any }[],
  createNotification: vi.fn(),
  writeReply: vi.fn(),
  fetch: vi.fn(() => { throw new Error("Network forbidden in support release test"); }),
}));
const tables = vi.hoisted(() => ({
  supportTickets: { id: "ticket.id", storeId: "ticket.storeId", openedBy: "ticket.openedBy", updatedAt: "ticket.updatedAt", status: "ticket.status" },
  supportReplies: { ticketId: "reply.ticketId", createdAt: "reply.createdAt" },
  stores: { id: "store.id", name: "store.name" },
}));
function matches(row: Record<string, any>, condition?: Condition): boolean {
  if (!condition) return true;
  if (condition.kind === "and") return condition.args.every(child => matches(row, child));
  return row[condition.args[0].split(".")[1]] === condition.args[1];
}
vi.mock("drizzle-orm", () => ({
  eq: (...args: any[]) => ({ kind: "eq", args }),
  and: (...args: any[]) => ({ kind: "and", args }),
  or: (...args: any[]) => ({ kind: "or", args }),
  desc: (field: string) => field,
  count: vi.fn(), sql: vi.fn(), like: vi.fn(),
}));
vi.mock("./db", () => ({ schema: tables, db: {
  select: () => {
    const read = { table: undefined as any, condition: undefined as Condition | undefined };
    fixture.reads.push(read);
    const chain: any = {
      from: (table: any) => { read.table = table; return chain; },
      where: (condition: Condition) => { read.condition = condition; return chain; },
      orderBy: () => chain, limit: () => chain,
      then: (resolve: any, reject: any) => Promise.resolve(read.table === tables.supportTickets
        ? fixture.tickets.filter(ticket => matches(ticket, read.condition))
        : read.table === tables.supportReplies ? [{ id: "synthetic-reply", ticketId: "ticket-a", message: "Private synthetic reply", attachments: null }] : []).then(resolve, reject),
    };
    return chain;
  },
  update: (table: any) => ({ set: (data: any) => ({ where: async (condition: Condition) => {
    fixture.writes.push({ table, condition, data });
    if (table === tables.supportTickets) fixture.tickets.filter(ticket => matches(ticket, condition)).forEach(ticket => Object.assign(ticket, data));
  } }) }),
} }));
vi.mock("./trpc", () => {
  const t = initTRPC.context<any>().create();
  const protectedProcedure = t.procedure.use(t.middleware(({ ctx, next }) => {
    if (!ctx.user) throw new TRPCError({ code: "UNAUTHORIZED" });
    return next({ ctx });
  }));
  return { router: t.router, protectedProcedure, superAdminProcedure: protectedProcedure.use(t.middleware(({ ctx, next }) => {
    if (ctx.user.role !== "admin") throw new TRPCError({ code: "FORBIDDEN" });
    return next({ ctx });
  })) };
});
vi.mock("./notificationRouter", () => ({ createStoreNotification: fixture.createNotification }));
vi.mock("./supportReplyWrite", () => ({ writeAdminSupportReply: fixture.writeReply }));
const { supportRouter } = await import("./supportRouter");
const caller = (userId: string, storeId = "store-a", role = "user") => supportRouter.createCaller({ user: { userId, storeId, role }, req: {}, res: {} } as any);

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("fetch", fixture.fetch);
  fixture.reads = []; fixture.writes = [];
  fixture.tickets = [
    { id: "ticket-a", storeId: "store-a", openedBy: "employee-a", subject: "Synthetic ticket A", status: "open" },
    { id: "ticket-peer", storeId: "store-a", openedBy: "employee-peer", subject: "Private peer ticket", status: "open" },
    { id: "ticket-b", storeId: "store-b", openedBy: "employee-a", subject: "Private other store ticket", status: "open" },
  ];
  fixture.writeReply.mockImplementation(async (_db, _actor, input) => ({
    ticket: fixture.tickets.find(ticket => ticket.id === input.ticketId), replyId: "synthetic-admin-reply", replayed: false,
  }));
});
afterEach(() => { expect(fixture.fetch).not.toHaveBeenCalled(); vi.unstubAllGlobals(); });

describe("release1221 support notification deep links and unchanged ticket authority", () => {
  it("creates the exact store ticket URL from the authorized reply, not the admin's current store", async () => {
    await caller("platform-admin", "platform", "admin").adminReply({ ticketId: "ticket-b", message: "Synthetic response" });
    expect(fixture.createNotification).toHaveBeenCalledWith(expect.objectContaining({
      storeId: "store-b", type: "support_reply", category: "support", relatedEntityId: "ticket-b",
      relatedEntityType: "support_ticket", actionUrl: "/support?ticket=ticket-b",
    }));
  });
  it("URI-encodes the ticket parameter and does not generate another notice for a replay", async () => {
    fixture.writeReply.mockResolvedValue({ ticket: fixture.tickets[0], replyId: "r", replayed: false });
    await caller("platform-admin", "platform", "admin").adminReply({ ticketId: "ticket/with?reserved&characters", message: "Synthetic response" });
    const notice = fixture.createNotification.mock.calls[0][0];
    expect(new URL(notice.actionUrl, "https://example.invalid").searchParams.get("ticket")).toBe("ticket/with?reserved&characters");
    fixture.writeReply.mockResolvedValue({ ticket: fixture.tickets[0], replyId: "r", replayed: true });
    await caller("platform-admin", "platform", "admin").adminReply({ ticketId: "ticket-a", message: "Synthetic response" });
    expect(fixture.createNotification).toHaveBeenCalledTimes(1);
  });
  it("loads the exact authorized ticket independently of the list, but does not read peer replies", async () => {
    expect(await caller("employee-a").getById({ id: "ticket-a" })).toMatchObject({ id: "ticket-a", replies: [{ message: "Private synthetic reply", attachments: [] }] });
    fixture.reads = [];
    await expect(caller("employee-a").getById({ id: "ticket-peer" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(fixture.reads.map(read => read.table)).toEqual([tables.supportTickets]);
  });
  it.each(["user", "store_admin"])("rejects another store's ticket before replies, even for %s or matching opener ID", async role => {
    await expect(caller("employee-a", "store-a", role).getById({ id: "ticket-b" })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(fixture.reads.map(read => read.table)).toEqual([tables.supportTickets]);
    await expect(caller("employee-a", "store-a", role).getById({ id: "does-not-exist" })).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
  it("keeps store-manager access within its own store and read markers cannot affect another store or peer", async () => {
    expect(await caller("owner-a", "store-a", "store_admin").getById({ id: "ticket-peer" })).toMatchObject({ id: "ticket-peer" });
    await caller("employee-a").markRead({ ticketId: "ticket-peer" });
    await caller("employee-a").markRead({ ticketId: "ticket-b" });
    expect(fixture.tickets.every(ticket => !("storeLastReadAt" in ticket))).toBe(true);
    await caller("employee-a").markRead({ ticketId: "ticket-a" });
    expect(fixture.tickets[0]).toHaveProperty("storeLastReadAt", expect.any(Date));
    expect(fixture.tickets[1]).not.toHaveProperty("storeLastReadAt");
    expect(fixture.tickets[2]).not.toHaveProperty("storeLastReadAt");
  });
  it("rejects unprivileged admin reply before generating any notification", async () => {
    await expect(caller("employee-a").adminReply({ ticketId: "ticket-a", message: "Synthetic response" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(fixture.createNotification).not.toHaveBeenCalled();
    expect(fixture.writeReply).not.toHaveBeenCalled();
  });
});
