import { useDisplayCopy } from "@/lib/displayCopy";
import { createPortal } from "react-dom";
import * as React from "react";
import { useEffect, useRef, useState } from "react";
import { customerDirectoryCreateSchema, customerPhoneKey } from "@shared/customerDirectory";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
import {
  customerDirectory,
  type PosCustomerProfile,
} from "./customerDirectoryContract";

type Props = {
  countAnchor?: HTMLElement | null;
  name: string;
  phone: string;
  selected: PosCustomerProfile | null;
  onSelect: (profile: PosCustomerProfile) => void;
  onClear: () => void;
  disabled?: boolean;
  required?: boolean;
};

export function PosCustomerProfileLabel({
  profile,
  compact = false,
}: {
  profile: PosCustomerProfile;
  compact?: boolean;
}) {
  const { text } = useWorkspaceLanguage();
  return (
    <span className="block space-y-1" data-testid="pos-customer-profile-label">
      <span className="block" dir="auto">
        {profile.name}
      </span>
      <span className="block text-base font-normal">
        {text("الرمز:", "Code:")}{" "}
        <bdi className="num break-all" dir="ltr">
          {profile.publicCode}
        </bdi>
      </span>
      <span className="block text-base font-normal">
        {profile.phone ? (
          <bdi dir="ltr">
            {compact ? `•••• ${profile.phone.slice(-4)}` : profile.phone}
          </bdi>
        ) : (
          text("بدون هاتف", "No phone")
        )}
      </span>
      {profile.note ? (
        <span className="block text-base font-normal" dir="auto">
          {text("ملاحظة هذا الملف:", "This profile’s note:")}{" "}
          {compact && profile.note.length > 80
            ? `${profile.note.slice(0, 80)}…`
            : profile.note}
        </span>
      ) : null}
    </span>
  );
}

/** No inference: only a current result click or a successful explicit create selects an ID. */
export function LegacyPosCustomerPicker({
  countAnchor,
  name,
  phone,
  selected,
  onSelect,
  onClear,
  disabled = false,
  required = false,
}: Props) {
  const uiCopy = useDisplayCopy();
  const { text, isRtl } = useWorkspaceLanguage();
  const [search, setSearch] = useState("");
  const [searchExpanded, setSearchExpanded] = useState(false);
  const [offset, setOffset] = useState(0);
  const searchText = search.trim() || name.trim();
  const [debouncedSearch, setDebouncedSearch] = useState(searchText);
  const [debouncedName, setDebouncedName] = useState(name.trim());
  const [creating, setCreating] = useState(false);
  const [showCreate, setShowCreate] = useState(false);
  const [note, setNote] = useState("");
  const [createError, setCreateError] = useState(false);
  const busy = useRef(false);
  const mounted = useRef(true);
  const identityVersion = useRef(0);
  const latest = useRef({ name, phone, searchText, offset });
  if (latest.current.name !== name || latest.current.phone !== phone)
    identityVersion.current += 1;
  latest.current = { name, phone, searchText, offset };
  const createAttempt = useRef<{
    fingerprint: string;
    requestId: string;
  } | null>(null);
  const [active, setActive] = useState(-1);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    setOffset(0);
    setActive(-1);
    const timer = window.setTimeout(() => setDebouncedSearch(searchText), 200);
    return () => window.clearTimeout(timer);
  }, [searchText]);
  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedName(name.trim()), 200);
    setCreateError(false);
    return () => window.clearTimeout(timer);
  }, [name, phone]);

  const api = customerDirectory!; // Mounted only behind the availability gate.
  const results = api.search.useQuery(
    offset ? { query: debouncedSearch, offset } : { query: debouncedSearch },
    {
      enabled: Boolean(debouncedSearch),
      placeholderData: undefined,
      staleTime: 0, gcTime: 0, refetchOnWindowFocus: true, refetchOnReconnect: true,
    },
  );
  // This count is always for the invoice name, never for a phone/code search.
  const exact = api.search.useQuery(
    { query: debouncedName },
    {
      enabled: Boolean(debouncedName),
      placeholderData: undefined,
      staleTime: 0, gcTime: 0, refetchOnWindowFocus: true, refetchOnReconnect: true,
    },
  );
  const create = api.create.useMutation();
  const fresh = Boolean(
    searchText &&
    debouncedSearch === searchText &&
    !results.isLoading &&
    !results.isFetching &&
    !results.isError &&
    !results.isPlaceholderData &&
    results.data,
  );
  const exactLoading =
    Boolean(name.trim()) &&
    (debouncedName !== name.trim() ||
      exact.isLoading ||
      exact.isFetching ||
      exact.isPlaceholderData);
  const exactFailed = !exactLoading && exact.isError;
  const items = fresh ? results.data!.items : [];
  const countKnown =
    Boolean(name.trim()) &&
    !exactLoading &&
    !exactFailed &&
    Boolean(exact.data);
  const count = countKnown ? exact.data!.exactNameCount : null;
  const blocked = disabled || creating;
  const nameValid = customerDirectoryCreateSchema.shape.name.safeParse(name).success;
  const phoneValid = customerDirectoryCreateSchema.shape.phone.safeParse(phone).success;

  const choose = (profile: PosCustomerProfile) => {
    // Also guard an event from a detached/stale row and a queued keyboard event.
    if (
      blocked ||
      busy.current ||
      !fresh ||
      latest.current.searchText !== debouncedSearch ||
      latest.current.offset !== offset ||
      !items.some((item) => item.id === profile.id)
    )
      return;
    onSelect(profile);
    setSearch("");
    setShowCreate(false);
    setActive(-1);
    setCreateError(false);
  };
  const confirmCreate = async () => {
    if (disabled || busy.current || !nameValid || !phoneValid || !countKnown || exactLoading)
      return;
    const input = {
      name: name.trim(),
      phone: phone.trim() || undefined,
      note: note.trim() || undefined,
    };
    const fingerprint = JSON.stringify(input);
    if (createAttempt.current?.fingerprint !== fingerprint)
      createAttempt.current = { fingerprint, requestId: crypto.randomUUID() };
    const version = identityVersion.current;
    busy.current = true;
    setCreating(true);
    setCreateError(false);
    try {
      const profile = await create.mutateAsync({
        ...input,
        requestId: createAttempt.current.requestId,
      });
      if (
        !mounted.current ||
        version !== identityVersion.current ||
        latest.current.name !== name ||
        latest.current.phone !== phone
      )
        return;
      onSelect(profile);
      setShowCreate(false);
      setSearch("");
      setNote("");
      createAttempt.current = null;
      if (debouncedSearch !== debouncedName || offset > 0) void results.refetch();
      void exact.refetch();
    } catch {
      if (mounted.current && version === identityVersion.current)
        setCreateError(true);
    } finally {
      busy.current = false;
      if (mounted.current) setCreating(false);
    }
  };

  const countBadge = <>
      <p
        className="hint"
        id="pos-customer-count-live"
        role="status"
        aria-live="polite"
        data-testid="pos-customer-exact-count"
      >
        {!name.trim()
          ? text(
              "اكتب اسم الفاتورة لفحص تطابق الاسم.",
              "Enter the invoice name to check exact names.",
            )
          : exactLoading
            ? text(
                "جارٍ فحص عدد الملفات بنفس اسم الفاتورة…",
                "Checking customers with this name…",
              )
            : exactFailed || !countKnown
              ? text(
                  "تعذر فحص عدد الملفات بنفس الاسم؛ العدد غير معروف.",
                  "Could not check customers with this name; count unknown.",
                )
              : text(
                  uiCopy`عدد الزبائن بهذا الاسم: ${count}`,
                  `Customers with this name: ${count}`,
                )}
      </p>
    {countAnchor && name.trim() && <button type="button" className="btn" onClick={() => {
      const first = document.querySelector<HTMLElement>('[data-testid="pos-customer-result"]') ?? document.querySelector<HTMLElement>('[data-testid="pos-customer-create"]');
      first?.focus();
    }}>{text("عرض ملفات الزبائن", "Show customer profiles")}</button>}
  </>;

  return (
    <section
      className="pearl-03-account-picker milon-v8-panel space-y-2 w-full"
      dir={isRtl ? "rtl" : "ltr"}
      aria-labelledby="pos-customer-picker-title"
      data-testid="pos-customer-picker"
    >
      <h3 id="pos-customer-picker-title" className="font-bold">
        {text("ملف الزبون المحفوظ", "Saved customer profile")}
        {required ? <span className="req"> *</span> : null}
      </h3>
      <p className="hint" id="pos-customer-picker-help">
        {required
          ? text(
              "اختر ملفاً أو أنشئه صراحةً للبيع بالأجل أو الجزئي.",
              "Choose or add a customer for credit or partial sales.",
            )
          : text(
              "الملف اختياري للبيع النقدي؛ يمكن البيع لضيف.",
              "A profile is optional for cash sales; guest checkout is allowed.",
            )}{" "}
        {text(
          "تحقق من الرمز؛ قد يكون الهاتف مشتركاً.",
          "Check the code; phones may be shared.",
        )}
      </p>
      {countAnchor ? createPortal(countBadge, countAnchor) : countBadge}
      {exactFailed ? (
        <button
          type="button"
          className="btn"
          disabled={blocked}
          onClick={() => void exact.refetch()}
        >
          {text("إعادة فحص الاسم", "Retry name check")}
        </button>
      ) : null}
      {selected ? (
        <div
          className="rounded-lg bg-muted px-3 py-2"
          data-testid="pos-selected-customer"
        >
          <strong>
            {text(
              "الملف المختار لهذه الفاتورة:",
              "Selected profile for this invoice:",
            )}
          </strong>
          <PosCustomerProfileLabel profile={selected} />
          <button
            type="button"
            className="btn mt-2"
            disabled={blocked}
            onClick={onClear}
          >
            {text("إلغاء اختيار الملف", "Clear profile selection")}
          </button>
        </div>
      ) : null}
      <button
        type="button"
        className="btn"
        disabled={blocked}
        aria-expanded={searchExpanded}
        onClick={() => {
          setSearchExpanded((value) => !value);
          setSearch("");
        }}
      >
        {text("بحث بالهاتف أو الرمز", "Search by phone or code")}
      </button>
      {searchExpanded ? (
        <div className="space-y-2">
          <label htmlFor="pos-customer-search" className="block font-bold">
            {text(
              "بحث بالاسم أو الهاتف أو الرمز",
              "Search by name, phone or code",
            )}
          </label>
          <input
            data-testid="pos-customer-search"
            id="pos-customer-search"
            dir="auto"
            className="w-full"
            value={search}
            placeholder={
              name || text("ابحث عن ملف محفوظ", "Find a saved profile")
            }
            autoComplete="off"
            maxLength={120}
            disabled={blocked}
            aria-describedby="pos-customer-picker-help"
            aria-controls="pos-customer-results"
            onChange={(event) => {
              setSearch(event.target.value);
              setOffset(0);
              setActive(-1);
            }}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.preventDefault();
                setSearch("");
                setActive(-1);
              }
              if (
                (event.key === "ArrowDown" || event.key === "ArrowUp") &&
                items.length
              ) {
                event.preventDefault();
                setActive((index) =>
                  event.key === "ArrowDown"
                    ? (index + 1) % items.length
                    : index <= 0
                      ? items.length - 1
                      : index - 1,
                );
              }
              if (event.key === "Enter" && active >= 0 && items[active]) {
                event.preventDefault();
                choose(items[active]);
              }
            }}
          />
        </div>
      ) : null}
      <div
        id="pos-customer-results"
        className="space-y-2 max-h-64 overflow-y-auto"
        aria-label={text("نتائج ملفات الزبائن", "Customer profile results")}
      >
        {!searchText ? (
          <p className="hint">
            {text(
              "اكتب للبحث؛ لا يوجد ملف مختار تلقائياً.",
              "Type to search; no profile is selected automatically.",
            )}
          </p>
        ) : results.isError && debouncedSearch === searchText ? (
          <p role="alert" className="t-red">
            {text("تعذر البحث عن الملفات.", "Could not search profiles.")}{" "}
            <button
              type="button"
              className="btn"
              disabled={blocked}
              onClick={() => void results.refetch()}
            >
              {text("إعادة البحث", "Retry search")}
            </button>
          </p>
        ) : !fresh ? (
          <p role="status" className="hint">
            {text(
              "جارٍ البحث… انتظر النتائج الحالية قبل الاختيار.",
              "Searching… wait for current results before choosing.",
            )}
          </p>
        ) : !items.length ? (
          <p className="hint">
            {text(
              "لا توجد ملفات مطابقة لهذا البحث؛ لم يُنشأ ملف.",
              "No profiles match this search; no profile was created.",
            )}
          </p>
        ) : (
          items.map((profile, index) => (
            <button
              key={profile.id}
              data-testid="pos-customer-result"
              data-customer-code={profile.publicCode}
              style={{ display: "block", textAlign: "start" }}
              type="button"
              className={`btn block w-full h-auto p-3 ${active === index ? "bg-muted" : ""}`}
              disabled={blocked}
              aria-pressed={selected?.id === profile.id}
              onClick={() => choose(profile)}
            >
              <PosCustomerProfileLabel profile={profile} compact />
              {profile.phone &&
              items.filter(
                (item) =>
                  customerPhoneKey(item.phone || "") ===
                  customerPhoneKey(profile.phone || ""),
              ).length > 1 ? (
                <span className="block hint">
                  {text(
                    "هاتف مشترك — تحقق من الرمز",
                    "Shared phone — check the code",
                  )}
                </span>
              ) : null}
            </button>
          ))
        )}
      </div>
      {fresh && (offset > 0 || results.data!.hasMore) ? (
        <div className="flex flex-wrap gap-2">
          {offset > 0 ? (
            <button
              type="button"
              className="btn"
              disabled={blocked}
              onClick={() => {
                setOffset(0);
                setActive(-1);
              }}
            >
              {text("أول النتائج", "First results")}
            </button>
          ) : null}
          {results.data!.hasMore && items.length > 0 && offset < 100_000 ? (
            <button
              type="button"
              className="btn"
              disabled={blocked}
              onClick={() => {
                setOffset((value) => Math.min(100_000, value + items.length));
                setActive(-1);
              }}
            >
              {text("نتائج إضافية", "More results")}
            </button>
          ) : null}
        </div>
      ) : null}
      {!showCreate ? (
        <button
          type="button"
          className="btn"
          data-testid="pos-customer-create"
          disabled={blocked || !name.trim()}
          onClick={() => {
            setShowCreate(true);
            setCreateError(false);
          }}
        >
          {text("إضافة زبون جديد", "Add new customer")}
        </button>
      ) : (
        <div
          className="rounded-lg border border-border p-3 space-y-2"
          data-testid="pos-customer-create-review"
        >
          <p className="hint">
            {text(
              "سيُنشأ ملف مستقل حتى لو تشابه الاسم أو الهاتف. تحقق من النتائج والعدد أعلاه أولاً.",
              "Add a separate customer. Check the name count and results above first.",
            )}
          </p>
          <p dir="auto">
            {name.trim()}{" "}
            {phone.trim() ? <bdi dir="ltr">· {phone.trim()}</bdi> : null}
          </p>
          {!nameValid || !phoneValid ? (
            <p role="alert" className="t-red" data-testid="pos-customer-create-validation">
              {!nameValid
                ? text(
                    "عدّل اسم الزبون في الفاتورة إلى اسم واضح لا يتجاوز 255 حرفاً قبل حفظ الملف.",
                    "Edit the invoice customer name to a clear name of 255 characters or fewer before saving the profile.",
                  )
                : text(
                    "عدّل هاتف الزبون في الفاتورة إلى 20 حرفاً أو أقل، أو اتركه فارغاً لأنه اختياري، ثم احفظ الملف.",
                    "Edit the invoice customer phone to 20 characters or fewer, or clear this optional field, then save the profile.",
                  )}
            </p>
          ) : null}
          <label className="block" htmlFor="pos-customer-note">
            {text(
              "ملاحظة للملف الجديد فقط (اختيارية)",
              "Note for the new profile only (optional)",
            )}
          </label>
          <textarea
            id="pos-customer-note"
            dir="auto"
            className="w-full rounded-md border border-border bg-background p-2"
            maxLength={500}
            value={note}
            disabled={blocked}
            onChange={(event) => {
              setNote(event.target.value);
              setCreateError(false);
            }}
          />
          {createError ? (
            <p role="alert" className="t-red">
              {text(
                "لم يتأكد إنشاء الملف. أعد المحاولة بنفس الطلب؛ لا تنشئ نسخة أخرى عند انقطاع الاتصال.",
                "Profile creation was not confirmed. Retry the same request; do not create another copy after a connection failure.",
              )}
            </p>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className="btn pearl-primary"
              data-testid="pos-customer-create-confirm"
              disabled={blocked || !nameValid || !phoneValid || !countKnown || exactLoading}
              onClick={() => void confirmCreate()}
            >
              {creating
                ? text("جارٍ إنشاء الملف…", "Creating profile…")
                : createError
                  ? text("إعادة محاولة الحفظ", "Retry save")
                  : text("حفظ واختيار الزبون", "Save and select customer")}
            </button>
            <button
              type="button"
              className="btn"
              disabled={blocked}
              onClick={() => setShowCreate(false)}
            >
              {text("إلغاء الإنشاء", "Cancel creation")}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
