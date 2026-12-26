import { UseAccountAsCustomer, type PendingAccount } from "./UseAccountAsCustomer";
import { Spinner } from "@/components/ui/spinner";
import { useIsMobile } from "@/hooks/useMobile";
import * as React from "react";
import { useEffect, useId, useRef, useState } from "react";
import { Search, Plus, UserPlus, X, ChevronRight } from "lucide-react";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { trpc } from "@/lib/trpc";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
import { customerDirectoryCreateSchema, customerCreatePrefill, customerNameKey, customerPhoneKey, normalizeNewCustomerPhone, type CustomerDirectoryScope, type CustomerDirectoryDetail } from "@shared/customerDirectory";
import { customerDirectory, type PosCustomerProfile } from "./customerDirectoryContract";
import { LegacyPosCustomerPicker } from "./LegacyPosCustomerPicker";
import "./customerPicker.css";
export { PosCustomerProfileLabel } from "./LegacyPosCustomerPicker";

type Props = {
  countAnchor?: HTMLElement | null;
  name: string;
  phone: string;
  selected: PosCustomerProfile | null;
  onSelect: (profile: PosCustomerProfile) => void;
  onClear: () => void;
  disabled?: boolean;
  required?: boolean;
  optionalForCash?: boolean;
  inputRef?: React.RefObject<HTMLInputElement | null>;
  scope?: CustomerDirectoryScope;
  onOpenChange?: (open: boolean) => void;
  onDirtyChange?: (dirty: boolean) => void;
  legacy?: boolean;
};

/** Keep the old sales UI intact until the workflow is explicitly enabled. */
export function PosCustomerPicker(props: Props) {
  return props.legacy ? <LegacyPosCustomerPicker {...props} /> : <CustomerCombobox {...props} />;
}

function Suggestion({ profile }: { profile: PosCustomerProfile }) {
  const { text } = useWorkspaceLanguage();
  return <><span className="xm-customer-result-name" dir="auto">{profile.name}</span><span className="xm-customer-result-meta"><bdi dir="ltr">{profile.publicCode}</bdi><span>{profile.phone ? <bdi dir="ltr">•••• {profile.phone.slice(-4)}</bdi> : text("بدون هاتف", "No phone")}</span></span></>;
}

function CustomerCombobox({ name, phone, selected, onSelect, onClear, disabled = false, required = false, optionalForCash = false, inputRef, scope = "sale", onOpenChange, onDirtyChange }: Props) {
  const { text, isRtl } = useWorkspaceLanguage();
  const compactSearch = useIsMobile() && scope === "sale";
  const searchHint = text("ابحث بالاسم أو الهاتف أو الرمز", "Search name, phone or code");
  const localRef = useRef<HTMLInputElement>(null);
  const control = inputRef || localRef;
  const id = useId();
  const [query, setQuery] = useState(name);
  const [debounced, setDebounced] = useState(query.trim());
  const [offset, setOffset] = useState(0);
  const [unlinkedOffset, setUnlinkedOffset] = useState(0);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [creating, setCreating] = useState(false);
  const [account, setAccount] = useState<PendingAccount | null>(null);
  const inDialog = creating || !!account;
  useEffect(() => { setAccount(null); }, [name, phone, scope, selected?.id, disabled]);
  const identity = useRef({ name, phone, generation: 0 });
  if (identity.current.name !== name || identity.current.phone !== phone) identity.current = { name, phone, generation: identity.current.generation + 1 };
  const creationGeneration = useRef(0);
  const currentFresh = useRef(false);
  const latest = useRef({ query: query.trim(), offset, unlinkedOffset, scope, inDialog, disabled, selectedId: selected?.id });
  latest.current = { query: query.trim(), offset, unlinkedOffset, scope, inDialog, disabled, selectedId: selected?.id };
  const callbacks = useRef({ onOpenChange, onDirtyChange });
  callbacks.current = { onOpenChange, onDirtyChange };
  useEffect(() => {
    setOffset(0); setUnlinkedOffset(0); setActive(-1);
    const timer = window.setTimeout(() => setDebounced(query.trim()), 200);
    return () => window.clearTimeout(timer);
  }, [query, scope]);
  useEffect(() => { setQuery(name); setActive(-1); }, [name]);
  useEffect(() => {
    callbacks.current.onOpenChange?.(inDialog);
    return () => callbacks.current.onOpenChange?.(false);
  }, [inDialog]);
  useEffect(() => { callbacks.current.onDirtyChange?.(Boolean(query.trim()) || creating); }, [query, creating]);
  useEffect(() => () => callbacks.current.onDirtyChange?.(false), []);
  useEffect(() => {
    if (scope !== "sale") return;
    const search = () => { if (!latest.current.disabled && !inDialog) { setOpen(true); control.current?.focus(); } };
    const create = () => { if (!latest.current.disabled && !inDialog) { creationGeneration.current = identity.current.generation; setOpen(false); setCreating(true); } };
    window.addEventListener("xm:customer-search", search);
    window.addEventListener("xm:customer-create", create);
    return () => { window.removeEventListener("xm:customer-search", search); window.removeEventListener("xm:customer-create", create); };
  }, [scope, inDialog, control]);
  const result = customerDirectory.search.useQuery({ query: debounced, ...(offset ? { offset } : {}), ...(unlinkedOffset ? { unlinkedOffset } : {}), scope }, {
    enabled: Boolean(debounced) && !disabled, placeholderData: undefined, staleTime: 0, gcTime: 0,
    refetchOnWindowFocus: true, refetchOnReconnect: true,
  });
  const fresh = Boolean(!disabled && !inDialog && !selected && query.trim() && query.trim() === debounced && !result.isLoading && !result.isFetching && !result.isError && !result.isPlaceholderData && result.data);
  currentFresh.current = fresh;
  const candidates = fresh ? result.data!.unlinked ?? [] : [];
  const items = fresh ? result.data!.items : [];
  const isCurrent = () => fresh && currentFresh.current && !latest.current.disabled && !latest.current.inDialog && !latest.current.selectedId && latest.current.query === debounced && latest.current.offset === offset && latest.current.unlinkedOffset === unlinkedOffset && latest.current.scope === scope;
  const page = (kind: "customer" | "unlinked", next: number) => {
    if (!isCurrent()) return;
    currentFresh.current = false;
    if (kind === "customer") setOffset(next); else setUnlinkedOffset(next);
    setActive(-1);
  };
  const choose = (profile: PosCustomerProfile) => {
    if (!isCurrent() || !items.some(row => row.id === profile.id)) return;
    setOpen(false); setActive(-1); onSelect(profile); control.current?.focus();
  };
  const openCreate = () => { creationGeneration.current = identity.current.generation; setOpen(false); setCreating(true); };
  return <section className="xm-customer-picker" dir={isRtl ? "rtl" : "ltr"} data-testid="pos-customer-picker">
    <div className="xm-customer-heading"><label htmlFor={id}>{optionalForCash && !required ? text("الزبون — اختياري للبيع النقدي", "Customer — optional for cash sales") : text("الزبون", "Customer")}{required && <span className="xm-customer-required"> *</span>}</label>{scope === "sale" && <kbd>F3</kbd>}</div>
    {selected ? <div className="xm-customer-inline" data-testid="pos-selected-customer"><div><Suggestion profile={selected} /></div><button type="button" disabled={disabled} onClick={() => { onClear(); setQuery(""); setOpen(true); control.current?.focus(); }}>{text("تغيير", "Change")}</button></div> : <div className="xm-customer-control"><Search size={scope === "sale" ? 20 : 18} aria-hidden="true" /><input id={id} ref={control} role="combobox" aria-autocomplete="list" aria-expanded={open} aria-controls={`${id}-results`} aria-activedescendant={open && active >= 0 && items[active] ? `${id}-option-${active}` : undefined} aria-required={required} aria-describedby={`${id}-help`} autoComplete="off" dir="auto" maxLength={255} data-testid="pos-customer-search" title={searchHint} placeholder={compactSearch ? text("بحث", "Search") : searchHint} disabled={disabled || inDialog} value={query}
      onFocus={() => setOpen(true)} onBlur={e => { if (!e.relatedTarget?.closest(".xm-customer-dropdown")) setOpen(false); }}
      onChange={event => { currentFresh.current = false; setQuery(event.target.value); setOffset(0); setUnlinkedOffset(0); setActive(-1); setOpen(true); }}
      onKeyDown={event => {
        if (event.nativeEvent.isComposing || event.keyCode === 229) return;
        if (event.key === "Enter") { event.preventDefault(); event.stopPropagation(); if (open && active >= 0 && items[active]) choose(items[active]); }
        if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); setOpen(false); setActive(-1); }
        if (event.key === "ArrowDown" || event.key === "ArrowUp") { event.preventDefault(); setOpen(true); if (items.length) setActive(index => event.key === "ArrowDown" ? (index + 1) % items.length : index <= 0 ? items.length - 1 : index - 1); }
      }} />
      <button type="button" disabled={disabled || inDialog} data-testid="pos-customer-create" aria-label={text("إضافة زبون جديد", "Add new customer")} title={scope === "sale" ? text("إضافة زبون جديد · F6", "Add new customer · F6") : text("إضافة زبون جديد", "Add new customer")} onClick={openCreate}>
        {scope === "sale" ? <><Plus size={20} aria-hidden="true" />{text("زبون جديد", "New customer")}</> : <UserPlus size={18} />}
      </button>
    </div>}
    <p id={`${id}-help`} className="xm-customer-hint">{required ? text("اختر ملفاً محفوظاً لهذا الحساب. لا يتم الاختيار تلقائياً.", "Select a saved profile for this account. No automatic selection.") : text("ضيف بدون اسم · أو اختر ملفاً محفوظاً", "Walk-in guest · or choose a saved profile")}</p>
    {open && !selected && <div className="xm-customer-dropdown" onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false); }} onMouseDown={event => event.preventDefault()}>
      <div role="status" aria-live="polite" className="xm-customer-status">
        {!query.trim() ? (compactSearch ? searchHint : text("اكتب للبحث عن زبون", "Type to find a customer")) : result.isError && debounced === query.trim() ? <>{text("تعذر البحث. النتائج غير معروفة.", "Search failed. Results are unknown.")} <button type="button" disabled={disabled} onClick={() => void result.refetch()}>{text("إعادة المحاولة", "Retry")}</button></> : !fresh ? <><Spinner size={16} />{text("جارٍ البحث…", "Searching…")}</> : !items.length && candidates.length ? text("حساب موجود بلا ملف زبون", "Account without a customer profile") : !items.length ? text("لا يوجد تطابق لهذا البحث", "No match for this search") : text("تحقق من الرمز ثم اختر الزبون", "Check the code, then select the customer")}
        {fresh && result.data!.exactNameCount > 1 && <span data-testid="pos-customer-exact-count">{text("ملفات بنفس الاسم:", "Profiles with this name:")} {result.data!.exactNameCount}</span>}
      </div>
      <div id={`${id}-results`} role="listbox" aria-label={text("نتائج الزبائن", "Customer results")} className="xm-customer-results">{items.map((profile, index) => <button key={profile.id} id={`${id}-option-${index}`} role="option" aria-selected={active === index} tabIndex={-1} type="button" data-testid="pos-customer-result" disabled={disabled} className={`xm-customer-result ${active === index ? "is-active" : ""}`} onMouseMove={() => setActive(index)} onClick={() => choose(profile)}><Suggestion profile={profile} /></button>)}</div>
      {!!candidates.length && <div className="xm-customer-results" style={{ maxHeight: "min(140px, 20dvh)" }}>
        {candidates.map(card => <button type="button" key={card.id} className="xm-customer-result" disabled={disabled || inDialog}
          onClick={() => {
            if (!isCurrent()) return;
            creationGeneration.current = identity.current.generation;
            setActive(-1); setOpen(false); setAccount(card);
          }}>
          <span className="xm-customer-result-name" dir="auto">{card.name} · <bdi dir="ltr">{card.code}</bdi></span>
          <span className="xm-customer-result-meta">{text("استخدام الحساب كزبون", "Use account as customer")}</span>
        </button>)}
      </div>}
      {fresh && (offset > 0 || result.data!.hasMore) && <div className="xm-customer-pagination">{offset > 0 && <button type="button" disabled={disabled} onClick={() => page("customer", 0)}>{text("أول النتائج", "First results")}</button>}{result.data!.hasMore && items.length > 0 && offset + items.length <= 100000 && <button type="button" disabled={disabled} onClick={() => page("customer", offset + items.length)}>{text("نتائج إضافية", "More results")}<ChevronRight size={14} /></button>}</div>}
      {fresh && (unlinkedOffset > 0 || result.data!.unlinkedHasMore) && <div className="xm-customer-pagination">{unlinkedOffset > 0 && <button type="button" disabled={disabled} onClick={() => page("unlinked", 0)}>{text("أول الحسابات", "First accounts")}</button>}{result.data!.unlinkedHasMore && candidates.length > 0 && unlinkedOffset + candidates.length <= 100000 && <button type="button" disabled={disabled} onClick={() => page("unlinked", unlinkedOffset + candidates.length)}>{text("حسابات إضافية", "More accounts")}<ChevronRight size={14} /></button>}</div>}
      {fresh && <button type="button" className="xm-customer-add" disabled={disabled} onClick={openCreate}><UserPlus size={16} />{text("إضافة زبون جديد", "Add new customer")}{scope === "sale" && <kbd>F6</kbd>}</button>}
    </div>}
    {account && !disabled && !selected && <UseAccountAsCustomer card={account} close={() => setAccount(null)} select={profile => {
      if (identity.current.generation !== creationGeneration.current || latest.current.disabled || latest.current.selectedId) return;
      setAccount(null); setOpen(false); setQuery(profile.name); onSelect(profile);
    }} />}
    {creating && <CustomerProfilePanel initial={{ ...customerCreatePrefill(query), ...(phone ? { phone } : {}) }} scope={scope} returnFocusRef={control} disabled={disabled} onClose={() => setCreating(false)} onSaved={profile => { if (identity.current.generation !== creationGeneration.current || latest.current.disabled) return; setCreating(false); setQuery(profile.name); onSelect(profile); }} onDirtyChange={onDirtyChange} />}
  </section>;
}

/** Detail carries the owner edit decision; never derive authorization from frontend roles. */
export function CustomerProfileEditor({ profile, onClose, onSaved }: { profile: PosCustomerProfile; onClose: () => void; onSaved: (profile: PosCustomerProfile) => void }) {
  const { text, isRtl } = useWorkspaceLanguage();
  const detail = customerDirectory.detail.useQuery({ id: profile.id }, { staleTime: 0, gcTime: 0, refetchOnWindowFocus: true });
  if (detail.isLoading || detail.isFetching || detail.isError || !detail.data || !detail.data.canEdit) return <Dialog open onOpenChange={open => { if (!open) onClose(); }}><DialogContent className="milon-pos-dialog xm-customer-sheet" dir={isRtl ? "rtl" : "ltr"} showCloseButton={false} aria-describedby={undefined}><header><DialogTitle>{text("تعديل ملف الزبون", "Edit customer profile")}</DialogTitle><button type="button" onClick={onClose} aria-label={text("إغلاق", "Close")}><X size={20} /></button></header><div className="xm-customer-sheet-body"><p role={detail.isError ? "alert" : "status"}>{detail.isLoading || detail.isFetching ? text("جارٍ تحميل الملف…", "Loading profile…") : detail.isError ? text("تعذر تحميل الملف. لم يتغير شيء.", "Could not load the profile. Nothing changed.") : text("تعديل الملف مخصص لمالك المتجر", "Only the store owner can edit this profile")}</p>{detail.isError && <button type="button" onClick={() => void detail.refetch()}>{text("إعادة المحاولة", "Retry")}</button>}</div></DialogContent></Dialog>;
  return <CustomerProfilePanel key={profile.id} initial={{ name: detail.data.name, phone: detail.data.phone || "", note: detail.data.note || "" }} editing={detail.data} onClose={onClose} onSaved={onSaved} />;
}

type PanelProps = {
  initial: { name: string; phone: string; note?: string };
  editing?: CustomerDirectoryDetail;
  scope?: CustomerDirectoryScope;
  returnFocusRef?: React.RefObject<HTMLInputElement | null>;
  disabled?: boolean;
  onClose: () => void;
  onSaved: (profile: PosCustomerProfile) => void;
  onDirtyChange?: (dirty: boolean) => void;
};
type IdentityReview = { version: string; items: { id: string; publicCode: string; name: string; last4: string | null }[] };
function CustomerProfilePanel({ initial, editing, scope = "sale", returnFocusRef, disabled = false, onClose, onSaved, onDirtyChange }: PanelProps) {
  const { text, isRtl } = useWorkspaceLanguage();
  const [draft, setDraft] = useState(initial);
  const [phoneQuery, setPhoneQuery] = useState(initial.phone);
  const [phoneOffset, setPhoneOffset] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [reading, setReading] = useState(false);
  const [reviewRequired, setReviewRequired] = useState(false);
  const [review, setReview] = useState<IdentityReview | null>(null);
  const [verifiedSeparate, setVerifiedSeparate] = useState(false);
  const busy = useRef(false);
  const mounted = useRef(true);
  const generation = useRef(0);
  const attempt = useRef<{ fingerprint: string; requestId: string } | null>(null);
  const initialFocus = useRef<HTMLInputElement>(null);
  const id = useId();
  const callbacks = useRef({ onSaved, onDirtyChange }); callbacks.current = { onSaved, onDirtyChange };
  const utils = trpc.useUtils();
  const latest = useRef({ disabled, scope, editingId: editing?.id }); latest.current = { disabled, scope, editingId: editing?.id };
  const current = (version: number) => mounted.current && generation.current === version && !latest.current.disabled && latest.current.scope === scope && latest.current.editingId === editing?.id;
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; callbacks.current.onDirtyChange?.(false); }; }, []);
  useEffect(() => {
    setPhoneOffset(0);
    const timer = window.setTimeout(() => setPhoneQuery(draft.phone), 200);
    return () => window.clearTimeout(timer);
  }, [draft.phone]);
  useEffect(() => { callbacks.current.onDirtyChange?.(JSON.stringify(draft) !== JSON.stringify(initial)); }, [draft, initial]);
  const exact = customerDirectory.exactPhone.useQuery({ phone: phoneQuery, scope, ...(phoneOffset ? { offset: phoneOffset } : {}) }, { enabled: Boolean(customerPhoneKey(phoneQuery)), staleTime: 0, gcTime: 0, placeholderData: undefined });
  const create = customerDirectory.create.useMutation();
  const update = customerDirectory.update.useMutation();
  const normalized = normalizeNewCustomerPhone(draft.phone);
  const historicalUnchanged = Boolean(editing && draft.phone === (editing.phone || ""));
  const identityChanged = !editing || customerNameKey(draft.name) !== customerNameKey(editing.name) ||
    customerPhoneKey(draft.phone) !== customerPhoneKey(editing.phone || "");
  const nameValid = customerDirectoryCreateSchema.shape.name.safeParse(draft.name).success;
  const phoneValid = historicalUnchanged || normalized !== null;
  const phoneKnown = !draft.phone.trim() || Boolean(phoneQuery === draft.phone && !exact.isLoading && !exact.isFetching && !exact.isError && !exact.isPlaceholderData && exact.data);
  const duplicateItems = phoneKnown ? (exact.data?.items || []).filter(profile => profile.id !== editing?.id) : [];
  const duplicateCount = phoneKnown ? Math.max(0, (exact.data?.total || 0) - (exact.data?.items.some(profile => profile.id === editing?.id) ? 1 : 0)) : 0;
  const blocked = disabled || saving || reading;
  const phoneReady = editing ? phoneKnown || (historicalUnchanged && !customerPhoneKey(draft.phone)) : phoneKnown;
  const canSave = !blocked && nameValid && phoneValid && phoneReady && (!identityChanged || (reviewRequired ? Boolean(review && (!review.items.length || verifiedSeparate)) : !duplicateCount));
  const change = (field: "name" | "phone" | "note", value: string) => { generation.current++; setDraft(previous => ({ ...previous, [field]: value })); setError(null); setReview(null); setReviewRequired(false); setVerifiedSeparate(false); };
  const readReview = async (payload: { name: string; phone: string | undefined }, version: number, confirmedVisible = false) => {
    setReviewRequired(true); setReview(null); setVerifiedSeparate(false);
    try {
      const result = await utils.customerDirectory.identityReview.fetch({ name: payload.name, phone: payload.phone, scope, ...(editing ? { id: editing.id } : {}) }, { staleTime: 0, gcTime: 0, retry: false });
      if (current(version)) {
        // A cashier may explicitly confirm the complete visible phone list once.
        // Never carry that decision across a new name match, page or server refusal.
        const sameVisible = confirmedVisible && !editing && !phoneOffset && !exact.data?.hasMore &&
          duplicateItems.length === duplicateCount && duplicateCount === result.items.length &&
          result.items.every(row => duplicateItems.some(item => item.id === row.id && item.name === row.name &&
            item.publicCode === row.publicCode && item.phone?.slice(-4) === row.last4));
        setReview({ version: result.version, items: result.items.slice(0, 50) });
        setVerifiedSeparate(Boolean(sameVisible && result.items.length));
        setError(null);
      }
    } catch {
      if (current(version)) setError(text("تعذر تحميل الملفات المطابقة. احتفظنا بالمسودة؛ أعد فحص الملفات قبل المتابعة.", "Could not load matching profiles. Your draft is retained; retry the review before continuing."));
    }
  };
  const retryReview = async (confirmedVisible = false) => {
    if (blocked || busy.current || (!reviewRequired && !duplicateCount) || !nameValid || !phoneValid) return;
    busy.current = true; setReading(true); setError(null);
    try { await readReview({ name: customerDirectoryCreateSchema.shape.name.parse(draft.name), phone: historicalUnchanged ? draft.phone : normalized || undefined }, generation.current, confirmedVisible); }
    finally { busy.current = false; if (mounted.current) setReading(false); }
  };
  const chooseReviewed = async (row: IdentityReview["items"][number]) => {
    if (editing || row.id.startsWith("party:") || blocked || busy.current || !review?.items.includes(row)) return;
    const version = generation.current;
    busy.current = true; setReading(true); setError(null); setVerifiedSeparate(false);
    try {
      const result = await utils.customerDirectory.search.fetch({ query: row.publicCode, scope }, { staleTime: 0, gcTime: 0, retry: false });
      if (!current(version)) return;
      const profile = result.items.find(profile => profile.id === row.id);
      if (!profile || profile.publicCode !== row.publicCode || profile.name !== row.name || (customerPhoneKey(profile.phone || "")?.slice(-4) ?? null) !== row.last4) throw new Error("Identity changed");
      callbacks.current.onSaved(profile);
    } catch {
      if (current(version)) { setReview(null); setVerifiedSeparate(false); setError(text("تعذر تأكيد الملف المختار. لم يتم الاختيار؛ أعد فحص الملفات المطابقة.", "Could not verify the selected profile. Nothing was selected; refresh the matching profiles.")); }
    } finally { busy.current = false; if (mounted.current) setReading(false); }
  };
  const save = async () => {
    if (!canSave || busy.current) return;
    const parsedName = customerDirectoryCreateSchema.shape.name.parse(draft.name);
    const payload = { name: parsedName, phone: historicalUnchanged ? draft.phone : normalized || undefined, note: draft.note?.trim() || undefined };
    const fingerprint = JSON.stringify(payload);
    if (attempt.current?.fingerprint !== fingerprint) attempt.current = { fingerprint, requestId: crypto.randomUUID() };
    const version = generation.current;
    busy.current = true; setSaving(true); setError(null);
    try {
      const acknowledgement = review && review.items.length && verifiedSeparate ? { identityReviewVersion: review.version } : {};
      const saved = editing ? await update.mutateAsync({ ...payload, ...acknowledgement, id: editing.id, version: editing.version }) : await create.mutateAsync({ ...payload, ...acknowledgement, scope, requestId: attempt.current.requestId });
      if (!current(version)) return;
      attempt.current = null;
      void utils.customerDirectory.invalidate();
      if (utils.customerView) void utils.customerView.invalidate();
      void utils.accounting?.statements?.invalidate?.();
      callbacks.current.onSaved(saved);
    } catch (failure) {
      if (current(version)) {
        if ((failure as { data?: { code?: string }; message?: string }).data?.code === "PRECONDITION_FAILED" && (failure as { message?: string }).message === "IDENTITY_REVIEW_REQUIRED") {
          await readReview(payload, version);
          return;
        }
        const conflict = (failure as { data?: { code?: string } }).data?.code === "CONFLICT";
        setError(conflict ? text("تغير الملف على جهاز آخر. أغلق اللوحة وأعد فتحها لتحميل أحدث نسخة؛ مسودتك لم تُحفظ.", "This profile changed on another device. Close and reopen to load the latest version; your draft was not saved.") : text("لم يتأكد الحفظ. احتفظنا بالمسودة؛ أعد المحاولة بنفس الطلب.", "Save was not confirmed. Your draft is retained; retry the same request."));
      }
    } finally { busy.current = false; if (mounted.current) setSaving(false); }
  };
  return <Dialog open onOpenChange={open => { if (!open && !busy.current) onClose(); }}><DialogContent data-customer-scope={scope} className="milon-pos-dialog xm-customer-sheet" dir={isRtl ? "rtl" : "ltr"} showCloseButton={false} aria-describedby={`${id}-description`} onEscapeKeyDown={event => { if (busy.current) event.preventDefault(); }} onPointerDownOutside={event => { event.preventDefault(); }} onOpenAutoFocus={event => { event.preventDefault(); initialFocus.current?.focus(); }} onCloseAutoFocus={event => { if (returnFocusRef?.current) { event.preventDefault(); returnFocusRef.current.focus(); } }} data-testid="pos-customer-create-review">
    <header><div><span className="xm-customer-eyebrow">{text("ملف الزبون", "CUSTOMER PROFILE")}</span><DialogTitle>{editing ? text("تعديل بيانات الزبون", "Edit customer details") : text("إضافة زبون جديد", "Add new customer")}</DialogTitle></div><button type="button" disabled={blocked} onClick={onClose} aria-label={text("إغلاق", "Close")}><X size={20} /></button></header>
    <div className="xm-customer-sheet-body"><p className="xm-customer-hint" id={`${id}-description`}>{editing ? text("يتغير الملف فقط؛ تبقى بيانات الفواتير والحسابات السابقة محفوظة.", "Only the profile changes. Posted invoice and account snapshots stay intact.") : text("ملف مستقل برمز دائم. لا يتم دمج الأسماء أو أرقام الهواتف.", "A separate profile with a permanent code. Names and phones are never merged.")}</p>
      {editing && <p className="xm-customer-code"><bdi dir="ltr">{editing.publicCode}</bdi></p>}
      <label htmlFor={`${id}-name`}>{text("الاسم", "Name")} <span className="xm-customer-required">*</span></label><input id={`${id}-name`} ref={initialFocus} dir="auto" autoComplete="off" value={draft.name} disabled={blocked} maxLength={255} onChange={event => change("name", event.target.value)} />
      <label htmlFor={`${id}-phone`}>{text("الهاتف (اختياري)", "Phone (optional)")}</label><input id={`${id}-phone`} dir="ltr" inputMode="tel" autoComplete="off" value={draft.phone} disabled={blocked} maxLength={50} placeholder="07XXXXXXXXX" onChange={event => change("phone", event.target.value)} />
      {!nameValid || !phoneValid ? <p role="alert" className="xm-customer-error" data-testid="pos-customer-create-validation">{!nameValid ? text("أدخل اسماً واضحاً حتى 255 حرفاً.", "Enter a clear name of up to 255 characters.") : text("أدخل رقماً عراقياً: 07XXXXXXXXX أو +9647XXXXXXXXX، أو اتركه فارغاً.", "Enter an Iraqi mobile: 07XXXXXXXXX or +9647XXXXXXXXX, or leave it blank.")}</p> : null}
      {draft.phone.trim() && !phoneKnown && <p role={exact.isError ? "alert" : "status"} className="xm-customer-hint">{exact.isError ? <>{text("تعذر التحقق من الهاتف؛ لا نفترض عدم وجود تطابق.", "Could not check the phone; no-match is not assumed.")} <button type="button" disabled={blocked} onClick={() => void exact.refetch()}>{text("إعادة المحاولة", "Retry")}</button></> : text("جارٍ فحص الهاتف في المتجر…", "Checking this phone across the store…")}</p>}
      {identityChanged && duplicateCount > 0 && !reviewRequired && <div className="xm-customer-shared"><strong>{text("الهاتف مستخدم في ملفات أخرى", "This phone is used by other profiles")} · {duplicateCount}</strong><p>{text("اختر ملفاً موجوداً أو أكد حفظ ملف مستقل. لن نستبدل أي ملف.", "Select an existing profile or confirm a separate profile. Nothing will be overwritten.")}</p>{!editing && !reviewRequired && duplicateItems.map(profile => <button type="button" key={profile.id} className="xm-customer-result" disabled={blocked} onClick={() => { if (phoneKnown) onSaved(profile); }}><Suggestion profile={profile} /><span>{text("اختيار الملف الموجود", "Select existing profile")}</span></button>)}{!editing && exact.data?.hasMore && <button type="button" disabled={blocked || phoneOffset >= 100000} onClick={() => setPhoneOffset(value => Math.min(100000, value + duplicateItems.length))}>{text("ملفات إضافية بهذا الهاتف", "More profiles with this phone")}</button>}{!editing && !phoneOffset && !exact.data?.hasMore && duplicateItems.length === duplicateCount ? (
        <label className="xm-customer-checkbox"><input type="checkbox" checked={false} disabled={blocked || !nameValid || !phoneValid} onChange={() => void retryReview(true)} />{text("تحققت من أن هذا شخص آخر وأريد ملفاً مستقلاً بهذا الهاتف", "I verified this is a different person using the same phone")}</label>
      ) : <button type="button" disabled={blocked || !nameValid || !phoneValid} onClick={() => void retryReview()}>{text("مراجعة الملفات المطابقة", "Review matching profiles")}</button>}</div>}
      {reviewRequired && <section className="xm-customer-shared" aria-labelledby={`${id}-identity-review`} data-testid="pos-customer-identity-review"><strong id={`${id}-identity-review`}>{text("راجع الملفات المطابقة قبل الحفظ", "Review matching profiles before saving")}</strong><p role="status" aria-live="polite">{saving || reading ? text("جارٍ التحقق من الملفات…", "Checking profiles…") : text("تحقق من الاسم والرمز والهاتف المخفي. لا يتم اختيار أي ملف تلقائياً.", "Check the name, code and masked phone. No profile is selected automatically.")}</p>{review && !review.items.length && <p>{text("لم تعد هناك ملفات مطابقة. يمكنك إعادة الحفظ.", "There are no longer any matches. You can retry saving.")}</p>}{review && review.items.length > 0 && <><ul>{review.items.map(row => <li key={row.id}><span className="xm-customer-result"><span className="xm-customer-result-name" dir="auto">{row.name}</span><span className="xm-customer-result-meta"><bdi dir="ltr">{row.publicCode}</bdi><span>{row.last4 ? <bdi dir="ltr">•••• {row.last4}</bdi> : text("بدون هاتف", "No phone")}</span></span></span>{!editing && row.id.startsWith("party:") && <span>{text("حساب موجود. أغلق النموذج وابحث برمزه لاستخدامه كزبون.", "Existing account. Close this form and search by its code to use it as a customer.")}</span>}{!editing && !row.id.startsWith("party:") && <button type="button" className="xm-customer-result" disabled={blocked} onClick={() => void chooseReviewed(row)} aria-label={text(`اختيار الملف الموجود ${row.publicCode}`, `Select existing profile ${row.publicCode}`)}>{text("اختيار الملف الموجود", "Select existing profile")}</button>}</li>)}</ul><label className="xm-customer-checkbox"><input type="checkbox" checked={verifiedSeparate} disabled={blocked} onChange={event => setVerifiedSeparate(event.target.checked)} />{text("تحققت من أن هذا شخص آخر", "I verified this is a different person")}</label></>}{!review && !saving && <button type="button" disabled={blocked} onClick={() => void retryReview()}>{text("إعادة فحص الملفات المطابقة", "Retry identity review")}</button>}</section>}
      <details><summary>{text("تفاصيل إضافية", "Additional details")}</summary><label htmlFor="pos-customer-note">{text("ملاحظة الملف (اختيارية)", "Profile note (optional)")}</label><textarea id="pos-customer-note" dir="auto" rows={4} value={draft.note || ""} maxLength={500} disabled={blocked} onChange={event => change("note", event.target.value)} /><span className="xm-customer-hint">{draft.note?.length || 0}/500</span></details>
      {error && <p className="xm-customer-error" role="alert">{error}</p>}
    </div><footer><button type="button" disabled={blocked} onClick={onClose}>{text("إلغاء", "Cancel")}</button><button type="button" className="xm-customer-primary" data-testid="pos-customer-create-confirm" disabled={!canSave} onClick={() => void save()}>{saving ? <Spinner size={16} /> : null}{saving ? text("جارٍ الحفظ…", "Saving…") : error ? text("إعادة محاولة الحفظ", "Retry save") : editing ? text("حفظ التغييرات", "Save changes") : text("حفظ واختيار الزبون", "Save and select customer")}</button></footer>
  </DialogContent></Dialog>;
}
