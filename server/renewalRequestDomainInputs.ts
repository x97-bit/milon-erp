import { z } from "zod";
import { decisionActions, renewalStates } from "../shared/renewalRequests";

export const requestIdInput = z.string().min(1).max(64).regex(/^[A-Za-z0-9_-]+$/);
export const commandKeyInput = z.string().min(16).max(128).regex(/^[A-Za-z0-9_-]+$/);
export const submitInput = z.object({ key: commandKeyInput }).strict();
export const detailInput = z.object({ id: requestIdInput }).strict();
export const replyInput = z.object({ id: requestIdInput, version: z.number().int().positive(), key: commandKeyInput,
  message: z.string().trim().min(1).max(2000), }).strict();
export const queueFilterInput = z.object({
  from: z.iso.datetime(), to: z.iso.datetime(), status: z.enum([...renewalStates, "actionable", "all"]),
  cursor: z.string().min(1).max(2048).optional(), limit: z.number().int().min(1).max(100).optional(),
}).strict().refine(v => Date.parse(v.from) <= Date.parse(v.to), { message: "Invalid period" });
export const decisionInput = z.object({
  id: requestIdInput, version: z.number().int().positive(), key: commandKeyInput, action: z.enum(decisionActions),
  reason: z.string().trim().min(1).max(1000).optional(), months: z.number().int().min(1).max(12).optional(),
  agentId: requestIdInput.nullable().optional(),
}).strict().superRefine((v, ctx) => {
  if (["need_info", "close", "assign"].includes(v.action) && !v.reason) ctx.addIssue({ code: "custom", message: "A reason is required" });
  if ((v.action === "execute") !== (v.months !== undefined)) ctx.addIssue({ code: "custom", message: "Months are required only for execution" });
  if ((v.action === "assign") !== (v.agentId !== undefined)) ctx.addIssue({ code: "custom", message: "Assignment is required only for reassignment" });
});
