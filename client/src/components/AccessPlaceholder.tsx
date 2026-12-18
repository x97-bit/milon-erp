import { readWorkspaceLocale } from "@/contexts/WorkspaceLocale";

export function AccessSkeleton() {
  return <div aria-hidden="true" className="w-full space-y-3 rounded-xl border border-border p-4">
    <div className="h-7 w-48 max-w-full rounded-md bg-muted" />
    <div className="grid grid-cols-3 gap-3">
      {[0, 1, 2].map(n => <div key={n} className="h-10 rounded-md bg-muted/60" />)}
    </div>
  </div>;
}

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
