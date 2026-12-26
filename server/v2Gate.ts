import { TRPCError } from '@trpc/server';

export const v2Features = ['ledger','bank','preturn','freight','advances','party','stock'] as const;
export type V2Feature = typeof v2Features[number];
/** Positive allowlist, never a wildcard. A client cannot choose its store here. */
export function v2Enabled(storeId:string, capability:string):boolean {
  if (!['development','test'].includes(process.env.NODE_ENV ?? '') || !storeId || !/^[a-zA-Z0-9_-]{1,128}$/.test(storeId)) return false;
  if (!v2Features.some(item=>item===capability)) return false;
  try {
    const grants:unknown=JSON.parse(process.env.XM_V2_DEVELOPMENT_GRANTS ?? '{}');
    if (!grants || typeof grants!=='object' || Array.isArray(grants) || !Object.hasOwn(grants,storeId)) return false;
    const allowed=(grants as Record<string,unknown>)[storeId];
    return Array.isArray(allowed) && allowed.every(item=>v2Features.includes(item)) && allowed.includes(capability);
  } catch { return false; }
}
export function requireV2(storeId:string,capability:string):void {
  if (!v2Enabled(storeId,capability)) throw new TRPCError({code:'FORBIDDEN',message:'هذه العملية غير مفعلة لهذا المتجر.'});
}
