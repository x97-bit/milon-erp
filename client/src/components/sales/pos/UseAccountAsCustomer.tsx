import { useEffect, useRef, useState } from 'react';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { trpc } from '@/lib/trpc';
import { useWorkspaceLanguage } from '@/contexts/WorkspaceLocale';
import type { CustomerDirectorySearchResult, CustomerDirectoryItem } from '@shared/customerDirectory';

export type PendingAccount = NonNullable<CustomerDirectorySearchResult['unlinked']>[number];

export function UseAccountAsCustomer({ card, close, select }: {
  card: PendingAccount;
  close: () => void;
  select: (profile: CustomerDirectoryItem) => void;
}) {
  const { text, isRtl } = useWorkspaceLanguage();
  const utils = trpc.useUtils();
  const mutation = trpc.partyDirectory.useAsCustomer.useMutation({ retry: false });
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const locked = useRef(false);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  async function confirm() {
    if (locked.current || message) return;
    locked.current = true;
    setBusy(true);
    try {
      const profile = await mutation.mutateAsync({ id: card.id, code: card.code, expectedName: card.name, version: card.version, confirmed: true });
      if (mounted.current) select(profile);
    } catch (error) {
      if (mounted.current) setMessage((error as {message?: string}).message === 'IDENTITY_REVIEW_REQUIRED'
        ? text('يوجد ملف مشابه. تحقق منه في الحسابات والكشوفات واربط الملف الموجود إذا كان لنفس الشخص.', 'Similar profile found. Check Accounts and link the existing profile only if it belongs to this person.')
        : text('لم يتأكد الربط. أغلق النافذة وتحقق من الحساب برمزه قبل المتابعة.', 'Link not confirmed. Close and verify the account by code before continuing.'));
    } finally {
      void utils.customerDirectory.invalidate();
      void utils.partyBrowse.invalidate();
      void utils.partyDirectory.invalidate();
      void utils.unified.invalidate();
      void utils.statementDirectory.invalidate();
      if (mounted.current) setBusy(false);
    }
  }
  return <Dialog open onOpenChange={open => { if (!open && !busy) close(); }}>
    <DialogContent className="milon-pos-dialog xm-customer-sheet" dir={isRtl ? 'rtl' : 'ltr'} showCloseButton={false} aria-describedby={undefined}>
      <header><DialogTitle>{text('استخدام الحساب كزبون', 'Use account as customer')}</DialogTitle></header>
      <div className="xm-customer-sheet-body">
        <strong>{card.name} · <bdi dir="ltr">{card.code}</bdi> {card.phone && <bdi dir="ltr">•••• {card.phone.slice(-4)}</bdi>}</strong>
        <p>{text('سيُنشأ ملف زبون مرتبط بهذه البطاقة فقط، دون تسجيل أي مبلغ. إذا كان لديه ملف سابق، ألغِ واربطه من الحسابات والكشوفات.', 'Creates a customer profile linked to this card without posting money. If a profile exists, cancel and link it from Accounts.')}</p>
        {message && <p role="alert" className="xm-customer-error">{message}</p>}
      </div>
      <footer>
        <button type="button" disabled={busy} onClick={close}>{message ? text('إغلاق', 'Close') : text('إلغاء', 'Cancel')}</button>
        {!message && <button type="button" className="xm-customer-primary" disabled={busy} onClick={() => void confirm()}>{busy ? '…' : text('تأكيد واختيار الزبون', 'Confirm and select customer')}</button>}
      </footer>
    </DialogContent>
  </Dialog>;
}
