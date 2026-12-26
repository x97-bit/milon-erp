import { GlobalPartySelector } from './GlobalPartySelector';
import { UnifiedReview } from './UnifiedReview';
import { UnifiedEditor } from './UnifiedEditor';
import { UnifiedReportView } from './UnifiedReportView';
import { useEffect, useRef, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import {
  Users,
  Building2,
  Archive,
  CircleAlert,
  ReceiptText,
  Package,
  BookOpen,
  CalendarRange,
  Truck,
  ContactRound,
  Wrench,
  Star,
  History,
  LayoutGrid,
  SlidersHorizontal,
  List,
  Search,
  X,
  ChevronLeft,
  ChevronRight,
  Expand,
} from "lucide-react";
import type { Card, Kind } from "../../../../server/statementDirectory";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
import { usePermissions } from "@/hooks/usePermissions";
import { useLocation, useSearch } from "wouter";
import { PartyPanel } from "./PartyPanel";
import { NewParty } from "./PartyEditor";
import { DirectStatement, type DirectAudienceFilter } from "./DirectStatement";
import { trpc } from "@/lib/trpc";
import type { PartyCard, PartyReviewKind } from "../../../../server/partyBrowse";
import "./hub.css";
import "./party.css";
const icons = {
  party: Building2,
  archived: Archive,
  review: CircleAlert,
  direct: ReceiptText,
  customer: Users,
  supplier: Package,
  debt: BookOpen,
  installment: CalendarRange,
  employee: ContactRound,
  delivery: Truck,
  maintenance: Wrench,
};
const tabs = {
  customer: "customers",
  supplier: "suppliers",
  debt: "debts",
  installment: "installments",
  delivery: "delivery",
  employee: "employees",
  maintenance: "maintenance",
};
const kinds = Object.keys(tabs) as Kind[];
type Filter =
  | Kind
  | "party"
  | "review"
  | "archived"
  | "direct"
  | "all"
  | "favorites"
  | "recent";
import { words, type Lang } from "./words";
export const keyFor = (c: Card) => JSON.stringify([c.kind, c.id]);
export function normalize(s: string) {
  return s
    .toLowerCase()
    .normalize("NFKC")
    .replace(/[٠-٩۰-۹]/g, (c) => String(c.charCodeAt(0) % 16))
    .replace(/[أإآ]/g, "ا")
    .replace(/[يى]/g, "ی")
    .replace(/ك/g, "ک")
    .replace(/[\s()\-._+ـ\u064b-\u065f]/g, "");
}
function stockKey() {
  try {
    const user = sessionStorage.getItem("authOpenId"),
      store = sessionStorage.getItem("currentStoreId");
    return user && store
      ? `xm-statement-v1:${JSON.stringify([store, user])}`
      : null;
  } catch {
    return null;
  }
}
function readPrefs(key: string | null) {
  try {
    const data = JSON.parse(key ? localStorage.getItem(key) || "{}" : "{}");
    const ids = (l: unknown) =>
      Array.isArray(l)
        ? l.filter((i): i is string => typeof i === "string" && i.length < 350)
        : [];
    return {
      stars: ids(data.stars),
      recent: ids(data.recent).slice(0, 12),
      list: data.list === true,
    };
  } catch {
    return { stars: [] as string[], recent: [] as string[], list: false };
  }
}
const valid = (k: string) =>
  /^(party|customer|supplier|employee|delivery|maintenance|debt|installment):[a-zA-Z0-9_-]{1,64}$/.test(
    k,
  );
function importIds(ids: string[]) {
  return Array.from(
    new Set(
      ids
        .map((x) => {
          try {
            const v = JSON.parse(x);
            return Array.isArray(v) && v.length === 2 ? v.join(":") : "";
          } catch {
            return "";
          }
        })
        .filter(valid),
    ),
  );
}
function usePreferences() {
  const [local] = useState(() => {
    const x = readPrefs(stockKey());
    return {
      stars: importIds(x.stars).slice(0, 200),
      recent: importIds(x.recent),
      list: x.list,
    };
  });
  const remote = trpc.partyDirectory.preferences.useQuery(undefined, {
    retry: false,
    refetchOnMount: "always",
  });
  const update = trpc.partyDirectory.savePreferences.useMutation({
    retry: false,
  });
  const utils = trpc.useUtils();
  const [draft, set] = useState<typeof local | null>(null);
  const [failed, fail] = useState(false);
  const version = useRef(-1);
  const saving = useRef(false);
  const queued = useRef<typeof local | null>(null);
  const prefs = draft ?? remote.data?.settings ?? local;
  async function flush() {
    if (saving.current || version.current < 0) return;
    saving.current = true;
    try {
      while (queued.current) {
        const settings = queued.current;
        queued.current = null;
        const result = await update.mutateAsync({
          settings,
          version: version.current,
        });
        version.current = result.version;
        utils.partyDirectory.preferences.setData(undefined, old => ({ ...old, ...result }));
      }
      set(null);
      fail(false);
    } catch {
      queued.current = null;
      fail(true);
      set(null);
      void remote.refetch();
    } finally {
      saving.current = false;
    }
  }
  useEffect(() => {
    if (!remote.data || saving.current) return;
    version.current = remote.data.version;
    if (
      !remote.data.settings &&
      !queued.current &&
      (local.list || local.recent.length || local.stars.length)
    )
      queued.current = local;
    if (queued.current) void flush();
  }, [remote.data]);
  function change(v: Partial<typeof local>) {
    const settings = { ...prefs, ...v };
    set(settings);
    queued.current = settings;
    void flush();
  }
  return { prefs, change, failed: failed || remote.isError, cap: {data:remote.data?.unified,isError:remote.isError} };
}
export function Hub() {
  return <AccountDirectory key={stockKey()} />;
}
function AccountDirectory() {
  const { locale } = useWorkspaceLanguage(),
    { canView, permissions } = usePermissions();
  const lang: Lang = locale === "ckb" || locale === "en" ? locale : "ar",
    t = words(lang);
  const labels = {
    party: t("أشخاص وشركات", "People & companies", "کەس و کۆمپانیا"),
    archived: t("الأرشيف", "Archive", "ئەرشیف"),
    review: t("للمراجعة", "Review", "پێداچوونەوە"),
    direct: t("المبيعات المباشرة", "Direct sales", "فرۆشتنی ڕاستەوخۆ"),
    all: t("الحسابات", "Accounts", "هەژمارەکان"),
    customer: t("الزبائن", "Customers", "کڕیاران"),
    supplier: t("الموردون", "Suppliers", "دابینکەران"),
    debt: t("الديون", "Debts", "قەرزەکان"),
    installment: t("الأقساط", "Contracts", "قیستەکان"),
    delivery: t("التوصيل", "Delivery", "گەیاندن"),
    employee: t("الموظفون", "Employees", "فەرمانبەران"),
    maintenance: t("الصيانة", "Repairs", "چاککردنەوە"),
    favorites: t("المفضلة", "Favorites", "دڵخوازەکان"),
    recent: t("الأخيرة", "Recent", "دوایینەکان"),
  };
  const single = {
    party: t("حساب", "Account", "هەژمار"),
    customer: t("زبون", "Customer", "کڕیار"),
    supplier: t("مورد", "Supplier", "دابینکەر"),
    debt: t("دين", "Debt", "قەرز"),
    installment: t("عقد", "Contract", "گرێبەست"),
    employee: t("موظف", "Employee", "فەرمانبەر"),
    delivery: t("توصيل", "Delivery", "گەیاندن"),
    maintenance: t("صيانة", "Repair", "چاککردنەوە"),
  };
  const metrics = {
    due: t("لنا · ديون وأقساط مفتوحة", "Open debts & contracts due to us", "قەرز و قیستی کراوە بۆ ئێمە"),
    debts: t("الديون دون الأقساط", "Debt excl. contracts", "قەرز بەبێ قیست"),
    receivable: t("لنا", "Receivable", "بۆ ئێمە"),
    payable: t("علينا", "Payable", "لەسەر ئێمە"),
    pending: t("المعلّق", "Pending", "هەڵپەسێردراو"),
    contract: t("متبقي العقد", "Contract due", "ماوەی گرێبەست"),
    none: "",
  };
  const visible = {
    customer: true,
    supplier: canView("suppliers") && canView("purchases"),
    debt: canView("debts"),
    installment: canView("installments"),
    delivery: canView("sales"),
    employee: ["hrEmployees", "hrPayroll", "hrAdvances", "hrRewards"].every(
      canView,
    ),
    maintenance: canView("maintenance"),
  };
  const allowed = kinds.filter((k) => visible[k]);
  const search = useSearch(),
    [, navigate] = useLocation(),
    params = new URLSearchParams(search);
  const { prefs, change, failed, cap } = usePreferences();
  const unified = !cap.isError && cap.data?.enabled ? params.get("unified") : null;
  const filters = useRef<HTMLDetailsElement>(null);
  const returnFocus = useRef(false);
  function openUnified(id: string) {
    if (unified && selected && selected !== `party:${id}`) close(false);
    const next = new URLSearchParams(params);
    next.set("unified", id);
    navigate(`/account-statements?${next}`, { replace: !!unified });
  }
  function returnToDirectory() {
    const next = new URLSearchParams(params);
    next.delete("unified");
    returnFocus.current = true;
    navigate(`/account-statements${next.size ? `?${next}` : ""}`, { replace: true });
  }
  const tab = params.get("tab");
  const extra: Filter[] = [
    "party",
    "review",
    "archived",
    "favorites",
    "recent",
    ...(visible.delivery || visible.maintenance ? ["direct" as const] : []),
  ];
  const filter: Filter =
    allowed.find((k) => tabs[k] === tab) ??
    extra.find((k) => k === tab) ??
    "all";
  const audienceParam = params.get("audience");
  const directAudience: DirectAudienceFilter =
    filter === "direct" && (audienceParam === "guest" || audienceParam === "registered")
      ? audienceParam
      : "all";
  const reviewKinds: PartyReviewKind[] = ["customer", "debt", "installment", "maintenance"];
  const reviewScope = filter === "review"
    ? reviewKinds.find(k => k === params.get("reviewKind"))
    : undefined;
  const [q, setQ] = useState(""),
    [term, setTerm] = useState(""),
    [offset, page] = useState(0),
    [selected, setSelected] = useState(""),
    [full, setFull] = useState(false),
    [manage, setManage] = useState(false);

  const utils = trpc.useUtils();
  useEffect(() => {
    const h = setTimeout(() => setTerm(q.trim()), 220);
    return () => clearTimeout(h);
  }, [q]);
  const waiting = term !== q.trim();
  const keys =
    filter === "favorites"
      ? prefs.stars
      : filter === "recent"
        ? prefs.recent
        : undefined;
  const directory = trpc.partyBrowse.list.useQuery(
    { filter: filter === "direct" ? "all" : filter, q: term, offset, keys,
      ...(["all", "favorites", "recent"].includes(filter) ? { includeUnlinked: true } : {}),
      ...(reviewScope ? { reviewKind: reviewScope } : {}) },
    {
      enabled: !unified && filter !== "direct" && !waiting,
      retry: false,
      staleTime: 10000,
      refetchOnMount: "always",
    },
  );
  // A disabled debounce query can still carry the previous search's data/error.
  // Placeholder data also belongs to another key, not this directory scope.
  const refreshing = waiting || directory.isLoading || directory.isFetching ||
    directory.isPlaceholderData || (!directory.data && !directory.isError);
  const lookupFailed = !waiting && !directory.isFetching && directory.isError;
  const ready = !refreshing && !lookupFailed && !!directory.data;
  const results =
    !ready || filter === "direct"
      ? []
      : (directory.data?.items ?? []);
  const current = results.find((x) => x.key === selected);
  const debtSummary =
    filter === "debt" && ready
      ? directory.data?.debtSummary
      : undefined;
  const unlinkedCount = ready ? directory.data?.unlinkedCount : undefined;
  const reviewOnly = filter === "all" && offset === 0 && !results.length && (unlinkedCount ?? 0) > 0;
  const countUnit = filter === "review"
    ? t("بطاقات للمراجعة", "Review cards", "کارتەکانی پێداچوونەوە")
    : filter === "debt"
      ? t("بطاقات حسابات الدين، لا عدد سجلات الدين", "Debt account cards, not debt records", "کارتی هەژماری قەرز، نەک ژمارەی تۆمارەکان")
      : filter === "all"
        ? t("بطاقات تشمل غير المرتبط", "Cards including unlinked records", "کارتەکان لەگەڵ تۆمارە نەبەستراوەکان")
        : t("بطاقات مطابقة", "Matching cards", "کارتە دۆزراوەکان");
  const emptyText = filter === "customer"
    ? t("لا يوجد زبون مطابق في هذا المرشح", "No matching customers in this filter", "هیچ کڕیارێک لەم پاڵاوتنەدا نەدۆزرایەوە")
    : filter === "debt"
      ? t("لا يوجد دين مطابق في هذا المرشح", "No matching debts in this filter", "هیچ قەرزێک لەم پاڵاوتنەدا نەدۆزرایەوە")
      : t("لا توجد حسابات مطابقة", "No matching accounts", "هیچ هەژمارێک نەدۆزرایەوە");
  const moneyLines = (iqd?: number | null, usd?: number | null) => {
    const values = (
      [
        ["IQD", iqd],
        ["USD", usd],
      ] as const
    ).filter(([, n]) => typeof n === "number" && Number.isFinite(n));
    const display = values.some(([, n]) => n !== 0)
      ? values.filter(([, n]) => n !== 0)
      : values.slice(0, 1);
    return display.length ? (
      display.map(([currency, n]) => (
        <bdi key={currency} dir="ltr">
          {n!.toLocaleString("en-US", {
            minimumFractionDigits: currency === "USD" ? 2 : 0,
            maximumFractionDigits: 2,
          })}{" "}
          <small>
            {currency === "IQD" && lang !== "en" ? "د.ع" : currency}
          </small>
        </bdi>
      ))
    ) : (
      <small>{t("المبلغ غير متاح", "Amount unavailable", "بڕەکە بەردەست نییە")}</small>
    );
  };
  const opener = useRef<HTMLButtonElement | null>(null);
  const [mobile, setMobile] = useState(
    () =>
      typeof window.matchMedia === "function" &&
      window.matchMedia("(max-width: 1099px)").matches,
  );
  useEffect(() => {
    if (!window.matchMedia) return;
    const m = window.matchMedia("(max-width: 1099px)");
    const sync = () => setMobile(m.matches);
    m.addEventListener("change", sync);
    return () => m.removeEventListener("change", sync);
  }, []);
  const modal = mobile || full;
  useEffect(() => {
    if (unified || refreshing || !returnFocus.current) return;
    returnFocus.current = false;
    if (!modal && current) opener.current?.focus();
  }, [unified, refreshing, current, modal]);
  function close(restore = true) {
    setSelected("");
    setManage(false);
    setFull(false);
    if (restore)
      requestAnimationFrame(
        () =>
          opener.current?.isConnected &&
          opener.current.focus({ preventScroll: true }),
      );
  }
  function select(f: Filter, audience: DirectAudienceFilter = "all", resetScope = false) {
    close(false);
    if (filters.current) filters.current.open = false;
    page(0);
    params.delete("unified");
    params.set("tab", f in tabs ? tabs[f as Kind] : f);
    if (f === "direct" && audience !== "all") params.set("audience", audience);
    else params.delete("audience");
    const scope = f === "review" && !resetScope
      ? reviewScope ?? reviewKinds.find(k => k === filter && visible[k])
      : undefined;
    if (scope) params.set("reviewKind", scope);
    else params.delete("reviewKind");
    navigate("/account-statements?" + params.toString(), { replace: true });
  }
  function changeDirectAudience(audience: DirectAudienceFilter) {
    if (audience === "all") params.delete("audience");
    else params.set("audience", audience);
    navigate("/account-statements?" + params.toString(), { replace: true });
  }
  function choose(c: PartyCard, button: HTMLButtonElement) {
    opener.current = button;
    const id = c.key;
    setSelected(id);
    setManage(false);
    setFull(c.kind === "party");
    if (valid(id))
      change({
        recent: [id, ...prefs.recent.filter((x) => x !== id)].slice(0, 12),
      });
  }
  function preserveCustomerAccess(partyKey: string, customerKey: string) {
    // Only an authorized physical link, returned by PartyPanel, is evidence.
    // Keep the original favorite too, so unlinking does not lose access to it.
    if (!valid(partyKey) || !partyKey.startsWith("party:") ||
        !valid(customerKey) || !customerKey.startsWith("customer:")) return;
    const stars = prefs.stars.length < 200 && prefs.stars.includes(customerKey) && !prefs.stars.includes(partyKey)
      ? [...new Set(prefs.stars.flatMap(k => k === customerKey ? [partyKey, k] : [k]))]
      : prefs.stars;
    const recent = prefs.recent.includes(customerKey)
      ? [...new Set(prefs.recent.map(k => k === customerKey ? partyKey : k))].slice(0, 12)
      : prefs.recent;
    if (stars !== prefs.stars || recent !== prefs.recent) change({ stars, recent });
  }
  const action = t("عرض الكشف", "View statement", "پیشاندانی کەشف");
  const exit = t("إغلاق", "Close", "داخستن");
  if (unified) {
    const create = unified === "create" && cap.data?.write;
    const detail = !create && unified !== "all" && /^[a-zA-Z0-9_-]{1,64}$/.test(unified);
    return <section className="xm-party-space" dir={lang === "en" ? "ltr" : "rtl"}>
      <nav><strong>{detail ? t("الكشف الشامل للحساب", "Comprehensive account statement", "کەشفی گشتیی هەژمار") : t("مراجعة الهويات", "Identity review", "پشکنینی ناسنامە")}</strong>
        <button type="button" data-directory-back="" onClick={returnToDirectory}>{detail && selected === `party:${unified}` ? t("رجوع إلى الملف", "Back to profile", "گەڕانەوە بۆ پڕۆفایل") : t("رجوع للحسابات", "Back to accounts", "گەڕانەوە بۆ هەژمارەکان")}</button>
        {detail && permissions?.accountingManage && current?.key === `party:${unified}` && <button type="button" data-manage-account="" onClick={() => {
          setManage(true); setFull(true); returnToDirectory();
        }}>{t("إدارة الحساب", "Manage account", "بەڕێوەبردنی هەژمار")}</button>}
      </nav>
      {create ? <UnifiedEditor onOpen={openUnified}/> : detail ? <>
       <UnifiedReportView key={unified} id={unified}/>
       {cap.data?.write&&<details key={'edit:'+unified}><summary>{t('إدارة صفات الحساب وربط الملفات','Manage roles and profile links','بەڕێوەبردنی سیفەتەکان و بەستنی پڕۆفایل')}</summary><UnifiedEditor id={unified} onOpen={openUnified}/></details>}
      </> : permissions?.accountingManage ? <>
        <GlobalPartySelector onSelect={openUnified}/>
        <UnifiedReview onOpen={openUnified}/>
      </> : <p role="status">{t("استخدم الحسابات لفتح الملف وكشفه.", "Open a profile and its statement from Accounts.", "لە هەژمارەکانەوە پڕۆفایل و کەشفەکەی بکەرەوە.")}</p>}
    </section>;
  }
  const panel = current && (
    <>
      <div className="sh-cap">
        <b>
          {current.kind === "party" ? t("ملف الشخص أو الشركة", "Person or company profile", "پڕۆفایلی کەس یان کۆمپانیا") : modal
            ? t("كشف الحساب", "Statement", "کەشفی هەژمار")
            : t("معاينة الكشف", "Preview", "پێشبینین")}
        </b>
        <button type="button" aria-label={exit} onClick={() => close()}>
          <X />
        </button>
      </div>
      {!modal && current.kind !== "party" && (
        <button className="sh-open" type="button" onClick={() => setFull(true)}>
          <Expand />
          {t(
            "الكشف الكامل والطباعة",
            "Full statement & print",
            "کەشفی تەواو و چاپ",
          )}
        </button>
      )}
      <PartyPanel
        key={selected}
        item={current}
        lang={lang}
        compact={!modal}
        close={() => close()}
        filter={filter}
        manage={manage && !!permissions?.accountingManage}
        onOpenStatement={cap.data?.enabled && !cap.isError && current.kind === "party" && !current.archived
          ? () => openUnified(current.key.slice(6)) : undefined}
        onLinkedCustomer={customerKey => preserveCustomerAccess(current.key, customerKey)}
      />
    </>
  );
  return (
    <div
      className="sh-root"
      data-open={!!current && !modal}
      dir={lang === "en" ? "ltr" : "rtl"}
    >
      <div className="sh-directory">
        <div className="pc-head">
          <div className="pc-actions">
            {filter !== "all" && <button type="button" data-filter="all" onClick={() => select("all")}>
              <Users />{filter === "review" || !q.trim() ? labels.all : t("كل الحسابات · بنفس البحث", "All accounts · same search", "هەموو هەژمارەکان · بە هەمان گەڕان")}
            </button>}
            {extra.includes("direct") && filter !== "direct" && (
              <button type="button" data-filter="direct" onClick={() => select("direct")}
                title={t("يشمل مبيعات العابرين الموثّقين؛ حدّد الهوية داخل الكشف", "Includes proven walk-in sales. Filter by identity in the statement.", "فرۆشتنی میوانان لەخۆدەگرێت؛ ناسنامە لە کەشف هەڵبژێرە.")}>
                <ReceiptText />{labels.direct}
              </button>
            )}
          </div>
          {filter !== "direct" && (cap.data?.enabled && !cap.isError && cap.data.write ? <button className="pc-primary" type="button" onClick={()=>openUnified('create')}>{t('إنشاء حساب','Create account','دروستکردنی هەژمار')}</button> : <NewParty
            lang={lang}
            done={(s, archived) => {
              setQ(s);
              setTerm(s.trim());
              select(archived ? "archived" : "all");
              void utils.partyBrowse.invalidate();
            }}
          />)}
        </div>
        {filter === "direct" ? (
          <DirectStatement
            lang={lang}
            audienceFilter={directAudience}
            onAudienceChange={changeDirectAudience}
          />
        ) : (
          <>
            <div className="sh-search">
              <Search />
              <input
                type="search"
                maxLength={200}
                value={q}
                aria-label={t(
                  "بحث في الحسابات",
                  "Search accounts",
                  "گەڕان لە هەژمارەکان",
                )}
                placeholder={visible.debt && ["all", "debt", "review", "recent", "favorites"].includes(filter) ? t(
                  "اسم، هاتف، رمز أو وصف الدين", "Name, phone, code or debt description", "ناو، مۆبایل، کۆد یان وەسفی قەرز",
                ) : t(
                  "ابحث بالاسم أو الهاتف أو رمز الحساب",
                  "Name, phone or code",
                  "ناو، ژمارەی مۆبایل یان کۆدی هەژمار",
                )}
                onChange={(e) => {
                  setQ(e.target.value);
                  page(0);
                  close(false);
                }}
              />
              <b aria-live="polite" aria-label={countUnit} title={countUnit}>
                {refreshing ? "…" : lookupFailed ? "—" : (directory.data?.total.toLocaleString("en-US") ?? "…")}
              </b>
              <div className="sh-view">
                {[false, true].map((list) => {
                  const I = list ? List : LayoutGrid;
                  return (
                    <button
                      key={String(list)}
                      type="button"
                      aria-pressed={prefs.list === list}
                      aria-label={
                        list
                          ? t("قائمة", "List", "لیست")
                          : t("بطاقات", "Cards", "کارتەکان")
                      }
                      onClick={() => change({ list })}
                    >
                      <I />
                    </button>
                  );
                })}
              </div>
            </div>
            <details className="sh-filters" ref={filters}>
              <summary><SlidersHorizontal />{t("تصفية", "Filters", "پاڵاوتن")}
                <b>{filter === "all" ? t("الكل", "All", "هەموو") : labels[filter]}{reviewScope && ` · ${labels[reviewScope]}`}</b>
              </summary>
            <div className="sh-tabs">
              {(
                [
                  "favorites",
                  "recent",
                  "party",
                  ...allowed,
                  "review",
                  "archived",
                ] as Filter[]
              ).map((f) => {
                const Icon =
                  f === "all"
                    ? LayoutGrid
                    : f === "favorites"
                      ? Star
                      : f === "recent"
                        ? History
                        : icons[f];
                return (
                  <button
                    type="button"
                    key={f}
                    data-filter={f}
                    aria-pressed={filter === f}
                    onClick={() => select(f)}
                  >
                    <Icon />
                    {labels[f]}
                    {f === "review" && reviewScope && ` · ${labels[reviewScope]}`}
                    {f === "review" && unlinkedCount !== undefined && ` · ${unlinkedCount.toLocaleString("en-US")}`}
                  </button>
                );
              })}
              {cap.data?.enabled && !cap.isError && permissions?.accountingManage && <button type="button" data-filter="unified" onClick={()=>openUnified('all')}>
                <ContactRound/>{t("مراجعة الهويات", "Identity review", "پشکنینی ناسنامە")}
              </button>}
            </div>
            </details>
            {ready && (
              <div className="sh-scope">
                <details>
                  <summary>{t("كيف يُحسب العدد؟", "What is counted?", "ژمارەکە چۆن هەژمار دەکرێت؟")}</summary>
                  <span>{countUnit}</span>
                  {unlinkedCount !== undefined && <span> · {t("بطاقات غير مرتبطة مميزة", "Distinct unlinked cards", "کارتە جیاوازە نەبەستراوەکان")}: {unlinkedCount.toLocaleString("en-US")}</span>}
                  <p>{t("البحث ضمن صلاحياتك. البطاقة ليست شخصاً بالضرورة، وتشابه الاسم أو الهاتف لا يثبت الهوية.", "Search respects your access. A card is not necessarily a person; a matching name or phone does not verify identity.", "گەڕان بەپێی دەسەڵاتتە. کارت بە پێویستی کەس نییە؛ ناو یان مۆبایلی هاوشێوە ناسنامە پشتڕاست ناکاتەوە.")}</p>
                </details>
                {reviewOnly && <button type="button" data-open-review="" onClick={() => select("review")}>
                  {t("عرض النتائج غير المرتبطة", "View unlinked matches", "پیشاندانی ئەنجامە نەبەستراوەکان")} <bdi>{unlinkedCount?.toLocaleString("en-US")}</bdi>
                </button>}
                {reviewScope && <button type="button" data-review-all="" onClick={() => select("review", "all", true)}>
                  {t("كل أنواع المراجعة", "All review types", "هەموو جۆرەکانی پێداچوونەوە")}
                </button>}
              </div>
            )}
            {failed && (
              <small role="status">
                {t(
                  "تعذّرت مزامنة تفضيلات العرض",
                  "Preferences not synced",
                  "هەڵبژاردنەکان پاشەکەوت نەکران",
                )}
              </small>
            )}
            {debtSummary && (
              <div className="pc-debt-summary" role="status">
                <span>
                  {term
                    ? t(
                        "سجلات الدين للحسابات المطابقة",
                        "Debt records of matching accounts",
                        "تۆمارەکانی قەرزی هەژمارە دۆزراوەکان",
                      )
                    : t("سجلات الدين", "Debt records", "تۆمارەکانی قەرز")}{" "}
                  · {debtSummary.records}
                </span>
                <span>
                  {metrics.receivable}
                  {moneyLines(
                    debtSummary.receivableIqd,
                    debtSummary.receivableUsd,
                  )}
                </span>
                <span>
                  {metrics.payable}
                  {moneyLines(debtSummary.payableIqd, debtSummary.payableUsd)}
                </span>
              </div>
            )}
            {filter === "review" && ready && results.length > 0 && (
              <div className="sh-review-note">
                {reviewScope && <b>{labels[reviewScope]} · </b>}
                {t(
                  "الارتباط بهوية الزبون غير موثّق. لا تُنسب هذه البطاقات إلى شخص بالاسم أو الهاتف.",
                  "Customer identity links are unverified. Names or phones do not assign these cards to a person.",
                  "بەستنی ناسنامەی کڕیار پشتڕاست نەکراوەتەوە. ناو یان مۆبایل ئەم کارتانە بە کەسێک نابەستێتەوە.",
                )}
              </div>
            )}
            {refreshing ? (
              <p className="sh-note" role="status">
                {t(
                  "جاري تحميل الحسابات",
                  "Loading accounts",
                  "بارکردنی هەژمارەکان",
                )}
              </p>
            ) : lookupFailed ? (
              <p role="alert" className="pc-warn">
                {t(
                  "تعذّر تحميل الحسابات",
                  "Accounts unavailable",
                  "هەژمارەکان بەردەست نین",
                )}{" "}
                <button onClick={() => void directory.refetch()}>
                  {t("إعادة المحاولة", "Retry", "دووبارە")}
                </button>
              </p>
            ) : (
              ready && !results.length && !reviewOnly && (
                <p className="sh-blank">
                  {offset > 0 && (directory.data?.total ?? 0) > 0
                    ? t("لا توجد بطاقات في هذه الصفحة؛ ارجع إلى الصفحة السابقة", "No cards on this page; return to the previous page", "لە ئەم پەڕەیە کارت نییە؛ بگەڕێوە بۆ پەڕەی پێشوو")
                    : emptyText}
                  {filter !== "all" && <small>{t("يمكن الرجوع إلى كل الحسابات بنفس البحث؛ هذا المرشح لا يحدد وجود سجل في غيره.", "Return to all accounts with the same search. This filter does not establish whether other records exist.", "بە هەمان گەڕان بگەڕێوە بۆ هەموو هەژمارەکان؛ ئەم پاڵاوتنە بوونی تۆماری تر دیاری ناکات.")}</small>}
                </p>
              )
            )}
            <div className="sh-grid" data-list={prefs.list} aria-busy={refreshing}>
              {results.map((c) => {
                const id = c.key;
                const Icon = icons[c.kind],
                  star = prefs.stars.includes(id);
                const privateCode = c.code && c.key === `${c.kind}:${c.code}` && c.code.length > 12;
                const displayCode = privateCode ? `…${c.code.slice(-6)}` : c.code;
                const hasPayable = !!(c.payableIqd || c.payableUsd);
                return (
                  <article
                    className="sh-card"
                    key={id}
                    data-active={id === selected}
                    data-kind={c.kind}
                  >
                    <button
                      type="button"
                      className="sh-pick"
                      ref={node => { if (node && id === selected) opener.current = node; }}
                      aria-pressed={id === selected}
                      onClick={(e) => choose(c, e.currentTarget)}
                    >
                      <span className="sh-id">
                        <span className="sh-icon">
                          <Icon />
                        </span>
                        {c.kind === "party"
                          ? [c.category, ...Object.keys(single).filter(k => c.roles?.includes(k)).map(k => single[k as Kind])].filter(Boolean).join(" · ") || single.party
                          : single[c.kind]}
                      </span>
                      <span className="sh-identity">
                        <strong dir="auto">{c.name}</strong>
                        {(c.kind === "debt" || c.review) && c.legacyName === undefined && (
                            <span className="pc-unlinked">
                              {c.kind === "debt"
                                ? t("دين مستقل · بلا ارتباط موثّق بزبون", "Independent debt · Not linked to a verified customer", "قەرزی سەربەخۆ · بە کڕیارێکەوە نەبەستراوەی پشتڕاستکراو")
                                : t("غير مرتبط بملف زبون موثّق", "No verified customer profile link", "بە فایلی کڕیارێکی پشتڕاستکراوەوە نەبەستراوە")}
                            </span>
                          )}
                        <bdi dir="ltr" title={privateCode ? undefined : c.code}>
                          {c.legacyName !== undefined
                            ? t(
                                "اسم تاريخي غير موثّق",
                                "Historical group",
                                "ناوی مێژوویی",
                              )
                            : displayCode}
                        </bdi>
                      </span>
                      <span className="sh-amount">
                        {(!hasPayable || !!c.iqd || !!c.usd) && (
                          <>
                            {c.metric === "none" ? (
                              <small>{t("الرصيد غير معروض هنا", "Balance not shown here", "باڵانس لێرە پیشان نەدراوە")}</small>
                            ) : (
                              <>
                                <small>{metrics[c.metric]}</small>
                                {moneyLines(c.debtCurrency === "USD" ? null : c.iqd, c.usd)}
                              </>
                            )}
                          </>
                        )}
                        {hasPayable && (
                          <>
                            <small>{c.metric === "due" ? t("علينا · ديون مفتوحة", "Open debts payable", "قەرزی کراوە لەسەر ئێمە") : metrics.payable}</small>
                            {moneyLines(c.payableIqd, c.payableUsd)}
                          </>
                        )}
                      </span>
                      {!prefs.list &&
                      (c.debtCount || c.contractCount || c.repairCount) ? (
                        <span className="pc-badges">
                          {[
                            c.debtCount ? `${labels.debt} ${c.debtCount}` : "",
                            c.contractCount
                              ? `${labels.installment} ${c.contractCount}`
                              : "",
                            c.repairCount
                              ? `${labels.maintenance} ${c.repairCount}`
                              : "",
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                        </span>
                      ) : null}
                      <span className="sh-link">
                        {c.kind === "party" ? t("فتح الملف", "Open profile", "کردنەوەی پڕۆفایل") : action}
                        {lang === "en" ? <ChevronRight /> : <ChevronLeft />}
                      </span>
                    </button>
                    {valid(id) && (
                      <button
                        type="button"
                        className="sh-star"
                        aria-pressed={star}
                        aria-label={`${labels.favorites} · ${c.name} · ${displayCode}`}
                        onClick={() => {
                          if (star && filter === "favorites" && selected === id)
                            close(false);
                          change({
                            stars: star
                              ? prefs.stars.filter((x) => x !== id)
                              : [id, ...prefs.stars].slice(0, 200),
                          });
                        }}
                      >
                        <Star fill={star ? "currentColor" : "none"} />
                      </button>
                    )}
                  </article>
                );
              })}
            </div>
            {ready && (offset > 0 || directory.data?.more) && (
              <div className="pc-actions">
                <button
                  disabled={!offset}
                  onClick={() => {
                    close(false);
                    page(offset - 48);
                  }}
                >
                  {t("السابق", "Previous", "پێشوو")}
                </button>
                <bdi>{Math.floor(offset / 48) + 1}</bdi>
                <button
                  disabled={!directory.data?.more || waiting}
                  onClick={() => {
                    close(false);
                    page(offset + 48);
                  }}
                >
                  {t("التالي", "Next", "دواتر")}
                </button>
              </div>
            )}
          </>
        )}
      </div>
      {current && !modal && (
        <aside
          className="sh-panel"
          onKeyDown={(e) => {
            if (e.key === "Escape") close();
          }}
        >
          {panel}
        </aside>
      )}
      {current && modal && (
        <Dialog.Root
          open
          onOpenChange={(v) => {
            if (!v) close();
          }}
        >
          <Dialog.Portal>
            <Dialog.Overlay className="sh-shade" />
            <Dialog.Content
              className="sh-panel sh-dialog"
              dir={lang === "en" ? "ltr" : "rtl"}
              aria-describedby={undefined}
              onCloseAutoFocus={(e) => e.preventDefault()}
            >
              <Dialog.Title className="sr-only">
                {current.kind === "party" ? t("فتح الملف", "Open profile", "کردنەوەی پڕۆفایل") : action} · {current.name}
              </Dialog.Title>
              {panel}
            </Dialog.Content>
          </Dialog.Portal>
        </Dialog.Root>
      )}
    </div>
  );
}
