import { useState } from "react";
import { trpc } from "@/lib/trpc";
import { usePermissions } from "@/hooks/usePermissions";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
import { words, type Lang } from "./words";
import "./UnifiedEditor.css";

type Section = "similar" | "customer" | "supplier" | "debt";

function storeKey() {
  try { return sessionStorage.getItem("currentStoreId") ?? ""; } catch { return ""; }
}

/** Review only: source references are never passed to the central-account opener. */
export function UnifiedReview({ onOpen }: { onOpen: (id: string) => void }) {
  const [open, setOpen] = useState(false);
  const { locale } = useWorkspaceLanguage();
  const t = words(locale === "en" || locale === "ckb" ? locale : "ar");
  return <details onToggle={e => setOpen(e.currentTarget.open)}>
    <summary>{t("مراجعة التكرار والملفات غير المرتبطة", "Review duplicates and unlinked profiles", "پشکنینی دووبارە و پڕۆفایلە نەبەستراوەکان")}</summary>
    {open && <ReviewPanel key={storeKey()} onOpen={onOpen}/>}
  </details>;
}

function ReviewPanel({ onOpen }: { onOpen: (id: string) => void }) {
  const [store] = useState(storeKey);
  const { locale } = useWorkspaceLanguage();
  const lang: Lang = locale === "en" || locale === "ckb" ? locale : "ar";
  const t = words(lang);
  const permission = usePermissions();
  const [section, setSection] = useState<Section>("similar");
  const [page, setPage] = useState(1);
  const enabled = store === storeKey() && !permission.isLoading && !permission.isError
    && permission.permissions.accountingView && permission.permissions.accountingManage;
  const query = trpc.unified.review.useQuery({ section, page, limit: 10 }, {
    enabled, retry: false, refetchOnMount: "always", gcTime: 0, staleTime: 0,
  });
  const labels: Record<Section, string> = {
    similar: t("هويات مركزية متشابهة", "Similar central identities", "ناسنامە ناوەندییە هاوشێوەکان"),
    customer: t("ملفات زبائن غير مرتبطة", "Unlinked customer profiles", "پڕۆفایلی کڕیاری نەبەستراوە"),
    supplier: t("ملفات موردين غير مرتبطة", "Unlinked supplier profiles", "پڕۆفایلی دابینکەری نەبەستراوە"),
    debt: t("حسابات دين دون ربط مركزي", "Debt accounts without a central link", "هەژماری قەرز بێ بەستەری ناوەندی"),
  };
  const roleLabels = {
    customer: t("زبون", "Customer", "کڕیار"),
    supplier: t("مورد", "Supplier", "دابینکەر"),
    delivery: t("شركة توصيل", "Delivery company", "کۆمپانیای گەیاندن"),
    employee: t("موظف", "Employee", "فەرمانبەر"),
  };
  if (permission.isLoading) return <p role="status">{t("جارٍ التحقق…", "Checking access…", "پشکنینی دەسەڵات…")}</p>;
  if (!enabled) return null;
  const data = !query.isError && !query.isFetching && query.data?.section === section
    && query.data.page === page ? query.data : undefined;
  return (
    <section className="ue-editor ue-form" lang={lang} dir={lang === "en" ? "ltr" : "rtl"}
      aria-label={t("مراجعة الحسابات الموحدة", "Unified account review", "پشکنینی هەژمارە یەکگرتووەکان")}
      aria-busy={query.isFetching}>
      <h3>{t("مراجعة الهوية والربط", "Identity and link review", "پشکنینی ناسنامە و بەستەر")}</h3>
      <p className="ue-help">{t(
        "النتائج للمراجعة فقط. تشابه الاسم أو الهاتف لا يثبت الهوية. لا دمج أو ربط تلقائي ولا نقل معاملات أو أرصدة.",
        "Review only. A matching name or phone is not proof of identity. No automatic merging, linking, or transfer of transactions or balances.",
        "تەنیا بۆ پشکنینە. هاوشێوەیی ناو یان ژمارە بەڵگەی ناسنامە نییە. یەکخستن و بەستنی خۆکار یان گواستنەوەی مامەڵە و باڵانس نییە.")}</p>
      {data && <dl className="ue-row" aria-label={t("الأعداد حسب الصلاحيات", "Permission-filtered counts", "ژمارەکان بەپێی دەسەڵات")}>
        {(Object.keys(labels) as Section[]).filter(key => data.counts[key] !== null).map(key =>
          <div key={key}><dt>{labels[key]}</dt><dd><bdi>{data.counts[key]}</bdi></dd></div>)}
      </dl>}
      <label>{t("قسم المراجعة", "Review section", "بەشی پشکنین")}
        <select value={section} disabled={query.isFetching} onChange={event => {
          setSection(event.target.value as Section); setPage(1);
        }}>
          <option value="similar">{labels.similar}</option>
          {permission.permissions.salesAdd || permission.permissions.salesView
            || permission.permissions.maintenanceView || permission.permissions.debtsView
            || permission.permissions.installmentsView ? <option value="customer">{labels.customer}</option> : null}
          {permission.permissions.suppliersView && permission.permissions.purchasesView
            ? <option value="supplier">{labels.supplier}</option> : null}
          {permission.permissions.debtsView ? <option value="debt">{labels.debt}</option> : null}
        </select>
      </label>
      <button type="button" disabled={query.isFetching} onClick={() => { void query.refetch(); }}>
        {t("تحديث المراجعة", "Refresh review", "نوێکردنەوەی پشکنین")}
      </button>
      {query.isFetching && <p role="status">{t("جارٍ تحميل المراجعة…", "Loading review…", "بارکردنی پشکنین…")}</p>}
      {query.isError && <p role="alert">{t("تعذّر تحميل المراجعة أو رُفض الوصول. أعد المحاولة.", "Review unavailable or access denied. Try again.", "پشکنین بەردەست نییە یان دەسەڵات ڕەتکرایەوە. دووبارە هەوڵ بدە.")}</p>}
      {data && <>
        <p role="status">{labels[section]} · {t("العدد", "Count", "ژمارە")} <bdi>{data.counts[section]}</bdi>
          {section === "similar" && <> · {t("العدد للأزواج المتشابهة وليس للأشخاص", "Counts pairs, not people", "ژمارەی جووتەکانە، نەک کەسەکان")}</>}
        </p>
        {!data.items.length && <p>{t("لا توجد نتائج في هذه الصفحة.", "No results on this page.", "لە ئەم پەڕەیە ئەنجام نییە.")}</p>}
        <ul className="ue-list">
          {data.items.map(item => <li key={`${item.id}:${item.other?.id ?? ""}`} className="ue-result">
            {section === "similar" ? [item, ...(item.other ? [item.other] : [])].map(identity =>
              <div key={identity.id}>
                <button type="button" onClick={() => { if (storeKey() === store) onOpen(identity.id); }}>
                  <span dir="auto">{identity.name}</span> · <bdi>{identity.code}</bdi> — {t("فتح الحساب", "Open account", "کردنەوەی هەژمار")}
                </button>
                {!!identity.links.length && <ul>{identity.links.map(link => <li key={link.sourceKey}>
                  {roleLabels[link.role]} · <span dir="auto">{link.name}</span>
                </li>)}</ul>}
              </div>) : <>
              <span dir="auto">{item.name}</span> · <bdi>{item.code}</bdi>
              <p><bdi>{item.sourceKey}</bdi> — {t("راجع الملف الأصلي ثم الحساب المناسب يدوياً.", "Review the original profile and the appropriate account manually.", "پڕۆفایلی سەرەکی و هەژماری گونجاو بە دەستی بپشکنە.")}</p>
            </>}
          </li>)}
        </ul>
      </>}
      <nav className="ue-row" aria-label={t("صفحات المراجعة", "Review pages", "پەڕەکانی پشکنین")}>
        <button type="button" disabled={page <= 1 || query.isFetching} onClick={() => setPage(value => value - 1)}>
          {t("السابق", "Previous", "پێشوو")}
        </button>
        <span>{t("الصفحة", "Page", "پەڕە")} <bdi>{page}</bdi></span>
        <button type="button" disabled={!data?.more || query.isFetching || page >= 1000000} onClick={() => setPage(value => value + 1)}>
          {t("التالي", "Next", "دواتر")}
        </button>
      </nav>
    </section>
  );
}
