import { ADMIN_SESSION_FAILURE_EVENT, subscribeToSessionChanges } from "./sessionEvents";

export type SupportIdentity = { openId: string; storeId: string; role: string };
export type SupportDraft = { message: string; requestId: string };
const TTL = 20 * 60_000;
const MAX_DRAFTS = 20;
let memory: { account: string; ticketId: string | null; drafts: Record<string, SupportDraft>; touched: number } | null = null;
let subscribed = false;
export function clearSupportDraftMemory() { memory = null; }
export function supportAccountKey(identity: SupportIdentity) {
  return JSON.stringify([identity.openId, identity.storeId, identity.role]);
}
export function verifySupportDraftAccount(identity: SupportIdentity, now = Date.now()) {
  if (!subscribed && typeof window !== "undefined") {
    subscribeToSessionChanges(clearSupportDraftMemory);
    window.addEventListener(ADMIN_SESSION_FAILURE_EVENT, event => {
      const failure = (event as CustomEvent<string>).detail;
      if (failure === "unauthenticated" || failure === "restricted") clearSupportDraftMemory();
    });
    subscribed = true;
  }
  const account = supportAccountKey(identity);
  if (!memory || memory.account !== account || now - memory.touched > TTL) {
    memory = { account, ticketId: null, drafts: {}, touched: now };
  }
  memory.touched = now;
  return { ...memory, drafts: { ...memory.drafts } };
}
export function selectSupportDraftTicket(account: string, ticketId: string | null) {
  if (memory?.account === account) { memory.ticketId = ticketId; memory.touched = Date.now(); }
}
export function writeSupportDraft(account: string, ticketId: string, message: string) {
  if (memory?.account !== account) return;
  const old = memory.drafts[ticketId];
  const draft = { message, requestId: old?.message === message ? old.requestId : crypto.randomUUID() };
  delete memory.drafts[ticketId];
  memory.drafts[ticketId] = draft;
  while (Object.keys(memory.drafts).length > MAX_DRAFTS) delete memory.drafts[Object.keys(memory.drafts)[0]];
  memory.touched = Date.now();
  return draft;
}
export function clearSentSupportDraft(account: string, ticketId: string, requestId: string) {
  if (memory?.account === account && memory.drafts[ticketId]?.requestId === requestId) delete memory.drafts[ticketId];
}
