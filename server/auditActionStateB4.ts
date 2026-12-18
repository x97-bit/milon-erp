import net from "node:net";
import { z } from "zod";
import { eq } from "drizzle-orm";
import { superAdminProcedure } from "./trpc";
import { db } from "./db";
import { users } from "../drizzle/schema";
import { getBlockedIPs } from "./middleware/security";
import { getTrustedClientIp } from "./clientAddress";

export function auditIp(value: string | undefined | null): string {
  let ip = String(value ?? "").trim();
  if (ip.toLowerCase().startsWith("::ffff:") && net.isIPv4(ip.slice(7))) ip = ip.slice(7);
  return net.isIP(ip) ? ip.toLowerCase() : "";
}
function internalIp(ip: string) {
  const list = new net.BlockList();
  for (const [address, prefix] of [["0.0.0.0",8],["10.0.0.0",8],["100.64.0.0",10],["127.0.0.0",8],["169.254.0.0",16],["172.16.0.0",12],["192.168.0.0",16]] as const) list.addSubnet(address,prefix,"ipv4");
  list.addAddress("::","ipv6"); list.addAddress("::1","ipv6"); list.addSubnet("fc00::",7,"ipv6"); list.addSubnet("fe80::",10,"ipv6");
  return list.check(ip,net.isIPv6(ip)?"ipv6":"ipv4");
}
export function auditIpEligibility(ip: string, callerIp: string, state: "blocked" | "unblocked" | "unknown") {
  // Unknown identity/address/state is never an instruction to act. Existing self/private rules retained.
  const known = Boolean(auditIp(ip) && auditIp(callerIp)) && state !== "unknown";
  return { canBlock: known && ip !== callerIp && !internalIp(ip) && state === "unblocked",
    canUnblock: known && state === "blocked" };
}
export function auditSessionEligibility(target: { openId: string; username: string | null } | undefined, actorId: string) {
  return Boolean(target && target.openId !== actorId && target.username !== "root");
}
export const auditActionB4Procedures = {
  auditActionState: superAdminProcedure.input(z.object({ ip: z.string().max(45).optional(), userId: z.string().min(1).max(64).optional() }))
    .query(async ({ ctx, input }) => {
      const ip = auditIp(input.ip), callerIp = auditIp(getTrustedClientIp(ctx.req));
      let blockState: "blocked" | "unblocked" | "unknown" = "unknown";
      if (ip) { const entries = getBlockedIPs(); blockState = entries.some(entry => auditIp(entry.ip) === ip) ? "blocked" : "unblocked"; }
      const [target] = input.userId ? await db.select({ openId: users.openId, username: users.username }).from(users).where(eq(users.openId,input.userId)).limit(1) : [];
      return { ip, blockState, ...auditIpEligibility(ip,callerIp,blockState), canRevoke: auditSessionEligibility(target,ctx.user.userId),
        targetState: target ? "known" as const : "unknown" as const, checkedAt: Date.now(),
        scope: "current server process only; in-memory block registry resets on restart" };
    }),
};
