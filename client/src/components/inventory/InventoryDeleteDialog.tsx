import { useRef, useState } from "react";
import { Link } from "wouter";
import { trpc } from "@/lib/trpc";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
import { Button } from "@/components/ui/button";
import { AlertDialog, AlertDialogContent, AlertDialogHeader, AlertDialogTitle, AlertDialogDescription, AlertDialogFooter } from "@/components/ui/alert-dialog";

export function InventoryDeleteDialog({ id, onClose, onDelete, restoreFocusTo, canViewPurchases }: {
  id: string; onClose: () => void; onDelete: (quantity: number) => Promise<void>;
  restoreFocusTo: () => HTMLElement | null; canViewPurchases: boolean;
}) {
  const { text, locale, isRtl } = useWorkspaceLanguage();
  const copy = (ar: string, en: string, ckb: string) => locale === "ckb" ? ckb : text(ar, en);
  const info = trpc.inventory.deletionInfo.useQuery(id, { retry: false });
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  const [error, setError] = useState("");
  const reason = info.data?.reason;
  const reasonCopy = info.data?.manualStock ? copy("هذا الصنف أُضيف من المخزون الموجود. لإلغاء إدخال خاطئ، افتح «إضافة مخزون موجود» ثم «السجل» واختر الإلغاء مع ذكر السبب.", "This is manual stock. To correct an error, open Add existing stock → History, then void the entry with a reason.", "ئەم کاڵایە بە دەست زیادکراوە. بۆ چاککردنەوەی هەڵە، «زیادکردنی کاڵای هەبوو» و پاشان «مێژوو» بکەرەوە و بە نووسینی هۆکار تۆمارەکە هەڵبوەشێنەرەوە.")
    : reason === "purchase" ? copy("هذا الصنف مرتبط بشراء. راجع سجل شراء المورد أو الزبون لإلغاء إدخال خاطئ؛ استخدم الإرجاع أو الجرد الموثق للمخزون الصحيح.", "This item is purchase-linked. Review the supplier/customer purchase to cancel an incorrect entry; use a documented return or count for valid stock.", "ئەم کاڵایە بە کڕینەوە بەستراوە. بۆ هەڵوەشاندنەوەی تۆمارێکی هەڵە، کڕینی دابینکەر یان کڕیار بپشکنە؛ بۆ کاڵای دروست گەڕاندنەوە یان ژماردنی تۆمارکراو بەکاربهێنە.")
    : reason === "sale" ? copy("الصنف مرتبط ببيع؛ راجع سجل البيع أو الإرجاع.", "This item is sale-linked; review the sale or return record.", "کاڵاکە بە فرۆشتن بەستراوە؛ تۆماری فرۆشتن یان گەڕاندنەوە بپشکنە.")
    : reason === "reservation" ? copy("الصنف محجوز. راجع طلبات الصيانة قبل أي تسوية.", "Stock is reserved. Review maintenance requests before adjusting it.", "کاڵاکە حجز کراوە. داواکارییەکانی چاککردنەوە پێش ڕێکخستن بپشکنە.")
    : copy("الصنف مرتبط بسجل صيانة أو قطع صيانة؛ لا يمكن حذف هذه الروابط.", "This item is linked to maintenance or parts history; those links cannot be deleted here.", "کاڵاکە بە تۆماری چاککردنەوە یان پارچەکان بەستراوە؛ ناتوانرێت لێرە بسڕدرێتەوە.");
  const close = () => { if (!saving.current) onClose(); };
  return <AlertDialog open onOpenChange={next => { if (!next) close(); }}>
    <AlertDialogContent dir={isRtl ? "rtl" : "ltr"} className="counter-system pearl-inventory-modal border border-[#DCE1E7] bg-white shadow-none"
      onEscapeKeyDown={event => { if (busy) event.preventDefault(); }}
      onCloseAutoFocus={event => { event.preventDefault(); restoreFocusTo()?.focus({ preventScroll: true }); }}>
      <AlertDialogHeader>
        <AlertDialogTitle>{copy("حذف العنصر؟", "Delete item?", "کاڵاکە بسڕدرێتەوە؟")}</AlertDialogTitle>
        {info.data && <div className="break-words rounded-lg border p-3 text-sm">
          <strong><bdi>{info.data.name}</bdi></strong> · <bdi dir="ltr" className="break-all">{id}</bdi>
          <p>{copy("الكمية بالكامل:","Entire quantity:","هەموو بڕەکە:")} <bdi>{info.data.quantity}</bdi> {copy("قطعة", "units", "دانە")}</p>
          {info.data.allowed && info.data.quantity > 1 && <p>{copy("لإنقاص جزء فقط، استخدم الجرد.","Use a count to remove only part of the quantity.","بۆ کەمکردنەوەی بەشێک، ژماردن بەکاربهێنە.")}</p>}
        </div>}
        <AlertDialogDescription>
          {info.isLoading || info.isFetching ? copy("جارٍ التحقق من الروابط…", "Checking protected links…", "پەیوەندییە پارێزراوەکان دەپشکنرێن…")
            : info.isError ? copy("تعذر التحقق. لم يُحذف أي شيء؛ أعد المحاولة.", "Unable to verify. Nothing was deleted; retry.", "پشکنین سەرکەوتوو نەبوو. هیچ شتێک نەسڕایەوە؛ دووبارە هەوڵ بدە.")
            : !info.data?.allowed ? reasonCopy
            : copy("سينتقل الصنف غير المرتبط إلى سلة المحذوفات لمدة 30 يوماً. قد تتطلب الاستعادة حل تعارضات المخزون. تبقى حركات المخزون محفوظة. ستؤرشف الصيانة الداخلية المرتبطة إن وجدت؛ لا يغير هذا الإجراء أي حساب مالي.", "Eligible unlinked stock moves to Trash for 30 days. Restoration may require resolving stock conflicts. Movement history is preserved; linked internal maintenance is archived if present. This does not change financial accounts.", "کاڵای نەبەستراو بۆ ٣٠ ڕۆژ دەچێتە سەبەتەی سڕاوەکان. گەڕاندنەوە ڕەنگە پێویستی بە چارەسەری ناکۆکیی کۆگا هەبێت. مێژووی جووڵەکان دەپارێزرێت و چاککردنەوەی ناوخۆیی ئەرشیف دەکرێت. هەژمارە داراییەکان ناگۆڕێت.")}
        </AlertDialogDescription>
      </AlertDialogHeader>
      {info.data?.purchaseId && !info.data.manualStock && <div className="break-all text-sm">
        <p>{copy("مرجع الشراء:", "Purchase reference:", "ژمارەی کڕین:")} <bdi>{info.data.purchaseId}</bdi></p>
        {canViewPurchases && <Link href={`/purchases?purchaseId=${encodeURIComponent(info.data.purchaseId)}`}>{copy("مراجعة سجل المشتريات", "Review purchase records", "پشکنینی تۆماری کڕین")}</Link>}
      </div>}
      {error && <p role="alert" className="text-sm text-destructive">{copy("تعذّر تأكيد الحذف. راجع المخزون والسلة. ", "Deletion not confirmed. Check inventory and Trash. ", "سڕینەوە سەرکەوتوو نەبوو. کاڵاکە هێشتا هەڵبژێردراوە. ")}{error}</p>}
      <AlertDialogFooter>
        <Button type="button" variant="outline" disabled={busy} onClick={close}>{text("إلغاء", "Cancel")}</Button>
        {info.isError && <Button type="button" onClick={() => void info.refetch()}>{copy("إعادة التحقق", "Retry check", "دووبارە پشکنین")}</Button>}
        {info.data?.allowed && <Button type="button" variant="destructive" disabled={busy || info.isFetching || info.isError} onClick={async () => {
          if (saving.current || !info.data?.allowed || info.isFetching || info.isError) return;
          saving.current = true; setBusy(true); setError("");
          try { await onDelete(info.data.quantity); onClose(); }
          catch (failure) { setError(failure instanceof Error ? failure.message : copy("تعذر الحذف؛ أعد المحاولة.", "Unable to delete; retry.", "سڕینەوە نەکرا؛ دووبارە هەوڵ بدە.")); void info.refetch(); }
          finally { saving.current = false; setBusy(false); }
        }}>{busy ? copy("جارٍ الحذف…", "Deleting…", "دەسڕدرێتەوە…") : copy("نقل إلى سلة المحذوفات", "Move to Trash", "گواستنەوە بۆ سەبەتە")}</Button>}
      </AlertDialogFooter>
    </AlertDialogContent>
  </AlertDialog>;
}
