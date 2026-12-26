import { useState, useRef } from "react";
import { trpc } from "@/lib/trpc";
import { usePermissions } from "@/hooks/usePermissions";
import { words, type Lang } from "./words";
import { customerNameKey, customerPhoneKey, normalizeNewCustomerPhone } from "@shared/customerDirectory";
import * as Dialog from "@radix-ui/react-dialog";
import { Plus, X } from "lucide-react";
export type Profile = {
  id: string;
  kind: string;
  name: string;
  phone: string | null;
  note: string | null;
  address: string | null;
  version: number;
  category: string;
};
type Props = { lang: Lang; profile?: Profile; done: (search: string, archived?: boolean) => void };
type Choice = "customer" | "supplier" | "person" | "company";
export function NewParty({ lang, done }: Props) {
  const { permissions: a } = usePermissions();
  const [open, set] = useState(false);
  const t = words(lang);
  if (
    !a.accountingManage &&
    !a.salesAdd &&
    !(a.suppliersManage && a.suppliersView && a.purchasesView)
  )
    return null;
  return (
    <Dialog.Root open={open} onOpenChange={set}>
      <Dialog.Trigger asChild>
        <button type="button" className="pc-primary">
          <Plus />
          {t("إنشاء حساب", "New account", "هەژماری نوێ")}
        </button>
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="sh-shade" />
        <Dialog.Content
          aria-describedby={undefined}
          className="sh-panel pc-modal"
          dir={lang === "en" ? "ltr" : "rtl"}
        >
          <div className="sh-cap">
            <Dialog.Title>
              {t("إنشاء حساب", "New account", "هەژماری نوێ")}
            </Dialog.Title>
            <Dialog.Close aria-label={t("إغلاق", "Close", "داخستن")}>
              <X />
            </Dialog.Close>
          </div>
          <PartyEditor
            lang={lang}
            done={(s, archived) => {
              set(false);
              done(s, archived);
            }}
          />
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
export function PartyEditor({ lang, profile, done }: Props) {
  const t = words(lang);
  const { permissions: a } = usePermissions();
  const utils = trpc.useUtils();
  const opts: Choice[] = [];
  if (!profile && a.salesAdd) opts.push("customer");
  if (!profile && a.suppliersManage && a.suppliersView && a.purchasesView)
    opts.push("supplier");
  if (a.accountingManage) opts.push("person", "company");
  const [choice, pick] = useState<Choice>((profile?.kind as Choice) || opts[0]);
  const [name, setName] = useState(profile?.name || ""),
    [phone, setPhone] = useState(profile?.phone || ""),
    [note, setNote] = useState(profile?.note || ""),
    [address, setAddress] = useState(profile?.address || ""),
    [category, setCategory] = useState(profile?.category || "");
  const [currency, setCurrency] = useState<"IQD" | "USD">("IQD");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const lock = useRef(false);
  const request = useRef("");
  const [ver, review] = useState<{
    token: string;
    matches: { name: string; code: string; archived?: boolean }[];
  } | null>(null);
  const customer = trpc.customerDirectory.create.useMutation({ retry: false });
  const supplier = trpc.suppliers.create.useMutation({ retry: false });
  const create = trpc.partyDirectory.create.useMutation({ retry: false });
  const edit = trpc.partyDirectory.edit.useMutation({ retry: false });
  const labels = {
    customer: t("زبون", "Customer", "کڕیار"),
    supplier: t("مورد", "Supplier", "دابینکەر"),
    person: t("شخص بلا ملف زبون", "Person without customer profile", "کەس بەبێ پەڕگەی کڕیار"),
    company: t("شركة بلا ملف زبون", "Company without customer profile", "کۆمپانیا بەبێ پەڕگەی کڕیار"),
  };
  const custom = choice === "company" || choice === "person";
  function clear() {
    review(null);
    setMessage("");
    request.current = "";
  }
  if (!opts.length) return null;
  async function save() {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setMessage("");
    try {
      if (
        phone.trim() &&
        choice !== "supplier" &&
        !normalizeNewCustomerPhone(phone)
      ) {
        setMessage(
          t(
            "أدخل رقم هاتف عراقي صحيح أو اتركه فارغاً",
            "Use an Iraqi number or leave blank",
            "ژمارەی عێراقی بنووسە یان بەتاڵی بهێڵە",
          ),
        );
        return;
      }
      const requestId = (request.current ||= crypto.randomUUID());
      const data = {
        name: name.trim(),
        phone: phone.trim(),
        note: note.trim(),
      };
      let search = name.trim();
      if (choice === "customer") {
        const found = await utils.customerDirectory.identityReview.fetch(
          { name: data.name, phone: data.phone, scope: "sale" },
          { staleTime: 0, retry: false },
        );
        if (found.items.length && found.version !== ver?.token) {
          review({
            token: found.version,
            matches: found.items.map((x) => ({
              name: x.name,
              code: x.publicCode,
            })),
          });
          return;
        }
        const saved = await customer.mutateAsync({
          ...data,
          requestId,
          scope: "sale",
          identityReviewVersion: found.items.length ? found.version : undefined,
        });
        search = saved.publicCode;
      } else if (choice === "supplier") {
        await supplier.mutateAsync({
          name: data.name,
          phone: data.phone || undefined,
          notes: data.note || undefined,
          address: address.trim() || undefined,
          preferredCurrency: currency,
        });
      } else {
        const identityChanged = !profile || customerNameKey(data.name) !== customerNameKey(profile.name) ||
          customerPhoneKey(data.phone) !== customerPhoneKey(profile.phone || "");
        const found = identityChanged ? await utils.partyDirectory.check.fetch(
          { name: data.name, phone: data.phone, except: profile?.id },
          { staleTime: 0, retry: false },
        ) : { items: [], version: "" };
        if (found.items.length && found.version !== ver?.token) {
          review({ token: found.version, matches: found.items });
          return;
        }
        const payload = {
          ...data,
          category: category.trim(),
          address: address.trim(),
          kind: choice,
          review: found.items.length ? found.version : undefined,
        };
        if (profile)
          await edit.mutateAsync({
            ...payload,
            id: profile.id,
            version: profile.version,
          });
        else
          search = (await create.mutateAsync({ ...payload, requestId })).code;
      }
      void utils.partyBrowse.invalidate();
      void utils.partyDirectory.detail.invalidate();
      void utils.statementDirectory.invalidate();
      void utils.suppliers.list.invalidate();
      void utils.customerDirectory.search.invalidate();
      done(search);
    } catch (e) {
      const err = e as { data?: { code?: string }; message?: string };
      setMessage(
        err.data?.code === "CONFLICT"
          ? t(
              "راجع الحسابات المتشابهة أو حدّث بيانات الحساب قبل التعديل.",
              "Check existing accounts or refresh the profile.",
              "هەژمارە هاوشێوەکان بپشکنە",
            )
          : err.data?.code === "BAD_REQUEST"
            ? t(
                "راجع الحقول وتأكد من عدم تكرار الحساب.",
                "Check the fields and existing accounts.",
                "خانەکان بپشکنە",
              )
            : t(
                "تعذّر تأكيد الحفظ. تحقق من الدليل أولاً قبل أي محاولة أخرى.",
                "Save unconfirmed. Check the directory first.",
                "پاشەکەوت پشتڕاست نەکراوە، سەرەتا بپشکنە",
              ),
      );
      review(null);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return (
    <form
      className="pc-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (!ver) void save();
      }}
      onChange={clear}
    >
      <fieldset disabled={busy}>
        <label>
          {t("نوع الحساب", "Account type", "جۆری هەژمار")}
          <select
            value={choice}
            onChange={(e) => pick(e.target.value as Choice)}
          >
            {opts.map((o) => (
              <option key={o} value={o}>
                {profile ? (o === "company" ? t("شركة", "Company", "کۆمپانیا") : t("شخص", "Person", "کەس")) : labels[o]}
              </option>
            ))}
          </select>
        </label>
        {!profile && choice !== "supplier" && <small>{choice === "customer"
          ? t("اختر زبوناً للبيع والصيانة والديون لنا والأقساط. لا تحتاج إلى إنشاء شخص آخر.", "One customer for sales, repairs, receivables and installments. No second account needed.", "یەک کڕیار بۆ فرۆشتن، چاککردنەوە، قەرز و قیست.")
          : t("للحسابات الأخرى فقط. إذا كان زبوناً اختر زبون أو افتح حسابه الموجود.", "For other accounts. For a customer, choose Customer or open the existing account.", "بۆ هەژمارەکانی تر. بۆ کڕیار هەژمارەکەی بکەرەوە.")}</small>}
        <label>
          {t("الاسم", "Name", "ناو")}
          <input
            required
            autoComplete="off"
            value={name}
            maxLength={160}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        {custom && (
          <label>
            {t("التصنيف", "Category", "پۆل")}
            <input
              required
              placeholder={t(
                "مثلاً: خدمات نقل",
                "e.g. Transport",
                "وەک گواستنەوە",
              )}
              maxLength={64}
              value={category}
              onChange={(e) => setCategory(e.target.value)}
            />
          </label>
        )}
        <label>
          {t("الهاتف • اختياري", "Phone · optional", "ژمارە • ئارەزوومەندانە")}
          <input
            dir="ltr"
            type="tel"
            value={phone}
            maxLength={20}
            onChange={(e) => setPhone(e.target.value)}
          />
        </label>
        {choice !== "customer" && (
          <label>
            {t("العنوان", "Address", "ناونیشان")}
            <input
              value={address}
              maxLength={255}
              onChange={(e) => setAddress(e.target.value)}
            />
          </label>
        )}
        {choice === "supplier" && (
          <label>
            {t("عملة العرض", "Preferred currency", "دراو")}
            <select
              value={currency}
              onChange={(e) => setCurrency(e.target.value as "USD" | "IQD")}
            >
              <option>IQD</option>
              <option>USD</option>
            </select>
          </label>
        )}
        <label>
          {t("ملاحظات", "Notes", "تێبینی")}
          <input
            maxLength={500}
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        </label>
        {!profile && (
          <small>
            {t(
              "إنشاء ملف فقط، بدون أي حركة مالية.",
              "Creates a profile only. No financial posting.",
              "تەنیا پڕۆفایل، بێ مامەڵەی دارایی.",
            )}
          </small>
        )}
        {ver && (
          <div className="pc-warn" role="alert">
            <b>
              {t(
                "حساب مشابه • تحقق من الهوية",
                "Similar account · verify identity",
                "هەژماری هاوشێوە",
              )}
            </b>
            {ver.matches.map((x) => (
              <button type="button" key={x.code} onClick={() => done(x.code, x.archived)}>
                {x.name} · <bdi>{x.code}</bdi> ← {x.archived ? t("فتح في الأرشيف للاستعادة", "Open archive to restore", "کردنەوە لە ئەرشیف بۆ گەڕاندنەوە") : t("فتح الموجود", "Open existing", "کردنەوەی پێشوو")}
              </button>
            ))}
          </div>
        )}
        {message && (
          <div className="pc-warn" role="alert">
            {message}
          </div>
        )}
        <button type={ver ? "button" : "submit"} onClick={ver ? () => void save() : undefined} className="pc-primary" disabled={busy}>
          {busy
            ? "…"
            : ver
              ? t(
                  "أؤكد أنّه طرف مختلف",
                  "Confirm distinct identity",
                  "کەسێکی جیاوازە",
                )
              : profile
                ? t("حفظ التعديلات", "Save changes", "پاشەکەوتکردن")
                : t("إنشاء الحساب", "Create account", "دروستکردنی هەژمار")}
        </button>
      </fieldset>
    </form>
  );
}
