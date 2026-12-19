import { readWorkspaceLocale } from "@/contexts/WorkspaceLocale";

export function ConnectionLost({ retry }: { retry: () => void }) {
  const locale = readWorkspaceLocale();
  const [message, action] = locale === "en"
    ? ["Connection lost. Waiting for the server before showing data.", "Check connection"]
    : locale === "ckb" ? ["پەیوەندی پچڕا. چاوەڕێی پەیوەندی بە ڕاژەکارەوە دەکەین بۆ پیشاندانی داتاکان.", "پشکنینی پەیوەندی"]
    : ["انقطع الاتصال. ننتظر رجوع الخادم حتى نعرض البيانات.", "تحقق من الاتصال"];
  return <div data-connection-lost data-launcher-route-blocked className="xm-access-surface flex min-h-[100dvh] items-center justify-center p-5" lang={locale} dir={locale === "en" ? "ltr" : "rtl"}>
    <section className="xm-access-message w-full max-w-md rounded-2xl border p-7 text-center">
      <p role="status" aria-live="polite">{message}</p>
      <button type="button" className="xm-access-retry mt-6 min-h-11 rounded-xl px-5 py-2.5 text-sm font-bold" onClick={retry}>{action}</button>
    </section>
  </div>;
}
