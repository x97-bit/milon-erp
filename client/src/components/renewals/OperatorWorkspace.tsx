import { useDisplayLocale } from "@/lib/displayCopy";
import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
import type {
  OperatorRole,
  QueueFilter,
  RenewalState,
} from "@shared/renewalRequests";
import { OperatorDetail } from "./OperatorDetail";
import {
  baghdadBounds,
  filterDays,
  initialOperatorFilter,
  operatorKey,
  type OperatorApi,
} from "./operatorSupport";
import {
  operatorButtonClass,
  operatorInputClass,
  statusLabels,
} from "./operatorPresentation";

/** Injectable server-DTO view for hermetic QA. Live pages mount OperatorRenewals instead. */
export function OperatorWorkspace(props: {
  role: OperatorRole;
  identity: string;
  api: OperatorApi;
  initialFilter?: QueueFilter;
}) {
  // Identity changes reset navigation, forms and retry keys even in controlled previews.
  return (
    <OperatorWorkspaceSession
      key={`${props.role}:${props.identity}`}
      {...props}
    />
  );
}
function OperatorWorkspaceSession({
  role,
  identity,
  api,
  initialFilter,
}: {
  role: OperatorRole;
  identity: string;
  api: OperatorApi;
  initialFilter?: QueueFilter;
}) {
  const displayLocale = useDisplayLocale();
  const { text, language, isRtl } = useWorkspaceLanguage();
  const [filter, setFilter] = useState<QueueFilter>(() =>
    Object.freeze({
      ...(initialFilter ?? initialOperatorFilter()),
      cursor: undefined,
    }),
  );
  const [draft, setDraft] = useState(() => ({
    ...filterDays(filter),
    status: filter.status,
  }));
  const [filterError, setFilterError] = useState(false);
  const [view, setView] = useState<"summary" | "list" | "detail">("summary");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [cursors, setCursors] = useState<(string | undefined)[]>([undefined]);
  const [page, setPage] = useState(0);
  const title = useRef<HTMLHeadingElement>(null);
  const listFocusId = useRef<string | null>(null);
  const cursor = cursors[page];
  const queryFilter: QueueFilter = { ...filter, ...(cursor ? { cursor } : {}) };
  const queue = useQuery({
    queryKey: operatorKey(identity, "queue", queryFilter),
    queryFn: ({ signal }) => api.queue(queryFilter, signal),
    enabled: view !== "detail",
    retry: false,
    staleTime: 0,
    refetchOnWindowFocus: false,
  });
  const previousView = useRef(view);
  const restoreRow = useRef(false);
  useEffect(() => {
    if (previousView.current === view) return;
    restoreRow.current = view === "list" && previousView.current === "detail" && !!listFocusId.current;
    previousView.current = view;
    title.current?.focus();
  }, [view]);
  useEffect(() => {
    if (!restoreRow.current || view !== "list") return;
    const row = document.getElementById(`operator-record-${listFocusId.current}`);
    if (!row) return;
    restoreRow.current = false;
    if (document.activeElement === title.current || document.activeElement === document.body) row.focus();
  }, [view, queue.data, queue.isFetching]);
  const days = filterDays(filter);
  const context = (
    <p
      data-testid="operator-filter-context"
      data-from={filter.from}
      data-to={filter.to}
      data-status={filter.status}
      className="text-sm leading-6 text-[var(--milon-muted)]"
    >
      <bdi dir="ltr">
        {days.start} — {days.end}
      </bdi>
      {" · "}
      {text("أيام بغداد كاملة", "Complete Baghdad days")}
      {" · "}
      {text(...statusLabels[filter.status])}
    </p>
  );
  const apply = () => {
    try {
      const next = Object.freeze({
        ...baghdadBounds(draft.start, draft.end),
        status: draft.status,
        limit: 20,
      });
      setFilter(next);
      setCursors([undefined]);
      setPage(0);
      setSelectedId(null);
      setFilterError(false);
    } catch {
      setFilterError(true);
    }
  };
  const queueUnavailable = queue.error || !queue.data;
  return (
    <section
      data-testid="operator-renewals"
      dir={isRtl ? "rtl" : "ltr"}
      lang={displayLocale ?? language}
      className="milon-v8-panel my-4 min-w-0 space-y-4 rounded-xl border border-border bg-[var(--milon-surface)] p-4 text-base text-[var(--milon-ink)] sm:p-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-2">
          <h2
            ref={title}
            tabIndex={-1}
            className="text-xl font-extrabold focus:outline-none"
          >
            {text("طلبات التفعيل والتجديد", "Activation and renewal requests")}
          </h2>
          {context}
        </div>
        {view !== "summary" && (
          <button
            type="button"
            data-testid="operator-back"
            className={operatorButtonClass}
            onClick={() => {
              if (view === "detail") {
                setView("list");
                setSelectedId(null);
              } else {
                setView("summary");
                listFocusId.current = null;
              }
            }}
          >
            {view === "detail"
              ? text("رجوع للقائمة", "Back to list")
              : text("رجوع للعدد", "Back to count")}
          </button>
        )}
      </div>
      {view === "summary" && (
        <>
          <fieldset className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <legend className="mb-2 font-bold">
              {text(
                "فترة إنشاء الطلب وحالته",
                "Request creation period and status",
              )}
            </legend>
            <label className="space-y-1">
              {text("من يوم · بغداد", "From day · Baghdad")}
              <input
                type="date"
                data-testid="operator-period-start"
                className={operatorInputClass}
                value={draft.start}
                onChange={(e) => setDraft({ ...draft, start: e.target.value })}
              />
            </label>
            <label className="space-y-1">
              {text("إلى يوم · شامل", "Through day · Inclusive")}
              <input
                type="date"
                data-testid="operator-period-end"
                className={operatorInputClass}
                value={draft.end}
                onChange={(e) => setDraft({ ...draft, end: e.target.value })}
              />
            </label>
            <label className="space-y-1">
              {text("الحالة", "Status")}
              <select
                data-testid="operator-status"
                className={operatorInputClass}
                value={draft.status}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    status: e.target.value as
                      RenewalState | "all" | "actionable",
                  })
                }
              >
                {Object.entries(statusLabels).map(([value, labels]) => (
                  <option key={value} value={value}>
                    {text(...labels)}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              data-testid="operator-filter-apply"
              className={`${operatorButtonClass} self-end`}
              onClick={apply}
            >
              {text("تطبيق الفترة والحالة", "Apply period and status")}
            </button>
          </fieldset>
          {filterError && (
            <p role="alert">
              {text(
                "اختر يومين صالحين؛ يوم النهاية لا يسبق البداية.",
                "Choose valid days; the end must not precede the start.",
              )}
            </p>
          )}
        </>
      )}
      {view === "detail" && selectedId ? (
        <OperatorDetail
          key={selectedId}
          id={selectedId}
          identity={identity}
          role={role}
          api={api}
        />
      ) : (
        <>
          {queue.isFetching && (
            <p role="status" aria-busy="true">
              {text("جارٍ قراءة الطلبات…", "Reading requests…")}
            </p>
          )}
          {queueUnavailable && !queue.isFetching && (
            <div
              data-testid="operator-read-error"
              role="alert"
              className="space-y-3"
            >
              <p>
                {text(
                  "تعذر تأكيد قائمة الطلبات وعددها. أعد القراءة؛ لا توجد نتيجة فارغة مؤكدة.",
                  "Unable to confirm the request list or count. Read again; an empty result has not been confirmed.",
                )}
              </p>
              <button
                type="button"
                className={operatorButtonClass}
                onClick={() => void queue.refetch()}
              >
                {text("إعادة قراءة الطلبات", "Read requests again")}
              </button>
            </div>
          )}
          {!queueUnavailable &&
            !queue.isFetching &&
            queue.data &&
            (view === "summary" ? (
              <button
                type="button"
                data-testid="operator-summary-count"
                className={`${operatorButtonClass} counter-action-primary w-full text-start`}
                onClick={() => setView("list")}
              >
                <span className="block">
                  {text(
                    "طلبات ضمن الفترة والحالة المحددتين",
                    "Requests in the selected period and status",
                  )}
                </span>
                <bdi
                  dir="ltr"
                  className="counter-num mt-2 block text-3xl font-extrabold"
                >
                  {queue.data.total.toLocaleString("en-US")}
                </bdi>
                <span className="mt-2 block text-sm">
                  {text(
                    "فتح القائمة · ثم اختر طلباً",
                    "Open list · Then choose a request",
                  )}
                </span>
              </button>
            ) : (
              <div data-testid="operator-list" className="space-y-3">
                <p role="status">
                  {text("إجمالي مطابق للتصفية:", "Total matching the filter:")}{" "}
                  <bdi dir="ltr">{queue.data.total}</bdi>
                  {" · "}
                  {text("الصفحة", "Page")} <bdi dir="ltr">{page + 1}</bdi>
                </p>
                {queue.data.items.length === 0 ? (
                  <p data-testid="operator-empty">
                    {text(
                      "لا توجد طلبات في هذه الصفحة ضمن التصفية المحددة.",
                      "No requests on this page match the selected filter.",
                    )}
                  </p>
                ) : (
                  <ul className="space-y-2">
                    {queue.data.items.map((item) => (
                      <li key={item.id}>
                        <button
                          type="button"
                          id={`operator-record-${item.id}`}
                          data-testid={`operator-open-${item.id}`}
                          className={`${operatorButtonClass} w-full border border-border text-start`}
                          onClick={() => {
                            listFocusId.current = item.id;
                            setSelectedId(item.id);
                            setView("detail");
                          }}
                        >
                          <span className="flex flex-wrap justify-between gap-2">
                            <bdi className="min-w-0 break-words" dir="auto">
                              {item.storeName}
                            </bdi>
                            <bdi dir="ltr">{item.reference}</bdi>
                          </span>
                          <span className="mt-1 block text-sm font-normal">
                            {text(...statusLabels[item.status])}
                            {" · "}
                            <bdi dir="auto">
                              {item.assigneeName ??
                                text("الإدارة", "Administration")}
                            </bdi>
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
                <nav
                  aria-label={text("صفحات الطلبات", "Request pages")}
                  className="flex flex-wrap gap-2"
                >
                  <button
                    type="button"
                    data-testid="operator-previous"
                    className={operatorButtonClass}
                    disabled={page === 0}
                    onClick={() => setPage(page - 1)}
                  >
                    {text("الصفحة السابقة", "Previous page")}
                  </button>
                  <button
                    type="button"
                    data-testid="operator-next"
                    className={operatorButtonClass}
                    disabled={!queue.data.nextCursor}
                    onClick={() => {
                      if (!queue.data.nextCursor) return;
                      setCursors([
                        ...cursors.slice(0, page + 1),
                        queue.data.nextCursor,
                      ]);
                      setPage(page + 1);
                    }}
                  >
                    {text("الصفحة التالية", "Next page")}
                  </button>
                </nav>
              </div>
            ))}
        </>
      )}
    </section>
  );
}
