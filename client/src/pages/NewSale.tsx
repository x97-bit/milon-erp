import { useDisplayCopy } from "@/lib/displayCopy";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
/**
 * New Sale Page — the full-screen cashier counter (Milon Counter).
 * Accessible from the launcher as an independent navigation item.
 *
 * After a sale is recorded the screen stays open with a fresh invoice, so the
 * seller can serve the next customer; the success dialog offers printing.
 */
import { SalesForm, type SaleSubmitResult } from "@/components/SalesForm";
import { useSalesStore } from "@/hooks/useSalesStore";
import { useBusinessSettings } from "@/hooks/useBusinessSettings";
import type { SalesFormData } from "@/types/sales";
import { toast } from "sonner";
import { useWorkspaceBack } from "@/contexts/WorkspaceBackMotion";
import { useLocation } from "wouter";
import { useEffect, useState, useSyncExternalStore } from "react";
import { trpc } from "@/lib/trpc";
import { sessionChangeStamp, subscribeToSessionChanges } from "@/lib/sessionEvents";
import { storeAccessTicket } from "@/lib/storeAccessGate";

export default function NewSale() {
  const uiCopy = useDisplayCopy();
  const { text } = useWorkspaceLanguage();
  const { addEntryAsync } = useSalesStore();
  const { settings: businessSettings } = useBusinessSettings();
  const { leave } = useWorkspaceBack();
  const [, setLocation] = useLocation();
  const { client } = trpc.useUtils();
  const stamp = useSyncExternalStore(subscribeToSessionChanges, sessionChangeStamp, sessionChangeStamp);
  const [principal, setPrincipal] = useState<{ stamp: string; scope: string } | null>(null);
  const [identityError, setIdentityError] = useState(false);
  const [verification, setVerification] = useState(0);
  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    setIdentityError(false);
    void client.users.me.query(undefined, { signal: controller.signal }).then(identity => {
      if (!active || stamp !== sessionChangeStamp()) return;
      if (!identity?.openId || !identity.storeId) throw new Error("Unverified POS principal");
      setPrincipal({ stamp, scope: JSON.stringify([identity.storeId, identity.openId]) });
    }).catch(() => { if (active) setIdentityError(true); });
    return () => { active = false; controller.abort(); };
  }, [client, stamp, verification]);

  const handleAddEntry = async (data: SalesFormData, _inventoryIds: string[]): Promise<SaleSubmitResult> => {
    if (navigator.onLine === false || !principal || principal.stamp !== sessionChangeStamp()) throw new Error("POS session or connection is not verified");
    const assertAccess = storeAccessTicket("sales.create");
    // A restored tab's cookie may have changed without a storage event. Verify
    // the live principal before writing; never move the old draft to that user
    // or replace its saved operation identity when verification fails.
    const identity = await client.users.me.query();
    assertAccess();
    if (!Reflect.get(navigator, "onLine") || principal.stamp !== sessionChangeStamp() || !identity?.openId || !identity.storeId || JSON.stringify([identity.storeId, identity.openId]) !== principal.scope) {
      throw new Error("POS principal changed; the original draft and attempt are retained");
    }
    const newEntry = await addEntryAsync(data, { throwOnError: true });
    assertAccess();
    // false keeps the cart: the error toast already explains why it failed.
    if (!newEntry) return false;
    const unitCount = (data.items || []).reduce((sum, item) => sum + (item.quantity || 1), 0);
    toast.success(newEntry.invoiceNumber ? text(uiCopy`تم تسجيل الفاتورة ${newEntry.invoiceNumber} (${unitCount} وحدة)`, `Invoice ${newEntry.invoiceNumber} recorded (${unitCount} units)`) : text(uiCopy`تم تسجيل بيع ${unitCount} وحدة بنجاح`, `Sale of ${unitCount} units recorded successfully`));
    const created = newEntry as typeof newEntry & { totalPriceDinar?: number | null; paidNowDinar?: number | null; remainingDinar?: number | null; linkedDebtId?: string | null };
    return {
      id: newEntry.id,
      invoiceNumber: newEntry.invoiceNumber,
      loyaltyPointsEarned: newEntry.loyaltyPointsEarned,
      totalPriceDinar: typeof created.totalPriceDinar === "number" ? created.totalPriceDinar : null,
      paidNowDinar: typeof created.paidNowDinar === "number" ? created.paidNowDinar : null,
      remainingDinar: typeof created.remainingDinar === "number" ? created.remainingDinar : null,
      linkedDebtId: created.linkedDebtId ?? null,
    };
  };

  if (!principal || principal.stamp !== stamp || identityError) return <section role={identityError ? "alert" : "status"}>
    <p>{identityError ? text("تعذر التحقق من جلسة البيع. تحقق من الاتصال وتسجيل الدخول؛ المسودة المحلية لا تُرسل تلقائياً.", "Could not verify the POS session. Check connection and sign-in; the local draft is never sent automatically.") : text("جارٍ التحقق من جلسة البيع…", "Verifying POS session…")}</p>
    {identityError ? <button type="button" onClick={() => setVerification(value => value + 1)}>{text("إعادة التحقق من الجلسة", "Retry session verification")}</button> : null}
  </section>;
  return <SalesForm draftScope={principal.scope} storeNumber={businessSettings?.storeNumber || ""} onSubmit={handleAddEntry} isOpen={true} onClose={() => leave(() => setLocation("/dashboard"))} />;
}
