import * as React from "react";
import { useEffect, useRef, useState } from "react";
import { GlobalPartySelector } from "@/components/statements/GlobalPartySelector";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
import { trpc } from "@/lib/trpc";
import type { UnifiedHit } from "@shared/unified";
import type { PosCustomerProfile } from "./customerDirectoryContract";

type Props = {
  disabled: boolean;
  onSelect: (profile: PosCustomerProfile) => void;
  onPendingChange: (pending: boolean) => void;
};

/** Remount when the invoice/customer draft changes; the old picker stays available. */
export function PosUnifiedCustomerSelector({ disabled, onSelect, onPendingChange }: Props) {
  const { text } = useWorkspaceLanguage();
  const utils = trpc.useUtils();
  const mounted = useRef(false);
  const generation = useRef(0);
  const latest = useRef({ disabled, onSelect, onPendingChange });
  if (latest.current.disabled !== disabled) generation.current++;
  latest.current = { disabled, onSelect, onPendingChange };
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(false);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      generation.current++;
      latest.current.onPendingChange(false);
    };
  }, []);
  useEffect(() => {
    if (!disabled) return;
    setPending(false);
    latest.current.onPendingChange(false);
  }, [disabled]);

  const select = async (profileId: string, _party: UnifiedHit) => {
    if (latest.current.disabled || !mounted.current) return;
    const request = ++generation.current;
    const current = () => mounted.current && request === generation.current && !latest.current.disabled;
    setPending(true);
    setError(false);
    latest.current.onPendingChange(true);
    try {
      // The callback ID is the operational customer ID, never UnifiedHit.id.
      // Read contact fields from the scoped authoritative API, not the party hit.
      const profile = await utils.customerDirectory.detail.fetch({ id: profileId }, { staleTime: 0, gcTime: 0, retry: false });
      if (!current()) return;
      if (profile.id !== profileId) throw new Error("Customer profile mismatch");
      latest.current.onSelect(profile);
    } catch {
      if (current()) setError(true);
    } finally {
      if (mounted.current && request === generation.current) {
        setPending(false);
        latest.current.onPendingChange(false);
      }
    }
  };

  return <>
    <GlobalPartySelector role="customer" disabled={disabled} onSelect={(profileId, party) => void select(profileId, party)} />
    {pending && <p role="status" className="hint">{text("جارٍ التحقق من ملف الزبون…", "Verifying the customer profile…")}</p>}
    {error && <p role="alert" className="hint">{text("تعذر تأكيد ملف الزبون. لم يتغير الاختيار؛ أعد المحاولة أو استخدم بحث الزبائن الحالي.", "Could not verify the customer profile. The selection is unchanged; retry or use the existing customer search.")}</p>}
  </>;
}
