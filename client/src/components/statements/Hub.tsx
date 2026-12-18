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
  List,
  Search,
  X,
  ChevronLeft,
  ChevronRight,
  Expand,
  FileText,
} from "lucide-react";
import type { Card, Kind } from "../../../../server/statementDirectory";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
import { usePermissions } from "@/hooks/usePermissions";
import { useLocation, useSearch } from "wouter";
import { PartyPanel } from "./PartyPanel";
import { NewParty } from "./PartyEditor";
import { DirectStatement } from "./DirectStatement";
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
        utils.partyDirectory.preferences.setData(undefined, result);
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
  return { prefs, change, failed: failed || remote.isError };
}
export function Hub() {
  const { locale } = useWorkspaceLanguage(),
    { canView } = usePermissions();
  const lang: Lang = locale === "ckb" || locale === "en" ? locale : "ar",
    t = words(lang);
  const labels = {
    party: t("أشخاص وشركات", "People & companies", "کەس و کۆمپانیا"),
    archived: t("الأرشيف", "Archive", "ئەرشیف"),
    review: t("للمراجعة", "Review", "پێداچوونەوە"),
    direct: t("المبيعات المباشرة", "Direct sales", "فرۆشتنی ڕاستەوخۆ"),
    all: t("الكل", "All", "هەموو"),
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
    due: t("المستحق لنا", "Due to us", "ماوە بۆ ئێمە"),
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
  const reviewKinds: PartyReviewKind[] = ["customer", "debt", "installment", "maintenance"];
  const reviewScope = filter === "review"
    ? reviewKinds.find(k => k === params.get("reviewKind"))
    : undefined;
  const [q, setQ] = useState(""),
    [term, setTerm] = useState(""),
    [offset, page] = useState(0),
    [selected, setSelected] = useState(""),
    [full, setFull] = useState(false);
  const { prefs, change, failed } = usePreferences();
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
      ...(reviewScope ? { reviewKind: reviewScope } : {}) },
    {
      enabled: filter !== "direct" && !waiting,
      retry: false,
      staleTime: 10000,
      refetchOnMount: "always",
    },
  );
  const results =
    waiting || directory.isError || filter === "direct"
      ? []
      : (directory.data?.items ?? []);
  const current = results.find((x) => x.key === selected);
  const debtSummary =
    filter === "debt" && !waiting && !directory.isError
      ? directory.data?.debtSummary
      : undefined;
  const unlinkedCount = !waiting && !directory.isError && !directory.isFetching
    ? directory.data?.unlinkedCount
    : undefined;
  const countUnit = filter === "review"
    ? t("بطاقات للمراجعة", "Review cards", "کارتەکانی پێداچوونەوە")
    : filter === "debt"
      ? t("بطاقات حسابات الدين، لا عدد سجلات الدين", "Debt account cards, not debt records", "کارتی هەژماری قەرز، نەک ژمارەی تۆمارەکان")
      : filter === "all"
        ? t("بطاقات نشطة دون سجلات المراجعة", "Active cards excluding review records", "کارتە چالاکەکان بەبێ تۆمارەکانی پێداچوونەوە")
        : t("بطاقات مطابقة", "Matching cards", "کارتە دۆزراوەکان");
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
      <FileText />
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
  function close(restore = true) {
    setSelected("");
    setFull(false);
    if (restore)
      requestAnimationFrame(
        () =>
          opener.current?.isConnected &&
          opener.current.focus({ preventScroll: true }),
      );
  }
  function select(f: Filter) {
    close(false);
    page(0);
    params.set("tab", f in tabs ? tabs[f as Kind] : f);
    const scope = f === "review"
      ? reviewScope ?? reviewKinds.find(k => k === filter && visible[k])
      : undefined;
    if (scope) params.set("reviewKind", scope);
    else params.delete("reviewKind");
    navigate("/account-statements?" + params.toString(), { replace: true });
  }
  function choose(c: PartyCard, button: HTMLButtonElement) {
    opener.current = button;
    const id = c.key;
    setSelected(id);
    setFull(false);
    if (valid(id))
      change({
        recent: [id, ...prefs.recent.filter((x) => x !== id)].slice(0, 12),
      });
  }
  const action = t("عرض الكشف", "View statement", "پیشاندانی کەشف");
  const exit = t("إغلاق", "Close", "داخستن");
  const panel = current && (
    <>
      <div className="sh-cap">
        <b>
          {modal
            ? t("كشف الحساب", "Statement", "کەشفی هەژمار")
            : t("معاينة الكشف", "Preview", "پێشبینین")}
        </b>
        <button type="button" aria-label={exit} onClick={() => close()}>
          <X />
        </button>
      </div>
      {!modal && (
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
            <button
              aria-pressed={filter !== "direct"}
              onClick={() => select("all")}
            >
              {" "}
              <Users />
              {t("الحسابات", "Accounts", "هەژمارەکان")}
            </button>
            {extra.includes("direct") && (
              <button
                data-filter="direct"
                aria-pressed={filter === "direct"}
                onClick={() => select("direct")}
              >
                <ReceiptText />
                {labels.direct}
              </button>
            )}
          </div>
          <NewParty
            lang={lang}
            done={(s) => {
              setQ(s);
              setTerm(s.trim());
              select("all");
              void utils.partyBrowse.invalidate();
            }}
          />
        </div>
        {filter === "direct" ? (
          <DirectStatement lang={lang} />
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
                placeholder={t(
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
                {waiting || directory.isError
                  ? "—"
                  : (directory.data?.total.toLocaleString("en-US") ?? "…")}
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
            <div className="sh-tabs">
              {(
                [
                  "all",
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
                    {f === "review" && unlinkedCount !== undefined && (
                      <small> · {unlinkedCount.toLocaleString("en-US")}</small>
                    )}
                  </button>
                );
              })}
            </div>
            <small className="sh-note" role="status">
              {countUnit}
              {unlinkedCount !== undefined && (
                <> · {t("بطاقات غير مرتبطة مميزة", "Distinct unlinked cards", "کارتە جیاوازە نەبەستراوەکان")}: {unlinkedCount.toLocaleString("en-US")}</>
              )}
              {(filter === "all" || filter === "review" || reviewKinds.some(k => k === filter)) && (
                <> · {t("المراجعة ضمن صلاحياتك والبحث الحالي", "Review is limited to your permissions and current search", "پێداچوونەوە لە سنووری دەسەڵات و گەڕانی ئێستاتدایە")}</>
              )}
            </small>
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
            {filter === "review" && (
              <div className="pc-warn">
                {reviewScope && <b>{labels[reviewScope]} · </b>}
                {t(
                  "سجلات بلا ارتباط موثّق. لا تُضاف تلقائياً إلى أي حساب.",
                  "Unverified records. Not assigned automatically.",
                  "تۆمارە ناپشتڕاستکراوەکان خۆکار نابەسترێنەوە.",
                )}
              </div>
            )}
            {waiting || directory.isLoading ? (
              <p className="sh-note" role="status">
                {t(
                  "جاري تحميل الحسابات",
                  "Loading accounts",
                  "بارکردنی هەژمارەکان",
                )}
              </p>
            ) : directory.isError ? (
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
              !results.length && (
                <p className="sh-blank">
                  {t(
                    "لا توجد حسابات مطابقة",
                    "No matching accounts",
                    "هیچ هەژمارێک نەدۆزرایەوە",
                  )}
                </p>
              )
            )}
            <div className="sh-grid" data-list={prefs.list}>
              {results.map((c) => {
                const id = c.key;
                const Icon = icons[c.kind],
                  star = prefs.stars.includes(id);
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
                      aria-pressed={id === selected}
                      onClick={(e) => choose(c, e.currentTarget)}
                    >
                      <span className="sh-id">
                        <span className="sh-icon">
                          <Icon />
                        </span>
                        {c.kind === "party"
                          ? c.category || single.party
                          : single[c.kind]}
                      </span>
                      <span className="sh-identity">
                        <strong dir="auto">{c.name}</strong>
                        {c.review &&
                          ["debt", "installment", "maintenance"].includes(
                            c.kind,
                          ) && (
                            <span className="pc-unlinked">
                              {t(
                                "غير مرتبط بملف زبون",
                                "Not linked to a customer profile",
                                "بە فایلی کڕیارەوە نەبەستراوە",
                              )}
                            </span>
                          )}
                        <bdi dir="ltr" title={c.code}>
                          {c.legacyName !== undefined
                            ? t(
                                "اسم تاريخي غير موثّق",
                                "Historical group",
                                "ناوی مێژوویی",
                              )
                            : c.code}
                        </bdi>
                      </span>
                      <span className="sh-amount">
                        {(!hasPayable || !!c.iqd || !!c.usd) && (
                          <>
                            <small>
                              {c.metric === "none"
                                ? t("حسب السجل", "By record", "بەپێی تۆمار")
                                : metrics[c.metric]}
                            </small>
                            {moneyLines(
                              c.debtCurrency === "USD" ? null : c.iqd,
                              c.usd,
                            )}
                          </>
                        )}
                        {hasPayable && (
                          <>
                            <small>{metrics.payable}</small>
                            {moneyLines(c.payableIqd, c.payableUsd)}
                          </>
                        )}
                      </span>
                      {!prefs.list &&
                      (c.debtCount ||
                        c.contractCount ||
                        c.repairCount ||
                        (c.kind === "party" && c.roles?.length)) ? (
                        <span className="pc-badges">
                          {[
                            c.kind === "party" && c.roles?.includes("supplier")
                              ? single.supplier
                              : "",
                            c.kind === "party" && c.roles?.includes("customer")
                              ? single.customer
                              : "",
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
                        {action}
                        {lang === "en" ? <ChevronRight /> : <ChevronLeft />}
                      </span>
                    </button>
                    {valid(id) && (
                      <button
                        type="button"
                        className="sh-star"
                        aria-pressed={star}
                        aria-label={`${labels.favorites} · ${c.name} · ${c.code}`}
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
            {(offset > 0 || directory.data?.more) && (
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
                {action} · {current.name}
              </Dialog.Title>
              {panel}
            </Dialog.Content>
          </Dialog.Portal>
        </Dialog.Root>
      )}
    </div>
  );
}
