import { useDisplayLocale } from "@/lib/displayCopy";
/**
 * Super Admin - Usage Statistics
 * Global totals/ranks are computed by the server before search and pagination.
 */
import { useEffect, useRef, useState } from "react";
import { trpc } from "@/lib/trpc";
import { CounterPage, CounterPageHeader, CounterPanel } from "@/components/counter/CounterPage";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
import { BarChart3, Store, Users, ShoppingBag, Package } from "lucide-react";

export default function SuperAdminUsage() {
  const displayLocale = useDisplayLocale();
  const { text, isRtl, language } = useWorkspaceLanguage();
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [isRetrying, setIsRetrying] = useState(false);
  const retryLock = useRef(false);
  const searchInput = useRef<HTMLInputElement>(null);
  const tableScroll = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const timer = window.setTimeout(() => { setQuery(search.trim()); setPage(1); }, 250);
    return () => window.clearTimeout(timer);
  }, [search]);
  // Existing session cache boundary clears account data on identity changes.
  // Within that boundary keep the input/table mounted while changing page/search.
  const { data: result, isLoading, isFetching, isError, refetch } = trpc.superAdmin.getUsageStats.useQuery({ search: query, page, pageSize: 25 }, { placeholderData: previous => previous });
  const data = result && "stores" in result ? result : undefined;
  const hasData = data !== undefined;
  const reading = isFetching || isRetrying;
  const number = new Intl.NumberFormat(displayLocale === "ckb" ? "ckb-IQ-u-ca-gregory-nu-latn" : language === "ar" ? "ar-IQ" : "en-US");

  // Only retries the existing read query, never a write operation.
  const retryRead = async () => {
    if (retryLock.current || isFetching) return;
    retryLock.current = true;
    setIsRetrying(true);
    const table = tableScroll.current;
    const left = table?.scrollLeft ?? 0;
    const top = table?.scrollTop ?? 0;
    const x = window.scrollX, y = window.scrollY;
    try {
      await refetch();
    } catch {
      // The query's error state remains visible; do not announce success.
    } finally {
      retryLock.current = false;
      setIsRetrying(false);
      // Do not remount the table, reset the page/search, or jump to its beginning.
      requestAnimationFrame(() => {
        if (table) { table.scrollLeft = left; table.scrollTop = top; }
        window.scrollTo({ left: x, top: y, behavior: "instant" });
      });
    }
  };

  const visibleStores = data?.stores ?? [];
  const maxSales = Math.max(data?.maxima.sales ?? 0, 1);
  const maxInventory = Math.max(data?.maxima.inventory ?? 0, 1);
  const lastPage = Math.max(1, Math.ceil((data?.matchedCount ?? 0) / 25));

  return (
    <CounterPage page="super-admin-usage" className="milon-v8-page min-w-0">
      <div data-milon-page="SuperAdminUsage" lang={displayLocale ?? language} dir={isRtl ? "rtl" : "ltr"} className="min-w-0 space-y-4">
        <CounterPageHeader
          className="milon-v8-title"
          eyebrow={text("إدارة النظام", "System administration")}
          title={text("إحصائيات الاستخدام", "Usage statistics")}
          subtitle={text("مقارنة استخدام المتاجر للنظام وفق بياناتها الحالية", "Compare system usage across stores using their current data")}
          icon={BarChart3}
          actions={<Button type="button" variant="outline" className="min-h-12" onClick={retryRead} disabled={reading}>{reading ? text("جارٍ التحديث…", "Refreshing…") : text("تحديث القراءة", "Refresh reading")}</Button>}
        />
        {data && <p role="status" className="milon-v8-muted m-0 text-base">{text("آخر تحديث ناجح", "Last successful update")}: <time dateTime={data.updatedAt}><bdi dir="auto">{new Date(data.updatedAt).toLocaleString(displayLocale === "ckb" ? "ckb-IQ-u-ca-gregory-nu-latn" : language === "ar" ? "ar-IQ" : "en-US", { timeZone: "Asia/Baghdad" })}</bdi></time> {text("بتوقيت بغداد", "Baghdad time")}</p>}

        {!hasData ? (
          isLoading ? (
            <div aria-busy="true" className="space-y-4">
              <p role="status" className="milon-v8-muted m-0 text-base">{text("جارٍ تجهيز مقارنة استخدام المتاجر…", "Loading store usage comparison…")}</p>
              <CounterPanel title={text("مؤشرات الاستخدام", "Usage totals")} className="milon-v8-panel">
                <div aria-hidden="true" className="grid grid-cols-1 gap-px overflow-hidden rounded-xl border border-[var(--milon-line)] bg-[var(--milon-line)] md:grid-cols-3">
                  {Array.from({ length: 3 }).map((_, i) => (
                    <div key={i} className="h-[116px] animate-pulse bg-[var(--milon-surface)] p-4 motion-reduce:animate-none" />
                  ))}
                </div>
              </CounterPanel>
              <CounterPanel title={text("استخدام المتاجر", "Store usage")} className="milon-v8-panel">
                <div className="space-y-2" aria-hidden="true">
                  {Array.from({ length: 5 }).map((_, i) => (
                    <div key={i} className="h-12 animate-pulse border-b border-[var(--milon-line)] bg-[var(--milon-surface)] motion-reduce:animate-none" />
                  ))}
                </div>
              </CounterPanel>
            </div>
          ) : (
            <CounterPanel title={text("قراءة الاستخدام غير متاحة", "Usage data unavailable")} className="milon-v8-panel">
              <div role="alert" className="milon-v8-state milon-v8-status--danger space-y-3">
                <p className="m-0 text-base">{text("تعذّر تحميل بيانات الاستخدام. لا يعني ذلك عدم وجود نشاط أو متاجر.", "Usage data could not be loaded. This does not mean there are no stores or activity.")}</p>
                <Button type="button" className="min-h-12" onClick={retryRead} disabled={reading}>
                  {reading ? text("جارٍ إعادة القراءة…", "Retrying…") : text("إعادة المحاولة", "Retry")}
                </Button>
              </div>
            </CounterPanel>
          )
        ) : (
          <>
            {isError && (
              <div role="alert" className="milon-v8-state milon-v8-status--warning flex flex-wrap items-center gap-3">
                <p className="m-0 flex-1 text-base">{text("تعذّر تحديث البيانات؛ المعروض آخر قراءة ناجحة، وليس قراءة جديدة مؤكدة.", "The update failed. Values shown are from the last successful read, not a confirmed new read.")}</p>
                <Button type="button" variant="outline" className="min-h-12" onClick={retryRead} disabled={reading}>
                  {reading ? text("جارٍ إعادة القراءة…", "Retrying…") : text("إعادة المحاولة", "Retry")}
                </Button>
              </div>
            )}
            {reading && <p role="status" className="milon-v8-muted m-0 text-base">{text("جارٍ تحديث البيانات؛ تبقى آخر قراءة ناجحة معروضة.", "Updating data; the last successful read remains visible.")}</p>}

            <CounterPanel title={text("مؤشرات الاستخدام", "Usage totals")} className="milon-v8-panel">
              <p className="milon-v8-muted mb-3 mt-0 text-base">{text("الإجماليات لجميع المتاجر في قاعدة البيانات، بما فيها المتاجر بلا نشاط، ولا تتغيّر بالبحث أو الصفحة.", "Totals cover every store in the database, including zero-activity stores, and do not change with search or page.")}</p>
              <div className="grid grid-cols-1 gap-px overflow-hidden rounded-xl border border-[var(--milon-line)] bg-[var(--milon-line)] md:grid-cols-3">
                <div className="min-w-0 bg-[var(--milon-surface)] p-4">
                  <div className="mb-3 flex items-center gap-2 text-[var(--milon-muted)]">
                    <Store className="h-5 w-5" aria-hidden="true" />
                    <span className="text-base font-bold">{text("إجمالي المتاجر", "Total stores")}</span>
                  </div>
                  <p className="m-0 break-words text-3xl font-extrabold leading-tight text-[var(--milon-ink)]"><bdi dir="ltr" className="counter-num milon-v8-number">{number.format(data.totals.stores)}</bdi></p>
                </div>
                <div className="min-w-0 bg-[var(--milon-surface)] p-4">
                  <div className="mb-3 flex items-center gap-2 text-[var(--milon-muted)]">
                    <ShoppingBag className="h-5 w-5" aria-hidden="true" />
                    <span className="text-base font-bold">{text("إجمالي سجلات المبيعات", "Total sales records")}</span>
                  </div>
                  <p className="m-0 break-words text-3xl font-extrabold leading-tight text-[var(--milon-ink)]"><bdi dir="ltr" className="counter-num milon-v8-number">{number.format(data.totals.sales)}</bdi></p>
                </div>
                <div className="min-w-0 bg-[var(--milon-surface)] p-4">
                  <div className="mb-3 flex items-center gap-2 text-[var(--milon-muted)]">
                    <Package className="h-5 w-5" aria-hidden="true" />
                    <span className="text-base font-bold">{text("إجمالي سجلات المخزون", "Total inventory records")}</span>
                  </div>
                  <p className="m-0 break-words text-3xl font-extrabold leading-tight text-[var(--milon-ink)]"><bdi dir="ltr" className="counter-num milon-v8-number">{number.format(data.totals.inventory)}</bdi></p>
                </div>
              </div>
            </CounterPanel>

            <CounterPanel title={text("استخدام المتاجر", "Store usage")} className="milon-v8-panel" actions={
              <span role="status" className="counter-status milon-v8-status--neutral min-w-0 max-w-full flex-wrap whitespace-normal break-words border border-[var(--milon-line)] bg-[var(--milon-surface)] text-[var(--milon-muted)]">
                {text("المعروض", "Showing")} <bdi dir="ltr" className="milon-v8-number">{number.format(visibleStores.length)}</bdi> {text("من", "of")} <bdi dir="ltr" className="milon-v8-number">{number.format(data.matchedCount)}</bdi> {text("متجر مطابق", "matching stores")}
              </span>
            }>
              <p id="usage-comparison-description" className="milon-v8-muted mb-4 mt-0 text-base leading-relaxed">
                {text("الترتيب العام حسب مجموع سجلات المبيعات والمخزون والمستخدمين قبل البحث وتقسيم الصفحات. كل شريط يقارن بأعلى قيمة بين جميع المتاجر، ولا يمثل حصة اشتراك أو تقييماً مالياً. عند التعادل يُستخدم معرّف المتجر لترتيب ثابت.", "Global rank uses the sum of sales records, inventory records and users before search and pagination. Bars compare with the maximum across every store, not a subscription quota or financial rating. Store ID breaks ties consistently.")}
              </p>
              <div className="milon-v8-toolbar mb-4 flex flex-wrap items-end gap-3">
                <div className="min-w-0 flex-1 basis-60">
                  <label htmlFor="usage-store-search" className="mb-2 block text-base font-bold">{text("البحث باسم المتجر", "Search by store name")}</label>
                  <Input ref={searchInput} id="usage-store-search" type="search" value={search} onChange={event => setSearch(event.target.value)} autoComplete="off" className="min-h-12 text-base" aria-describedby="usage-comparison-description" />
                </div>
                <Button type="button" variant="outline" className="min-h-12" disabled={!search} onClick={() => { setSearch(""); searchInput.current?.focus(); }}>
                  {text("مسح البحث", "Clear search")}
                </Button>
              </div>
              <p id="usage-scroll-hint" className="milon-v8-muted mb-3 mt-0 text-base">{text("يمكن تمرير الجدول أفقياً عند ضيق المساحة لقراءة جميع الأعمدة.", "Scroll the table horizontally when space is narrow to read all columns.")}</p>
              <div ref={tableScroll} className="counter-table-wrap milon-v8-scroll max-w-full overflow-x-auto focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--milon-focus)]" data-counter-table-scroll role="region" tabIndex={0} aria-label={text("جدول مقارنة استخدام المتاجر", "Store usage comparison table")} aria-describedby="usage-comparison-description usage-scroll-hint" aria-busy={reading}>
                <table className="w-full min-w-[660px] border-collapse text-start text-base">
                  <caption className="sr-only">{text("صفحة استخدام المتاجر؛ الترتيب والأشرطة محسوبان على جميع المتاجر قبل البحث", "Store usage page; global rankings and bars are calculated before search")}</caption>
                  <thead className="bg-[var(--milon-header)] text-[var(--milon-ink)]">
                    <tr className="border-b border-[var(--milon-line)]">
                      <th scope="col" className="w-16 px-4 py-3 text-start text-sm font-extrabold">{text("الترتيب", "Rank")}</th>
                      <th scope="col" className="px-4 py-3 text-start text-sm font-extrabold">{text("المتجر", "Store")}</th>
                      <th scope="col" className="min-w-[190px] px-4 py-3 text-start text-sm font-extrabold">{text("سجلات المبيعات", "Sales records")}</th>
                      <th scope="col" className="min-w-[190px] px-4 py-3 text-start text-sm font-extrabold">{text("سجلات المخزون", "Inventory records")}</th>
                      <th scope="col" className="w-28 px-4 py-3 text-center text-sm font-extrabold">{text("المستخدمون", "Users")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visibleStores.length === 0 ? (
                      <tr><td colSpan={5} className="px-4 py-12 text-center text-[var(--milon-muted)]">
                        <BarChart3 className="mx-auto mb-3 h-9 w-9" aria-hidden="true" />
                        <p className="m-0 text-base font-bold">{data.totals.stores === 0 ? text("لا توجد بيانات متاجر في هذه القراءة", "No store data in this read") : data.matchedCount === 0 ? text("لا توجد متاجر تطابق البحث", "No stores match your search") : text("هذه الصفحة فارغة؛ انتقل إلى آخر صفحة متاحة", "This page is empty; go to the last available page")}</p>
                      </td></tr>
                    ) : visibleStores.map(store => (
                      <tr key={store.storeId} className="border-b border-[var(--milon-line)] last:border-b-0 hover:bg-[var(--milon-hover)]">
                        <td className="px-4 py-3.5 text-base font-bold text-[var(--milon-muted)]"><bdi dir="ltr" className="counter-num milon-v8-number">{number.format(store.rank)}</bdi></td>
                        <th scope="row" className="px-4 py-3.5 text-start">
                          <div className="flex min-w-[180px] max-w-[280px] items-center gap-3">
                            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[var(--milon-line)] bg-[var(--milon-selected)]">
                              <Store className="h-4 w-4 text-[var(--milon-muted)]" aria-hidden="true" />
                            </div>
                            <bdi dir="auto" className="min-w-0 text-base font-extrabold text-[var(--milon-ink)] [overflow-wrap:anywhere]">{store.storeName}</bdi>
                          </div>
                        </th>
                        <td className="px-4 py-3.5">
                          <div className="flex items-center gap-3">
                            <div className="h-2 min-w-20 max-w-[148px] flex-1 overflow-hidden rounded-full bg-[var(--milon-line)]" aria-hidden="true">
                              <div className="h-full bg-[var(--milon-action)]" style={{ width: `${(store.sales / maxSales) * 100}%` }} />
                            </div>
                            <bdi dir="ltr" className="counter-num milon-v8-number min-w-11 shrink-0 whitespace-nowrap text-base font-extrabold text-[var(--milon-ink)]">{number.format(store.sales)}</bdi>
                          </div>
                        </td>
                        <td className="px-4 py-3.5">
                          <div className="flex items-center gap-3">
                            <div className="h-2 min-w-20 max-w-[148px] flex-1 overflow-hidden rounded-full bg-[var(--milon-line)]" aria-hidden="true">
                              <div className="h-full bg-[var(--milon-muted)]" style={{ width: `${(store.inventory / maxInventory) * 100}%` }} />
                            </div>
                            <bdi dir="ltr" className="counter-num milon-v8-number min-w-11 shrink-0 whitespace-nowrap text-base font-extrabold text-[var(--milon-ink)]">{number.format(store.inventory)}</bdi>
                          </div>
                        </td>
                        <td className="px-4 py-3.5 text-center">
                          <div className="flex items-center justify-center gap-1.5">
                            <Users className="h-4 w-4 text-[var(--milon-muted)]" aria-hidden="true" />
                            <bdi dir="ltr" className="counter-num milon-v8-number shrink-0 whitespace-nowrap text-base font-extrabold text-[var(--milon-ink)]">{number.format(store.users)}</bdi>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <nav aria-label={text("صفحات استخدام المتاجر", "Store usage pages")} className="mt-4 flex flex-wrap items-center gap-3">
                <Button type="button" variant="outline" className="min-h-12" disabled={reading || page <= 1} onClick={() => setPage(p => p - 1)}>{text("السابق", "Previous")}</Button>
                <span role="status">{text("الصفحة", "Page")} <bdi dir="ltr">{number.format(page)} / {number.format(lastPage)}</bdi></span>
                <Button type="button" variant="outline" className="min-h-12" disabled={reading || page >= lastPage} onClick={() => setPage(p => p + 1)}>{text("التالي", "Next")}</Button>
                <Button type="button" variant="outline" className="min-h-12" disabled={reading || page === lastPage} onClick={() => setPage(lastPage)}>{text("آخر صفحة", "Last page")}</Button>
              </nav>
            </CounterPanel>
          </>
        )}
      </div>
    </CounterPage>
  );
}
