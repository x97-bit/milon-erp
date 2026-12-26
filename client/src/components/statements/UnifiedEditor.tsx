import { useEffect, useRef, useState } from "react";
import { trpc } from "@/lib/trpc";
import { usePermissions } from "@/hooks/usePermissions";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
import { normalizeNewCustomerPhone } from "@shared/customerDirectory";
import type { PartyRole, UnifiedHit } from "@shared/unified";
import { words, type Lang } from "./words";
import "./UnifiedEditor.css";

type Props = { id?: string; onOpen: (id: string) => void };
type Source = {
  sourceKey: string;
  name: string;
  code: string;
  owner: string | null;
};
type Text = ReturnType<typeof words>;
type Context = { t: Text; onOpen: Props["onOpen"] };
const labels = (t: Text): Record<PartyRole, string> => ({
  customer: t("زبون", "Customer", "کڕیار"),
  supplier: t("مورد", "Supplier", "دابینکەر"),
  delivery: t("شركة توصيل", "Delivery company", "کۆمپانیای گەیاندن"),
  employee: t("موظف", "Employee", "فەرمانبەر"),
});
const queryOptions = { retry: false, refetchOnMount: "always" as const };

/** Mounting a different identity resets all selections and confirmation state. */
export function UnifiedEditor({ id, onOpen }: Props) {
  const { locale } = useWorkspaceLanguage();
  const lang: Lang = locale === "en" || locale === "ckb" ? locale : "ar";
  const t = words(lang);
  const permission = usePermissions();
  const cap = trpc.unified.capabilities.useQuery(undefined, {
    ...queryOptions,
    enabled: permission.permissions.accountingView,
  });
  if (
    permission.isLoading ||
    (permission.permissions.accountingView && cap.isLoading)
  )
    return (
      <p role="status">
        {t("جارٍ التحقق من الصلاحيات…", "Checking access…", "پشکنینی دەسەڵات…")}
      </p>
    );
  if (
    !permission.permissions.accountingView ||
    permission.isError ||
    cap.isError ||
    !cap.data?.enabled
  )
    return (
      <p role="alert">
        {t(
          "الحسابات الموحدة غير متاحة أو لا تملك صلاحية الوصول.",
          "Unified accounts are unavailable or access is denied.",
          "هەژمارە یەکگرتووەکان بەردەست نین یان دەسەڵاتت نییە."
        )}
      </p>
    );
  const write = cap.data.write && permission.permissions.accountingManage;
  return (
    <section
      className="ue-editor"
      dir={lang === "en" ? "ltr" : "rtl"}
      lang={lang}
    >
      {id ? (
        <Roles
          key={id}
          id={id}
          t={t}
          onOpen={onOpen}
          write={write}
          roles={cap.data.roles}
        />
      ) : write ? (
        <Identity t={t} onOpen={onOpen} />
      ) : (
        <p role="status">
          {t(
            "لا تملك صلاحية إنشاء حساب.",
            "You cannot create accounts.",
            "دەسەڵاتی دروستکردنی هەژمارت نییە."
          )}
        </p>
      )}
    </section>
  );
}

function Identity({ t, onOpen }: Context) {
  const utils = trpc.useUtils();
  const create = trpc.partyDirectory.create.useMutation({ retry: false });
  const [kind, setKind] = useState<"person" | "company">("person");
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [secondaryPhone, setSecondaryPhone] = useState("");
  const [email, setEmail] = useState("");
  const [category, setCategory] = useState("");
  const [address, setAddress] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [review, setReview] = useState<{
    version: string;
    items: { id: string; name: string; code: string; archived: boolean }[];
  } | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const lock = useRef(false);
  const request = useRef("");
  function changed() {
    setReview(null);
    setConfirmed(false);
    setError("");
    request.current = "";
  }
  async function save() {
    if (lock.current || create.isPending) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      const normalized = normalizeNewCustomerPhone(phone);
      const secondary = normalizeNewCustomerPhone(secondaryPhone);
      if (normalized == null || secondary == null) {
        setError(
          t(
            "أدخل رقماً عراقياً صحيحاً أو اترك الهاتف فارغاً.",
            "Enter a valid Iraqi number or leave the phone blank.",
            "ژمارەی عێراقی دروست بنووسە یان بەتاڵی بهێڵە."
          )
        );
        return;
      }
      const found = await utils.partyDirectory.check.fetch(
        {
          name: name.trim(),
          phone: normalized,
          ...(secondary ? { secondaryPhone: secondary } : {}),
        },
        { staleTime: 0, retry: false }
      );
      if (
        found.items.length &&
        (!confirmed || review?.version !== found.version)
      ) {
        setReview(found);
        setConfirmed(false);
        return;
      }
      const payload = {
        kind,
        name: name.trim(),
        phone: normalized,
        category: category.trim(),
        address: address.trim(),
        note: note.trim(),
        ...(secondary ? { secondaryPhone: secondary } : {}),
        ...(email.trim() ? { email: email.trim() } : {}),
        requestId: (request.current ||= crypto.randomUUID()),
        review: found.items.length ? found.version : undefined,
      };
      const saved = await create.mutateAsync(payload);
      // Invalidates both unified reads and the published, legacy directories/reports.
      await Promise.allSettled([
        utils.invalidate(undefined, {
          predicate: query => {
            const path = query.queryKey[0];
            return (
              Array.isArray(path) &&
              [
                "unified",
                "partyBrowse",
                "partyDirectory",
                "customerDirectory",
                "suppliers",
                "delivery",
                "statementDirectory",
              ].includes(String(path[0]))
            );
          },
        }),
      ]);
      onOpen(saved.id);
    } catch {
      setReview(null);
      setConfirmed(false);
      setError(
        t(
          "تعذّر تأكيد الحفظ. ابحث في الدليل قبل إعادة المحاولة؛ لا تفترض إنشاء حساب جديد.",
          "Save was not confirmed. Check the directory before retrying; do not assume a new account was created.",
          "پاشەکەوت پشتڕاست نەکراوە. پێش هەوڵدانەوە پێڕست بپشکنە."
        )
      );
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return (
    <form
      className="ue-form"
      aria-busy={busy}
      onSubmit={e => {
        e.preventDefault();
        void save();
      }}
    >
      <h3>
        {t("إنشاء حساب مركزي", "New central account", "هەژماری ناوەندی نوێ")}
      </h3>
      <fieldset disabled={busy || create.isPending} onChange={changed}>
        <legend>
          {t(
            "الهوية وبيانات الاتصال",
            "Identity and contact details",
            "ناسنامە و زانیاری پەیوەندی"
          )}
        </legend>
        <label>
          {t("نوع الحساب", "Account type", "جۆری هەژمار")}
          <select
            value={kind}
            onChange={e => setKind(e.target.value as typeof kind)}
          >
            <option value="person">{t("شخص", "Person", "کەس")}</option>
            <option value="company">{t("شركة", "Company", "کۆمپانیا")}</option>
          </select>
        </label>
        <label>
          {t("الاسم", "Name", "ناو")}
          <input
            required
            maxLength={160}
            value={name}
            autoComplete="off"
            onChange={e => setName(e.target.value)}
          />
        </label>
        <label>
          {t("التصنيف", "Category", "پۆل")}
          <input
            required
            maxLength={64}
            value={category}
            onChange={e => setCategory(e.target.value)}
          />
        </label>
        <label>
          {t("الهاتف · اختياري", "Phone · optional", "ژمارە · ئارەزوومەندانە")}
          <input
            type="tel"
            dir="ltr"
            autoComplete="tel"
            maxLength={32}
            value={phone}
            onChange={e => setPhone(e.target.value)}
          />
        </label>
        <label>
          {t(
            "هاتف إضافي · اختياري",
            "Secondary phone · optional",
            "ژمارەی دووەم · ئارەزوومەندانە"
          )}
          <input
            type="tel"
            dir="ltr"
            autoComplete="off"
            maxLength={32}
            value={secondaryPhone}
            onChange={e => setSecondaryPhone(e.target.value)}
          />
        </label>
        <label>
          {t(
            "البريد الإلكتروني · اختياري",
            "Email · optional",
            "ئیمەیڵ · ئارەزوومەندانە"
          )}
          <input
            type="email"
            dir="ltr"
            autoComplete="email"
            maxLength={254}
            value={email}
            onChange={e => setEmail(e.target.value)}
          />
        </label>
        <label>
          {t("العنوان", "Address", "ناونیشان")}
          <input
            maxLength={255}
            value={address}
            onChange={e => setAddress(e.target.value)}
          />
        </label>
        <label>
          {t("ملاحظات", "Notes", "تێبینی")}
          <textarea
            maxLength={500}
            rows={3}
            value={note}
            onChange={e => setNote(e.target.value)}
          />
        </label>
      </fieldset>
      <p className="ue-help">
        {t(
          "إنشاء هوية فقط دون دين أو حركة مالية. بعد الحفظ يمكنك ربط الصفات. الموظفون من خلال الموارد البشرية فقط.",
          "Creates an identity only, without debt or financial posting. Link roles after saving. Employee creation remains in HR.",
          "تەنیا ناسنامە دروست دەکات، بێ قەرز یان مامەڵەی دارایی. دوای پاشەکەوت سیفەتەکان ببەستەوە. فەرمانبەر تەنیا لە بەشی کارمەندان."
        )}
      </p>
      {review && (
        <div className="ue-notice" role="status">
          <strong>
            {t(
              "حسابات متشابهة: راجع الهوية أولاً",
              "Similar accounts: review the identity first",
              "هەژماری هاوشێوە: سەرەتا ناسنامە بپشکنە"
            )}
          </strong>
          <ul className="ue-list">
            {review.items.map(item => (
              <li key={item.id}>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => onOpen(item.id)}
                >
                  <span dir="auto">{item.name}</span> · <bdi>{item.code}</bdi>
                  {item.archived && (
                    <span> · {t("مؤرشف", "Archived", "ئەرشیفکراو")}</span>
                  )}
                  <span>
                    {" "}
                    — {t("فتح الموجود", "Open existing", "کردنەوەی هەبوو")}
                  </span>
                </button>
              </li>
            ))}
          </ul>
          <label className="ue-check">
            <input
              type="checkbox"
              checked={confirmed}
              disabled={busy}
              onChange={e => setConfirmed(e.target.checked)}
            />
            {t(
              "راجعت النتائج وأؤكد أنه طرف مختلف، دون دمج تلقائي.",
              "I reviewed the results and confirm a distinct party. No automatic merge.",
              "ئەنجامەکانم پشکنیوە و کەسێکی جیاوازە. یەکخستنی خۆکار نییە."
            )}
          </label>
        </div>
      )}
      {error && (
        <p className="ue-notice" role="alert">
          {error}
        </p>
      )}
      <button
        className="ue-primary"
        type="submit"
        disabled={
          busy ||
          create.isPending ||
          !name.trim() ||
          !category.trim() ||
          (!!review && !confirmed)
        }
      >
        {busy
          ? t(
              "جارٍ التحقق والحفظ…",
              "Checking and saving…",
              "پشکنین و پاشەکەوت…"
            )
          : review
            ? t(
                "تأكيد وإنشاء طرف مختلف",
                "Confirm and create distinct party",
                "پشتڕاستکردنەوە و دروستکردنی کەسی جیاواز"
              )
            : t(
                "مراجعة وإنشاء الحساب",
                "Review and create account",
                "پشکنین و دروستکردنی هەژمار"
              )}
      </button>
    </form>
  );
}

type Action =
  | { kind: "link"; source: Source }
  | { kind: "unlink"; link: UnifiedHit["links"][number] }
  | { kind: "new"; role: Exclude<PartyRole, "employee"> };
function Roles({
  id,
  t,
  onOpen,
  write,
  roles,
}: Context & { id: string; write: boolean; roles: PartyRole[] }) {
  const utils = trpc.useUtils();
  const party = trpc.unified.byId.useQuery({ id }, queryOptions);
  const [chosenRole, setRole] = useState<PartyRole | "">("");
  const [q, setQ] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [action, setAction] = useState<Action | null>(null);
  const [busy, setBusy] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const lock = useRef(false);
  const request = useRef<{ key: string; id: string } | null>(null);
  const names = labels(t);
  const p = party.data;
  const writable = write && !!p && p.id === id && !party.isError && !uncertain;
  const canRole = (role: PartyRole) =>
    writable &&
    roles.includes(role) &&
    (role !== "delivery" || p?.kind === "company");
  const available = roles.filter(
    role => canRole(role) && !p?.links.some(link => link.role === role)
  );
  const role = available.includes(chosenRole as PartyRole)
    ? (chosenRole as PartyRole)
    : available[0];
  useEffect(() => {
    const timer = setTimeout(() => setSearch(q.trim()), 240);
    return () => clearTimeout(timer);
  }, [q]);
  const sources = trpc.unified.sources.useQuery(
    { role: role ?? "customer", q: search, page, limit: 10 },
    { ...queryOptions, enabled: !!role && writable && !busy }
  );
  const link = trpc.partyDirectory.link.useMutation({ retry: false });
  const unlink = trpc.partyDirectory.unlink.useMutation({ retry: false });
  const add = trpc.unified.addRole.useMutation({ retry: false });
  const pending = busy || link.isPending || unlink.isPending || add.isPending;
  const searching = q.trim() !== search || sources.isFetching;

  useEffect(() => {
    setAction(null);
  }, [p?.id, p?.version, write]);

  async function refresh() {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setAction(null);
    try {
      await Promise.allSettled([
        utils.invalidate(undefined, {
          predicate: query => {
            const path = query.queryKey[0];
            return (
              Array.isArray(path) &&
              [
                "unified",
                "partyBrowse",
                "partyDirectory",
                "customerDirectory",
                "suppliers",
                "delivery",
                "statementDirectory",
              ].includes(String(path[0]))
            );
          },
        }),
      ]);
      const result = await party.refetch();
      setUncertain(result.isError || result.data?.id !== id);
      if (!result.isError && result.data?.id === id) setError("");
    } catch {
      setUncertain(true);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  async function apply() {
    if (
      lock.current ||
      pending ||
      !p ||
      !action ||
      party.isFetching ||
      !writable
    )
      return;
    const op = action;
    const targetRole =
      op.kind === "link"
        ? (op.source.sourceKey.split(":")[0] as PartyRole)
        : op.kind === "unlink"
          ? op.link.role
          : op.role;
    if (!canRole(targetRole)) return;
    if (
      op.kind === "link" &&
      (op.source.owner !== null ||
        role !== targetRole ||
        searching ||
        !sources.data?.items.some(
          item => item.sourceKey === op.source.sourceKey && item.owner === null
        ))
    )
      return;
    if (op.kind !== "unlink" && p.links.some(item => item.role === targetRole))
      return;
    lock.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    let succeeded = false;
    try {
      const base = { id, version: p.version, confirmed: true as const };
      if (op.kind === "link") {
        await link.mutateAsync({
          ...base,
          sourceKey: op.source.sourceKey,
          expectedName: op.source.name,
        });
      } else if (op.kind === "unlink") {
        await unlink.mutateAsync({ ...base, sourceKey: op.link.sourceKey });
      } else {
        const key = `${id}:${p.version}:${op.role}`;
        if (request.current?.key !== key)
          request.current = { key, id: crypto.randomUUID() };
        await add.mutateAsync({
          ...base,
          role: op.role,
          requestId: request.current.id,
        });
      }
      succeeded = true;
      request.current = null;
      setNotice(
        t(
          "تم تحديث ارتباط الصفة دون نقل أي معاملات.",
          "Role updated without transferring transactions.",
          "سیفەت نوێکرایەوە بێ گواستنەوەی مامەڵەکان."
        )
      );
    } catch {
      setError(
        op.kind === "new"
          ? t(
              "لم يُؤكد إنشاء الصفة. قد يوجد ملف مشابه: ابحث أدناه واربط الملف الموجود بدلاً من تكراره، ثم حدّث الحساب.",
              "Role creation was not confirmed. A similar profile may exist: search below and link it instead of duplicating it, then refresh the account.",
              "دروستکردنی سیفەت پشتڕاست نەکراوە. ڕەنگە پڕۆفایلی هاوشێوە هەبێت؛ بگەڕێ و هەبووەکە ببەستەوە، پاشان نوێی بکەرەوە."
            )
          : t(
              "تعذّر تأكيد التحديث. ربما تغيّر الحساب أو أصبح الملف مرتبطاً؛ حدّث الحساب وراجع الربط قبل المحاولة.",
              "Update not confirmed. The account may have changed or the profile may be linked; refresh and review before retrying.",
              "گۆڕانکاری پشتڕاست نەکراوە. هەژمار نوێ بکەرەوە و بەستەرەکان بپشکنە."
            )
      );
    } finally {
      setAction(null);
      try {
        await Promise.allSettled([
          utils.invalidate(undefined, {
            predicate: query => {
              const path = query.queryKey[0];
              return (
                Array.isArray(path) &&
                [
                  "unified",
                  "partyBrowse",
                  "partyDirectory",
                  "customerDirectory",
                  "suppliers",
                  "delivery",
                  "statementDirectory",
                ].includes(String(path[0]))
              );
            },
          }),
        ]);
        const result = await party.refetch();
        setUncertain(result.isError || result.data?.id !== id);
        if (succeeded) {
          setQ("");
          setSearch("");
          setPage(1);
        }
      } catch {
        setUncertain(true);
      } finally {
        lock.current = false;
        setBusy(false);
      }
    }
  }
  if (party.isError || (p && p.id !== id))
    return (
      <div role="alert">
        <p>
          {t(
            "تعذّر التحقق من الحساب.",
            "Account identity could not be verified.",
            "ناسنامەی هەژمار پشتڕاست نەکراوە."
          )}
        </p>
        <button type="button" disabled={pending} onClick={() => void refresh()}>
          {t("إعادة التحميل", "Reload", "بارکردنەوە")}
        </button>
      </div>
    );
  if (!p)
    return (
      <p role="status">
        {t("جارٍ تحميل الحساب…", "Loading account…", "بارکردنی هەژمار…")}
      </p>
    );
  return (
    <div className="ue-form" aria-busy={pending}>
      <header className="ue-row">
        <h3>
          <span dir="auto">{p.name}</span> · <bdi>{p.code}</bdi>
        </h3>
        <button
          type="button"
          disabled={pending || party.isFetching}
          onClick={() => void refresh()}
        >
          {t("تحديث الحساب", "Refresh account", "نوێکردنەوەی هەژمار")}
        </button>
      </header>
      <p className="ue-help">
        {t(
          "الربط يجمع عرض الصفات فقط؛ لا يدمج الأرصدة ولا ينقل المعاملات. إنشاء الموظفين وصلاحيات دخولهم يبقى في الموارد البشرية.",
          "Linking combines role displays only; it neither merges balances nor transfers transactions. Employee creation and access remain in HR.",
          "بەستنەوە تەنیا سیفەتەکان پێکەوە پیشان دەدات؛ باڵانس یەک ناخات و مامەڵە ناگوازێتەوە. دروستکردنی فەرمانبەر و دەسەڵاتی چوونەژوورەوە لە بەشی کارمەندان دەمێنێتەوە."
        )}
      </p>
      {!write && (
        <p role="status">
          {t(
            "عرض فقط: لا تملك صلاحية التعديل.",
            "Read only: editing is not permitted.",
            "تەنیا بینین: دەسەڵاتی دەستکاریت نییە."
          )}
        </p>
      )}
      {uncertain && (
        <p className="ue-notice" role="alert">
          {t(
            "حدّث الحساب قبل إجراء أي تعديل آخر.",
            "Refresh the account before another change.",
            "پێش گۆڕانکارییەکی تر هەژمار نوێ بکەرەوە."
          )}
        </p>
      )}
      {error && (
        <p className="ue-notice" role="alert">
          {error}
        </p>
      )}
      {notice && <p role="status">{notice}</p>}
      <fieldset disabled={pending || party.isFetching || uncertain}>
        <legend>
          {t("الصفات المرتبطة", "Linked roles", "سیفەتە بەستراوەکان")}
        </legend>
        {!p.links.length && (
          <p>
            {t(
              "لا توجد صفات مرتبطة بعد.",
              "No roles linked yet.",
              "هێشتا سیفەت نەبەستراوەتەوە."
            )}
          </p>
        )}
        <ul className="ue-list">
          {p.links.map(item => (
            <li key={item.sourceKey} className="ue-row">
              <span>
                {names[item.role]} · <span dir="auto">{item.name}</span>
              </span>
              {canRole(item.role) && (
                <button
                  type="button"
                  onClick={() => {
                    setAction({ kind: "unlink", link: item });
                    setNotice("");
                  }}
                >
                  {t("فصل الصفة", "Unlink role", "جیاکردنەوەی سیفەت")}
                </button>
              )}
            </li>
          ))}
        </ul>
      </fieldset>
      {write && p.kind !== "company" && roles.includes("delivery") && (
        <p className="ue-help">
          {t(
            "صفة التوصيل متاحة للشركات فقط.",
            "Delivery roles are available to companies only.",
            "سیفەتی گەیاندن تەنیا بۆ کۆمپانیاکانە."
          )}
        </p>
      )}
      {!!role && (
        <fieldset disabled={pending || party.isFetching || uncertain}>
          <legend>
            {t(
              "إضافة أو ربط صفة",
              "Add or link a role",
              "زیادکردن یان بەستنی سیفەت"
            )}
          </legend>
          <label>
            {t("الصفة", "Role", "سیفەت")}
            <select
              value={role}
              onChange={e => {
                setRole(e.target.value as PartyRole);
                setAction(null);
                setQ("");
                setSearch("");
                setPage(1);
                setNotice("");
              }}
            >
              {available.map(item => (
                <option key={item} value={item}>
                  {names[item]}
                </option>
              ))}
            </select>
          </label>
          <label>
            {t(
              "البحث عن ملف موجود",
              "Search existing profiles",
              "گەڕان بۆ پڕۆفایلی هەبوو"
            )}
            <input
              type="search"
              maxLength={100}
              value={q}
              onChange={e => {
                setQ(e.target.value);
                setPage(1);
                setAction(null);
              }}
            />
          </label>
          {searching && (
            <p role="status">{t("جارٍ البحث…", "Searching…", "گەڕان…")}</p>
          )}
          {!searching && sources.isError && (
            <p role="alert">
              {t(
                "تعذّر البحث. حدّث الحساب وأعد المحاولة.",
                "Search failed. Refresh the account and try again.",
                "گەڕان سەرکەوتوو نەبوو. هەژمار نوێ بکەرەوە."
              )}
            </p>
          )}
          {!searching && !sources.isError && sources.data && (
            <>
              {!sources.data.items.length && (
                <p>
                  {t(
                    "لا توجد نتائج. يمكنك تغيير البحث.",
                    "No results. Try a different search.",
                    "ئەنجام نییە. گەڕان بگۆڕە."
                  )}
                </p>
              )}
              <ul className="ue-list">
                {sources.data.items.map(item => (
                  <li key={item.sourceKey} className="ue-result">
                    <span dir="auto">
                      {item.name} · <bdi>{item.code}</bdi>
                    </span>
                    {item.owner ? (
                      <div className="ue-row">
                        <small>
                          {item.owner === id
                            ? t(
                                "مرتبط بهذا الحساب",
                                "Already linked here",
                                "لێرە بەستراوەتەوە"
                              )
                            : t(
                                "مرتبط بحساب آخر؛ لا يمكن نقله هنا",
                                "Owned by another account; cannot be reassigned here",
                                "بە هەژمارێکی تر بەستراوەتەوە؛ ناگوازرێتەوە"
                              )}
                        </small>
                        <button
                          type="button"
                          onClick={() => onOpen(item.owner!)}
                        >
                          {t("فتح الحساب", "Open account", "کردنەوەی هەژمار")}
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        aria-pressed={
                          action?.kind === "link" &&
                          action.source.sourceKey === item.sourceKey
                        }
                        onClick={() =>
                          setAction({ kind: "link", source: item })
                        }
                      >
                        {t(
                          "اختيار للربط",
                          "Select to link",
                          "هەڵبژاردن بۆ بەستنەوە"
                        )}
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </>
          )}
          <nav
            className="ue-row"
            aria-label={t(
              "صفحات نتائج البحث",
              "Search result pages",
              "پەڕەکانی ئەنجامی گەڕان"
            )}
          >
            <button
              type="button"
              disabled={page <= 1 || searching}
              onClick={() => {
                setPage(v => v - 1);
                setAction(null);
              }}
            >
              {t("السابق", "Previous", "پێشوو")}
            </button>
            <span>
              {t("الصفحة", "Page", "پەڕە")} <bdi>{page}</bdi>
            </span>
            <button
              type="button"
              disabled={!sources.data?.more || searching || sources.isError}
              onClick={() => {
                setPage(v => v + 1);
                setAction(null);
              }}
            >
              {t("التالي", "Next", "دواتر")}
            </button>
          </nav>
          {role !== "employee" && (
            <button
              type="button"
              onClick={() => setAction({ kind: "new", role })}
            >
              {t(
                "إنشاء ملف جديد لهذه الصفة",
                "Create a new profile for this role",
                "دروستکردنی پڕۆفایلی نوێ بۆ ئەم سیفەتە"
              )}
            </button>
          )}
          {role === "employee" && (
            <p className="ue-help">
              {t(
                "يمكن ربط موظف موجود فقط. لإنشاء موظف، استخدم الموارد البشرية.",
                "Only existing employees may be linked. Create employees through HR.",
                "تەنیا فەرمانبەری هەبوو دەبەسترێتەوە. بۆ دروستکردن بەشی کارمەندان بەکاربهێنە."
              )}
            </p>
          )}
        </fieldset>
      )}
      {action && (
        <div className="ue-notice">
          <strong>
            {action.kind === "link"
              ? t(
                  "تأكيد ربط الملف",
                  "Confirm profile link",
                  "پشتڕاستکردنەوەی بەستن"
                )
              : action.kind === "unlink"
                ? t(
                    "تأكيد فصل الصفة",
                    "Confirm unlink",
                    "پشتڕاستکردنەوەی جیاکردنەوە"
                  )
                : t(
                    "تأكيد إنشاء صفة جديدة",
                    "Confirm new role",
                    "پشتڕاستکردنەوەی سیفەتی نوێ"
                  )}
          </strong>
          <p dir="auto">
            {p.name} ·{" "}
            {action.kind === "link"
              ? action.source.name
              : action.kind === "unlink"
                ? action.link.name
                : names[action.role]}
          </p>
          <p>
            {action.kind === "link"
              ? t(
                  "أؤكد أن الملف والحساب للطرف نفسه. لن تُنقل المعاملات أو الأرصدة.",
                  "I confirm the profile and account belong to the same party. No transactions or balances will be transferred.",
                  "پشتڕاست دەکەمەوە پڕۆفایل و هەژمار بۆ هەمان کەسن. مامەڵە و باڵانس ناگوازرێنەوە."
                )
              : action.kind === "unlink"
                ? t(
                    "فصل العرض فقط؛ يبقى الملف الأصلي وتاريخه وأرصدته دون حذف.",
                    "Unlink the display only; the original profile, history and balances remain.",
                    "تەنیا پیشاندان جیا دەکرێتەوە؛ پڕۆفایلی سەرەکی و مێژوو و باڵانسەکان دەمێننەوە."
                  )
                : t(
                    "راجعت الملفات الموجودة وأريد ملفاً جديداً من هوية هذا الحساب. سيُرفض الإنشاء إذا وُجد ملف مشابه؛ ابحث عنه واربطه بدلاً من تكراره.",
                    "I reviewed existing profiles and want a new profile from this identity. Similar existing profiles will block creation; search and link them instead.",
                    "پڕۆفایلە هەبووەکانم پشکنیوە و پڕۆفایلی نوێم دەوێت. ئەگەر هاوشێوە هەبێت دروستکردن ڕەت دەکرێتەوە؛ بگەڕێ و هەبووەکە ببەستەوە."
                  )}
          </p>
          <div className="ue-row">
            <button
              type="button"
              className="ue-primary"
              disabled={
                pending ||
                party.isFetching ||
                !writable ||
                (action.kind === "link" && (searching || sources.isError))
              }
              onClick={() => void apply()}
            >
              {pending
                ? t("جارٍ الحفظ…", "Saving…", "پاشەکەوت…")
                : t("تأكيد", "Confirm", "پشتڕاستکردنەوە")}
            </button>
            <button
              type="button"
              disabled={pending}
              onClick={() => setAction(null)}
            >
              {t("إلغاء", "Cancel", "هەڵوەشاندنەوە")}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
