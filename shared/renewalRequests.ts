export const renewalStates = ["received", "review", "needs_owner", "activated", "closed"] as const;
export type RenewalState = typeof renewalStates[number];
export type RenewalKind = "activation" | "renewal" | "access";
export type OwnerRequest = {
  id: string;
  reference: string;
  kind: RenewalKind;
  status: RenewalState;
  version: number;
  createdAt: string;
  updatedAt: string;
  publicReason: string | null;
  endDate: string | null;
};
export type OperatorRole = "admin" | "agent";
export type RenewalActor = {role: OperatorRole; id: string};
export const decisionActions = ["review", "need_info", "close", "execute", "assign"] as const;
export type DecisionAction = typeof decisionActions[number];
export type OperatorRequest = OwnerRequest & {
  storeName: string;
  assigneeAgentId: string | null;
  assigneeName: string | null;
  lastAction: string;
  ownerMessage: string | null;
  allowedActions: DecisionAction[];
};
export type QueueFilter = {from: string; to: string; status: RenewalState | "actionable" | "all"; cursor?: string; limit?: number};
export type QueueResult = {items: OperatorRequest[]; total: number; nextCursor: string | null};
export type Decision = {id: string; version: number; key: string; action: DecisionAction; reason?: string; months?: number; agentId?: string | null};
