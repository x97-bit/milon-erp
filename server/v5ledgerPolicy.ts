import { TRPCError } from '@trpc/server';
export function ledgerPolicyHold(policy:string,reason:string):never {
 throw new TRPCError({code:'PRECONDITION_FAILED',message:'POLICY_HOLD:'+policy+': '+reason});
}
export function isLedgerPolicyHold(error:any){return error?.code==='PRECONDITION_FAILED'&&String(error?.message).startsWith('POLICY_HOLD:');}
