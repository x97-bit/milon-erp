import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from "react";
import * as Dialog from "@radix-ui/react-dialog";
import {
  Check,
  ChevronLeft,
  ChevronRight,
  EllipsisVertical,
  FileText,
  LayoutGrid,
  List,
  Wallet,
  X,
} from "lucide-react";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
import { trpc } from "@/lib/trpc";
import { normalizeDebtDirection } from "@shared/debtDirection";
import type { Debt } from "../../../../drizzle/schema";
import { useDebtAgingLocale } from "./DebtAgingReport";
import { DebtDueStatus } from "./DebtDueStatus";
import "@/styles/graphite/debt-board.css";

type Row = Pick<
  Debt,
  | "id"
  | "customerName"
  | "customerPhone"
  | "customerProfileId"
  | "description"
  | "currency"
  | "direction"
  | "totalAmount"
  | "remainingAmount"
  | "paidAmount"
  | "status"
> & { dueDate?: Debt["dueDate"] };
type Opener = HTMLButtonElement;
type Actions = {
  canEdit: boolean;
  canPayOut: boolean;
  canControl: boolean;
  canOpenCustomer: boolean;
  payment: (id: string) => void;
  statement: (id: string, button: Opener) => void;
  edit: (d: Row) => void;
  add: (d: Row) => void;
  manage: (id: string) => void;
  profile: (id: string, button: Opener) => void;
  format: (v: string | number, c: string) => string;
};
type SelectRow = (id: string, opener: Opener) => void;
function preferenceKey() {
  try {
    const user = sessionStorage.getItem("authOpenId"),
      store = sessionStorage.getItem("currentStoreId");
    return user && store
      ? `xm-debt-view-v1:${JSON.stringify([store, user])}`
      : null;
  } catch {
    return null;
  }
}
export function useDebtView() {
  const [key] = useState(preferenceKey);
  const [grid, setGrid] = useState(() => {
    try {
      return !key || localStorage.getItem(key) !== "list";
    } catch {
      return true;
    }
  });
  function change(next: boolean) {
    setGrid(next);
    try {
      if (key) localStorage.setItem(key, next ? "grid" : "list");
    } catch {
      /* The view still works without storage. */
    }
  }
  return { grid, change };
}
export function DebtViewSwitch({
  grid,
  change,
}: {
  grid: boolean;
  change: (grid: boolean) => void;
}) {
  const { copy } = useDebtAgingLocale();
  return (
    <div
      className="db-switch"
      role="group"
      aria-label={copy("طريقة العرض", "View mode", "شێوازی پیشاندان")}
    >
      {([true, false] as const).map((cards) => {
        const label = cards
          ? copy("بطاقات", "Cards", "کارتەکان")
          : copy("قائمة", "List", "لیست");
        const Icon = cards ? LayoutGrid : List;
        return (
          <button
            key={label}
            type="button"
            data-view={cards ? "grid" : "list"}
            aria-pressed={cards === grid}
            title={label}
            aria-label={label}
            onClick={() => change(cards)}
          >
            <Icon size={18} aria-hidden="true" />
          </button>
        );
      })}
    </div>
  );
}
function tone(row: Row) {
  return row.status === "paid"
    ? "settled"
    : normalizeDebtDirection(row.direction);
}
function Status({ row }: { row: Row }) {
  const { copy } = useDebtAgingLocale();
  const dir = normalizeDebtDirection(row.direction);
  return (
    <span className="db-tag" data-debt-direction={dir}>
      {dir === "payable"
        ? copy("دين علينا", "Owed by us", "قەرزمان لەسەرە")
        : copy("دين لنا", "Owed to us", "قەرزمان هەیە")}
    </span>
  );
}
function Balance({ row, actions }: { row: Row; actions: Actions }) {
  const { copy } = useDebtAgingLocale();
  const settled = row.status === "paid";
  const cleared =
    Number(row.totalAmount) === 0 &&
    Number(row.paidAmount) === 0 &&
    Number(row.remainingAmount) === 0;
  return (
    <span className="db-balance">
      <bdi dir="ltr">{actions.format(row.remainingAmount, row.currency)}</bdi>
      {(settled || cleared) && (
        <small>
          {cleared
            ? copy(
                "مسوّى دون دفعة",
                "Settled without payment",
                "داخراو بەبێ پارەدان",
              )
            : copy("مسدد", "Settled", "دراوەتەوە")}
        </small>
      )}
    </span>
  );
}
function Quick({
  row,
  actions: a,
  panel = false,
}: {
  row: Row;
  actions: Actions;
  panel?: boolean;
}) {
  const { copy } = useDebtAgingLocale();
  const dir = normalizeDebtDirection(row.direction);
  const out = dir === "payable";
  const blocked = out && !a.canPayOut;
  return (
    <>
      {a.canEdit && (
        <button
          className="db-primary"
          type="button"
          data-debt-payment={dir}
          disabled={
            row.status === "paid" || Number(row.remainingAmount) <= 0 || blocked
          }
          title={
            blocked
              ? copy(
                  "سداد دين علينا يحتاج صلاحية إدارة الحسابات",
                  "Paying requires accounting management permission",
                  "پێویستی بە مۆڵەتی بەڕێوەبردنی ژمێریاری هەیە",
                )
              : undefined
          }
          onClick={() => a.payment(row.id)}
        >
          {panel && <Wallet size={17} aria-hidden="true" />}
          {out
            ? copy("سداد", "Pay", "دانەوە")
            : panel
              ? copy("تسجيل دفعة", "Record collection", "تۆمارکردنی پارەدان")
              : copy("تحصيل", "Collect", "وەرگرتن")}
        </button>
      )}
      <button
        type="button"
        className="db-statement"
        data-statement-opener=""
        data-testid={panel ? undefined : `debt-statement-${row.id}`}
        aria-label={`${copy("كشف الدين", "Debt statement for", "کەشفی قەرز")} ${row.customerName}`}
        onClick={(e) => a.statement(row.id, e.currentTarget)}
      >
        <FileText size={17} aria-hidden="true" />
        <span>{copy("كشف الدين", "Debt statement", "کەشفی قەرز")}</span>
      </button>
    </>
  );
}
function ExtraActions({ row, actions: a }: { row: Row; actions: Actions }) {
  const { copy } = useDebtAgingLocale();
  const menu = useRef<HTMLDetailsElement>(null);
  function close() {
    const node = menu.current;
    if (node?.open) {
      node.open = false;
      node.querySelector("summary")?.focus({ preventScroll: true });
    }
  }
  return (
    <details
      ref={menu}
      className="db-extra"
      onKeyDown={(e) => {
        if (e.key === "Escape" && menu.current?.open) {
          e.stopPropagation();
          e.preventDefault();
          close();
        }
      }}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null))
          e.currentTarget.open = false;
      }}
    >
      <summary
        aria-label={`${copy("خيارات الحساب", "Account actions", "هەڵبژاردەکانی هەژمار")} ${row.customerName}`}
      >
        <EllipsisVertical size={18} aria-hidden="true" />
      </summary>
      <div onClick={close}>
        <button
          type="button"
          data-statement-opener=""
          aria-label={`${copy("سجل حركات", "Movements for", "تۆماری جووڵەکان")} ${row.customerName}`}
          onClick={(e) => a.statement(row.id, e.currentTarget)}
        >
          {copy("الحركات", "Movements", "جووڵەکان")}
        </button>
        {a.canOpenCustomer &&
          row.customerProfileId &&
          normalizeDebtDirection(row.direction) === "receivable" && (
            <button
              type="button"
              onClick={(e) => a.profile(row.id, e.currentTarget)}
            >
              {copy("ملف الزبون", "Customer profile", "پەڕگەی کڕیار")}
            </button>
          )}
        {a.canEdit && (
          <>
            <button
              type="button"
              data-testid={`debt-add-to-${row.id}`}
              onClick={() => a.add(row)}
            >
              {copy("زيادة على الحساب", "Add to balance", "زیادکردن بۆ هەژمار")}
            </button>
            <button type="button" onClick={() => a.edit(row)}>
              {copy("تعديل", "Edit", "دەستکاری")}
            </button>
            {a.canControl && (
              <button
                type="button"
                aria-haspopup="dialog"
                data-debt-controls={row.id}
                onClick={() => a.manage(row.id)}
              >
                {copy("إدارة الحساب", "Manage account", "بەڕێوەبردنی هەژمار")}
              </button>
            )}
          </>
        )}
      </div>
    </details>
  );
}
export function DebtGrid({
  rows,
  selected,
  select,
  actions,
  today,
}: {
  rows: Row[];
  selected?: string;
  select: SelectRow;
  actions: Actions;
  today: string;
}) {
  const { copy } = useDebtAgingLocale();
  return (
    <div
      className="db-grid"
      role="list"
      aria-label={copy(
        "سجل حسابات الديون",
        "Debt account register",
        "تۆماری هەژمارەکانی قەرز",
      )}
    >
      {rows.map((row) => {
        const active = selected === row.id;
        const standalone =
          !row.customerProfileId &&
          normalizeDebtDirection(row.direction) === "receivable";
        return (
          <article
            key={row.id}
            className="db-tile"
            role="listitem"
            data-account-direction={normalizeDebtDirection(row.direction)}
            data-tone={tone(row)}
            data-active={active}
          >
            <button
              type="button"
              className="db-select"
              aria-expanded={active}
              aria-controls={active ? "db-inspector" : undefined}
              data-account-id={row.id}
              onClick={(e) => select(row.id, e.currentTarget)}
            >
              <span className="db-person">
                <span className="db-avatar" aria-hidden="true">
                  {active ? (
                    <Check size={17} />
                  ) : (
                    Array.from(row.customerName.trim())[0]
                  )}
                </span>
                <bdi dir="auto">{row.customerName}</bdi>
                <Status row={row} />
              </span>
              <span className="db-context">
                <bdi dir="ltr" title={row.id}>
                  #{row.id.slice(-7)}
                </bdi>
                {row.customerPhone && <bdi dir="ltr">{row.customerPhone}</bdi>}
                {standalone && (
                  <span data-unassigned-debt="true">
                    {copy("حساب مستقل", "Standalone", "هەژماری سەربەخۆ")}
                  </span>
                )}
              </span>
              <DebtDueStatus row={row} today={today} />
              <Balance row={row} actions={actions} />
            </button>
            <div className="db-actions">
              <Quick row={row} actions={actions} />
              <ExtraActions row={row} actions={actions} />
            </div>
          </article>
        );
      })}
    </div>
  );
}
function Recent({ row, format }: { row: Row; format: Actions["format"] }) {
  const { copy } = useDebtAgingLocale();
  // Use the same scoped, read-only statement as the full dialog, never one request per tile.
  const query = trpc.debts.statement.useQuery(
    { id: row.id },
    { retry: false, refetchOnWindowFocus: false },
  );
  const s = query.data;
  if (query.isLoading || query.isFetching)
    return (
      <p role="status">
        {copy(
          "جارٍ تحميل الحركات…",
          "Loading movements…",
          "جووڵەکان باردەکرێن…",
        )}
      </p>
    );
  if (
    query.isError ||
    !s ||
    s.id !== row.id ||
    s.kind !== "debt" ||
    s.currency !== row.currency ||
    s.direction !== normalizeDebtDirection(row.direction)
  )
    return (
      <p role="alert">
        {copy(
          "تعذر تأكيد الحركات.",
          "Movements unavailable.",
          "جووڵەکان بەردەست نین.",
        )}{" "}
        <button type="button" onClick={() => void query.refetch()}>
          {copy("إعادة التحميل", "Reload", "بارکردنەوە")}
        </button>
      </p>
    );
  if (
    s.warnings.length ||
    s.registeredTotal !== Number(row.totalAmount) ||
    s.registeredPaid !== Number(row.paidAmount) ||
    s.currentBalance !== Number(row.remainingAmount)
  )
    return (
      <p role="alert">
        {copy(
          "راجع كشف الحساب الكامل قبل الاعتماد على الحركات.",
          "Review the full statement before relying on these movements.",
          "سەرەتا کەشفی تەواوی هەژمار بپشکنە.",
        )}
      </p>
    );
  if (!s.rows.length)
    return (
      <p>
        {copy(
          "لا توجد حركات مسجلة",
          "No recorded movements",
          "هیچ جووڵەیەک تۆمار نەکراوە",
        )}
      </p>
    );
  return (
    <ol className="db-events">
      {s.rows
        .slice(-3)
        .reverse()
        .map((item) => (
          <li key={item.id}>
            <span className="db-event-icon" aria-hidden="true">
              {item.decrease ? <Wallet size={16} /> : <FileText size={16} />}
            </span>
            <span>
              <bdi dir="auto">{item.description}</bdi>
              <small>
                {item.increase > 0
                  ? copy("زيادة", "Increase", "زیادبوون")
                  : copy("تخفيض", "Decrease", "کەمبوونەوە")}{" "}
                ·{" "}
                <bdi dir="ltr">
                  {format(item.increase || item.decrease, row.currency)}
                </bdi>
              </small>
            </span>
            <time dir="ltr">{item.date}</time>
          </li>
        ))}
    </ol>
  );
}
type InspectorProps = {
  row: Row;
  rows: Row[];
  actions: Actions;
  close: () => void;
  opener: RefObject<Opener | null>;
  switchTo: (id: string) => void;
  busy: boolean;
  today: string;
};
export function DebtInspector({
  row,
  rows,
  actions: a,
  close,
  opener,
  switchTo,
  busy,
  today,
}: InspectorProps) {
  const { copy } = useDebtAgingLocale();
  const { isRtl } = useWorkspaceLanguage();
  const [compact, setCompact] = useState(
    () => window.matchMedia?.("(max-width: 1099px)").matches ?? false,
  );
  const panel = useRef<HTMLDivElement>(null);
  const title = copy("تفاصيل الحساب", "Account details", "وردەکاری هەژمار");
  useEffect(() => {
    const mq = window.matchMedia?.("(max-width: 1099px)");
    if (!mq) return;
    const sync = () => setCompact(mq.matches);
    mq.addEventListener?.("change", sync);
    return () => mq.removeEventListener?.("change", sync);
  }, []);
  useLayoutEffect(() => {
    if (panel.current) panel.current.scrollTop = 0;
  }, [row.id, compact]);
  useLayoutEffect(() => {
    if (compact || !panel.current) return;
    const header = document.querySelector<HTMLElement>(".pure-topbar");
    if (!header) return;
    const sync = () =>
      panel.current?.style.setProperty(
        "--db-offset",
        `${header.offsetHeight + 12}px`,
      );
    sync();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(sync);
    observer.observe(header);
    return () => observer.disconnect();
  }, [compact]);
  useEffect(() => {
    if (compact || busy) return;
    const key = (event: KeyboardEvent) => {
      if (
        event.key === "Escape" &&
        !event.defaultPrevented &&
        !event.isComposing &&
        !document.querySelector(
          '[role="dialog"],[role="listbox"],.db-extra[open]',
        )
      ) {
        close();
        opener.current?.focus({ preventScroll: true });
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [compact, busy, close, opener]);
  const total = Number(row.totalAmount),
    paid = Number(row.paidAmount);
  const progress =
    total > 0 ? Math.min(100, Math.max(0, (paid / total) * 100)) : null;
  const index = rows.findIndex((r) => r.id === row.id);
  const Prev = isRtl ? ChevronRight : ChevronLeft;
  const Next = isRtl ? ChevronLeft : ChevronRight;
  const content = (
    <>
      <div className="db-heading">
        {compact ? <Dialog.Title>{title}</Dialog.Title> : <h2>{title}</h2>}
        <button
          type="button"
          aria-label={copy(
            "الحساب السابق",
            "Previous account",
            "هەژماری پێشوو",
          )}
          disabled={index <= 0}
          onClick={() => switchTo(rows[index - 1].id)}
        >
          <Prev size={17} />
        </button>
        <button
          type="button"
          aria-label={copy("الحساب التالي", "Next account", "هەژماری دواتر")}
          disabled={index >= rows.length - 1}
          onClick={() => switchTo(rows[index + 1].id)}
        >
          <Next size={17} />
        </button>
        <button
          type="button"
          aria-label={copy(
            "إغلاق التفاصيل",
            "Close details",
            "داخستنی وردەکاری",
          )}
          onClick={() => {
            close();
            if (!compact) opener.current?.focus({ preventScroll: true });
          }}
        >
          <X size={20} />
        </button>
      </div>
      <div className="db-detail" key={row.id}>
        <div className="db-hero" aria-live="polite">
          <div>
            <bdi dir="auto">{row.customerName}</bdi>
            <Status row={row} />
          </div>
          <DebtDueStatus row={row} today={today} />
          <span>{copy("المتبقي", "Outstanding", "ماوە")}</span>
          <Balance row={row} actions={a} />
        </div>
        <div className="db-pair">
          <span>
            {copy("إجمالي الدين", "Total debt", "کۆی قەرز")}
            <bdi dir="ltr">{a.format(row.totalAmount, row.currency)}</bdi>
          </span>
          <span>
            {normalizeDebtDirection(row.direction) === "payable"
              ? copy("المدفوع", "Paid", "دراو")
              : copy("المحصّل", "Collected", "وەرگیراو")}
            <bdi dir="ltr">{a.format(row.paidAmount, row.currency)}</bdi>
          </span>
        </div>
        {progress !== null && (
          <div className="db-meter">
            <progress
              aria-label={copy(
                "نسبة السداد",
                "Settlement progress",
                "ڕێژەی دانەوە",
              )}
              value={progress}
              max="100"
            />
            <bdi dir="ltr">{progress.toFixed(0)}%</bdi>
          </div>
        )}
        <h3>{copy("آخر الحركات", "Latest movements", "دوا جووڵەکان")}</h3>
        <Recent row={row} format={a.format} />
        <div className="db-reference">
          <bdi dir="ltr">{row.id}</bdi>
          {row.customerPhone && <bdi dir="ltr">{row.customerPhone}</bdi>}
          {row.description && <bdi dir="auto">{row.description}</bdi>}
        </div>
      </div>
      <div className="db-panel-actions">
        <Quick row={row} actions={a} panel />
      </div>
    </>
  );
  const props = {
    id: "db-inspector",
    className: "db-panel",
    "data-tone": tone(row),
    dir: isRtl ? ("rtl" as const) : ("ltr" as const),
  };
  if (!compact)
    return (
      <div {...props} role="region" aria-label={title} ref={panel}>
        {content}
      </div>
    );
  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="db-shade" />
        <Dialog.Content
          {...props}
          ref={panel}
          aria-describedby={undefined}
          onCloseAutoFocus={(e) => {
            e.preventDefault();
            opener.current?.focus({ preventScroll: true });
          }}
        >
          {content}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
