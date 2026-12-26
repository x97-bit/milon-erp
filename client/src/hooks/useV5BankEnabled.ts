import { trpc } from '@/lib/trpc';
/** Only a server-authorized capability mounts account controls. Missing/failed capability reads stay legacy. */
export function useV5BankEnabled(allowed = true): boolean {
  const capability = trpc.v2Capabilities?.useQuery?.(undefined,{enabled:allowed,retry:false});
  return allowed && !capability?.error && Boolean(capability?.data?.includes('bank'));
}
