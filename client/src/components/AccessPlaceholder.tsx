import { readWorkspaceLocale } from "@/contexts/WorkspaceLocale";

export function ConnectionLost({ retry }: { retry: () => void }) {
  const locale = readWorkspaceLocale();
  const [message, action] = locale === "en"
    ? ["Connection lost. Waiting for the server before showing data.", "Check connection"]
    : locale === "ckb" ? ["پەیوەندی پچڕا. چاوەڕێی پەیوەندی بە ڕاژەکارەوە دەکەین بۆ پیشاندانی داتاکان.", "پشکنینی پەیوەندی"]
    : ["انقطع الاتصال. ننتظر رجوع الخادم حتى نعرض البيانات.", "تحقق من الاتصال"];
  const policy = locale === "en"
    ? "Final financial posting is unavailable offline. Saved POS drafts are not confirmed sales. Reconnection verifies access only; no payment or sale is automatically resent. Reconcile pending receipts before retrying."
    : locale === "ckb"
      ? "تۆمارکردنی دارایی بەبێ پەیوەندی بەردەست نییە. ڕەشنووسی فرۆشتن فرۆشتنی پشتڕاستکراو نییە. دوای گەڕانەوەی پەیوەندی هیچ پارەدان یان فرۆشتنێک خۆکارانە نانێردرێتەوە؛ سەرەتا پسووڵەی چاوەڕوان بپشکنە."
      : "الترحيل المالي النهائي غير متاح دون اتصال. مسودات البيع المحفوظة ليست مبيعات مؤكدة. رجوع الاتصال يعيد التحقق من الوصول فقط؛ لا يُعاد إرسال بيع أو دفع تلقائياً. تحقق من إيصالات المحاولات المعلقة قبل إعادة المحاولة.";
  return <div data-connection-lost data-launcher-route-blocked className="xm-access-surface flex min-h-[100dvh] items-center justify-center p-5" lang={locale} dir={locale === "en" ? "ltr" : "rtl"}>
    <section className="xm-access-message w-full max-w-md rounded-2xl border p-7 text-center">
      <p role="status" aria-live="polite">{message}</p>
      <p data-offline-financial-policy className="mt-3 text-sm leading-6">{policy}</p>
      <button type="button" className="xm-access-retry mt-6 min-h-11 rounded-xl px-5 py-2.5 text-sm font-bold" onClick={retry}>{action}</button>
    </section>
  </div>;
}
