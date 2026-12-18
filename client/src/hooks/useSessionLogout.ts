import { useCallback } from "react";
import { useLocation } from "wouter";
import { useQueryClient } from "@tanstack/react-query";
import { trpc } from "@/lib/trpc";
import { toast } from "sonner";
import { publishSessionChange, sessionChangeStamp } from "@/lib/sessionEvents";
import {
  cancelAndClearSessionQueryCache,
  clearClientSession,
} from "@/lib/sessionQueryCache";

export { clearClientSession } from "@/lib/sessionQueryCache";

export function useSessionLogout() {
  const [, setLocation] = useLocation();
  const queryClient = useQueryClient();
  const logoutMutation = trpc.users.logout.useMutation();

  const logout = useCallback(async () => {
    const stamp = sessionChangeStamp();
    try {
      await logoutMutation.mutateAsync();
    } catch {
      // A failed request has not proved that the HttpOnly cookie or a copied
      // bearer token was revoked. Keep the session visible so it can be retried.
      toast.error("تعذر تسجيل الخروج بأمان. تحقق من الاتصال وحاول مرة أخرى.");
      return;
    }
    // A late completion must not erase a newer login's UI/remembered hints.
    if (stamp !== sessionChangeStamp()) return;
    await cancelAndClearSessionQueryCache(queryClient);
    if (stamp !== sessionChangeStamp()) return;
    clearClientSession();
    publishSessionChange();
    setLocation("/login");
  }, [logoutMutation, queryClient, setLocation]);

  return { logout, isPending: logoutMutation.isPending };
}
