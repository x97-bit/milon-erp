import { ClaimSource } from "./ClaimSource";
import React, { useEffect, useState } from "react";
import { trpc } from "@/lib/trpc";
import { usePermissions } from "@/hooks/usePermissions";
import type { UnifiedLine, UnifiedHit } from "@shared/unified";
import { words, type Lang } from "./words";
const opts = { retry: false, refetchOnMount: "always" as const, staleTime: 0, placeholderData: undefined };
const deliverySourceLimit = 2000;
const sourceIdPattern = /^[A-Za-z0-9_-]{1,64}$/;
function sessionScope() {
  try {
    return JSON.stringify([sessionStorage.getItem("currentStoreId"), sessionStorage.getItem("authOpenId"), sessionStorage.getItem("authRole")]);
  } catch { return ""; }
}
function currentStore() {
  try { return sessionStorage.getItem("currentStoreId") || ""; } catch { return ""; }
}
function linkedSource(party: UnifiedHit, role: "customer" | "delivery") {
  const links = party.links.filter(link => link.role === role);
  const prefix = role + ":";
  if (links.length !== 1 || !links[0].sourceKey.startsWith(prefix)) return null;
  const id = links[0].sourceKey.slice(prefix.length);
  return sourceIdPattern.test(id) ? id : null;
}
export function UnifiedOriginal({
  line,
  party,
  lang,
  from,
  to,
}: {
  line: UnifiedLine;
  party: UnifiedHit;
  lang: Lang;
  from?: string;
  to?: string;
}) {
  const [opened, open] = useState<string | null>(null);
  const requestKey = JSON.stringify([party.id, party.version, party.links, line.section, line.key, line.sourceId, line.currency, from, to]);
  useEffect(() => { open(null); }, [requestKey]);
  const t = words(lang);
  const label = t(
    "فتح المستند الأصلي",
    "Open source document",
    "کردنەوەی بەڵگەی سەرەکی"
  );
  if (line.section === "installment" || line.section === "delivery")
    return <ScopedOriginal key={requestKey} line={line} party={party} lang={lang} label={label} />;
  if (line.section === "purchase")
    return (
      <a href={"/purchases?purchaseId=" + encodeURIComponent(line.sourceId)}>
        {label}
      </a>
    );
  const originalDebt = line.section === "debt" && line.key === "debt:" + line.sourceId;
  if (!["sale", "maintenance"].includes(line.section) && !originalDebt)
    return null;
  const owner = linkedSource(party, "customer");
  if (!owner) return null;
  return opened === requestKey ? (
    originalDebt ? <DebtHistory key={requestKey} id={party.id} debtId={line.sourceId} from={from} to={to} lang={lang} line={line} owner={owner} /> : <Original
      key={requestKey}
      id={line.sourceId}
      kind={line.section}
      owner={owner}
      lang={lang}
    />
  ) : (
    <button type="button" onClick={() => open(requestKey)}>
      {label}
    </button>
  );
}
function DebtHistory({ id, debtId, from, to, lang, line, owner }: {
  line: UnifiedLine; owner: string;
  id: string; debtId: string; from?: string; to?: string; lang: Lang;
}) {
  const q = trpc.unified.history.useQuery({ id, debtId, from, to }, opts);
  const t = words(lang);
  if (q.isFetching) return <p role="status">…</p>;
  const data = q.data;
  if (q.isError || !data || data.id !== id || data.debtId !== debtId || data.from !== from || data.to !== to)
    return <p role="alert">{t("تعذر تأكيد سجل الدين", "Cannot verify debt history", "مێژووی قەرز پشتڕاست نەکرایەوە")}</p>;
  if (!data.complete || data.opening === null || data.closing === null || !data.period || !data.currency || !data.direction)
    return <p role="status">{t("لا يمكن إثبات الرصيد التاريخي: سجل ناقص أو افتتاحي قديم غير مؤرخ أو عدم تطابق", "Historical balance unavailable: incomplete evidence, undated legacy opening, or reconciliation mismatch", "باڵانسی مێژوویی بەردەست نییە: بەڵگەی ناتەواو، باڵانسی کۆنی بێ بەروار، یان ناگونجانی حساب")}</p>;
  const amount = (value: string) => <bdi>{value} {data.currency}</bdi>;
  return <section aria-label={t("سجل الدين التاريخي", "Historical debt rollforward", "مێژووی باڵانسی قەرز")}>
    <strong>{data.direction === "receivable" ? t("دين لنا", "Receivable", "قەرزی بۆ ئێمە") : t("دين علينا", "Payable", "قەرزی لەسەر ئێمە")}</strong>
    <p>{from || "—"} · {to || "—"} · {data.timeZone}</p>
    <dl>
      <dt>{t("الرصيد الافتتاحي", "Opening balance", "باڵانسی سەرەتا")}</dt><dd>{amount(data.opening)}</dd>
      <dt>{t("تغير الدين خلال الفترة", "Period debt changes", "گۆڕانی قەرزی ماوە")}</dt><dd>{amount(data.period.increases)}</dd>
      <dt>{t("دفعات الفترة (بالإشارة)", "Period payments (signed)", "پارەدانی ماوە (بە نیشانە)")}</dt><dd>{amount(data.period.payments)}</dd>
      <dt>{t("صافي حركة الفترة", "Period net movement", "پوختەی جوڵەی ماوە")}</dt><dd>{amount(data.period.net)}</dd>
      <dt>{t("الرصيد الختامي", "Closing balance", "باڵانسی کۆتایی")}</dt><dd>{amount(data.closing)}</dd>
    </dl>
    {!line.incomplete && line.currency === data.currency && line.side === data.direction && line.remaining != null &&
      <ClaimSource lang={lang} claim={{ kind: "debt", id: debtId, owner, parentKey: `party:${id}`, currency: data.currency,
        direction: data.direction, remaining: line.remaining }} />}
  </section>;
}
function Original({
  id,
  kind,
  owner,
  lang,
}: {
  id: string;
  kind: string;
  owner: string;
  lang: Lang;
}) {
  const sale = trpc.sales.getById.useQuery(id, {
    ...opts,
    enabled: kind === "sale",
  });
  const repair = trpc.externalMaintenance.getById.useQuery(
    { id },
    { ...opts, enabled: kind === "maintenance" }
  );
  const q = kind === "sale" ? sale : repair;
  const t = words(lang);
  if (q.isFetching) return <p role="status">…</p>;
  if (
    q.isError ||
    !q.data ||
    q.data.id !== id ||
    q.data.customerProfileId !== owner
  )
    return (
      <p role="alert">
        {t(
          "تعذر تأكيد المستند",
          "Cannot verify source",
          "بەڵگە پشتڕاست نەکرایەوە"
        )}
      </p>
    );
  if (kind === "sale" && sale.data)
    return (
      <section>
        <strong>{sale.data.invoiceNumber}</strong>
        <p>
          {sale.data.saleDate} · {sale.data.customerName}
        </p>
        <ul>
          {sale.data.items.map(item => (
            <li key={item.id}>
              {item.name} × {item.quantity} · <bdi>{item.priceDinar} IQD</bdi>
            </li>
          ))}
        </ul>
      </section>
    );
  if (kind === "maintenance" && repair.data)
    return (
      <section>
        <strong>{repair.data.deviceModel}</strong>
        <p>
          {repair.data.receivedDate} · {repair.data.customerName} ·{" "}
          {repair.data.status}
        </p>
      </section>
    );
  return null;
}

function Unavailable({ lang, reason = "identity" }: { lang: Lang; reason?: "identity" | "movement" | "delivery" | "missing" }) {
  const t = words(lang);
  const message = reason === "movement"
    ? t("المستند الأصلي غير متاح: معرّف الحركة ليس معرّف العقد، ولا يمكن استنتاج العقد من المرجع.", "Source unavailable: a movement ID is not a contract ID; the reference cannot establish its parent contract.", "بەڵگەی سەرەکی بەردەست نییە: ناسنامەی جووڵە ناسنامەی گرێبەست نییە؛ سەرچاوە گرێبەستی دایک پشتڕاست ناکاتەوە.")
    : reason === "delivery"
      ? t("المستند الأصلي غير متاح: قائمة حركات التوصيل لا تورّد سجل العكس أو مستنداً لرصيد الشركة.", "Source unavailable: the delivery transaction list supplies neither reversal records nor a company balance document.", "بەڵگەی سەرەکی بەردەست نییە: لیستی جووڵەکانی گەیاندن تۆماری هەڵوەشاندنەوە یان بەڵگەی باڵانسی کۆمپانیا دابین ناکات.")
      : reason === "missing"
        ? t("المستند الأصلي غير متاح ضمن حركات الشركة المورّدة؛ القائمة محدودة ولا يتم تخمين سجل بديل.", "Source unavailable in the supplied company transactions; the list is bounded and no substitute record is inferred.", "بەڵگەی سەرەکی لە جووڵە دابینکراوەکانی کۆمپانیا بەردەست نییە؛ لیستەکە سنووردارە و هیچ تۆمارێکی جێگرەوە خەمڵێنراو نییە.")
        : t("المستند الأصلي غير متاح: تعذر تأكيد الهوية أو المتجر أو صلاحية العرض.", "Source unavailable: identity, store or viewing permission could not be verified.", "بەڵگەی سەرەکی بەردەست نییە: ناسنامە، فرۆشگا یان دەسەڵاتی بینین پشتڕاست نەکرایەوە.");
  return <p role="status">{message}</p>;
}
/** Each source retains its own owner and permissions; delivery never uses the customer link. */
function ScopedOriginal({ line, party, lang, label }: { line: UnifiedLine; party: UnifiedHit; lang: Lang; label: string }) {
  const [scope] = useState(sessionScope);
  const [store] = useState(currentStore);
  const [invalidated, invalidate] = useState(false);
  const [opened, open] = useState(false);
  const { permissions, isLoading, isError, isAdmin } = usePermissions();
  useEffect(() => {
    const check = () => { if (sessionScope() !== scope) invalidate(true); };
    window.addEventListener("storage", check);
    window.addEventListener("milon:session-change", check);
    window.addEventListener("focus", check);
    return () => {
      window.removeEventListener("storage", check);
      window.removeEventListener("milon:session-change", check);
      window.removeEventListener("focus", check);
    };
  }, [scope]);
  const installment = line.section === "installment";
  const owner = linkedSource(party, installment ? "customer" : "delivery");
  const allowed = permissions.accountingView && (installment ? permissions.installmentsView : permissions.salesView);
  if (invalidated || !scope || sessionScope() !== scope || !sourceIdPattern.test(store) || store === "default" || !owner || !sourceIdPattern.test(line.sourceId) || !allowed || (!isAdmin && (isLoading || isError)))
    return <Unavailable lang={lang} />;
  if (installment && line.key !== "installment:" + line.sourceId)
    return <Unavailable lang={lang} reason="movement" />;
  const fee = line.key === `delivery:fee:${line.sourceId}:IQD` && line.currency === "IQD";
  if (!installment && !fee && (!(line.currency === "IQD" || line.currency === "USD") || line.key !== `delivery:tx:${line.sourceId}:${line.currency}`))
    return <Unavailable lang={lang} reason="delivery" />;
  return opened
    ? installment
      ? <InstallmentOriginal partyId={party.id} line={line} id={line.sourceId} owner={owner} store={store} scope={scope} lang={lang} />
      : <DeliveryOriginal id={line.sourceId} owner={owner} store={store} scope={scope} currency={line.currency!} fee={fee} lang={lang} />
    : <button type="button" onClick={() => { if (sessionScope() === scope) open(true); else invalidate(true); }}>{label}</button>;
}
function InstallmentOriginal({ partyId, id, owner, store, scope, lang, line }: { partyId: string; line: UnifiedLine; id: string; owner: string; store: string; scope: string; lang: Lang }) {
  const q = trpc.installments.getById.useQuery({ id }, opts);
  const t = words(lang);
  if (sessionScope() !== scope) return <Unavailable lang={lang} />;
  if (q.isFetching) return <p role="status">…</p>;
  const data = q.data;
  // The authoritative profile is optional when its existing rollout is off. Names/phones are not ownership evidence.
  if (q.isError || !data || data.installment.id !== id || data.installment.storeId !== store || data.customerProfileId !== owner || data.payments.some(payment => payment.installmentId !== id) || new Set(data.payments.map(payment => payment.id)).size !== data.payments.length)
    return <Unavailable lang={lang} />;
  const contract = data.installment;
  if (contract.currency !== "IQD" && contract.currency !== "USD") return <Unavailable lang={lang} />;
  const amount = (value: string) => <bdi>{value} {contract.currency}</bdi>;
  return <section aria-label={t("عقد الأقساط الأصلي", "Original installment contract", "گرێبەستی سەرەکی قیست")} dir={lang === "en" ? "ltr" : "rtl"}>
    <strong>{contract.id}</strong>
    <p>{contract.customerName} · {contract.itemDescription} · {contract.startDate} · {contract.status}</p>
    <p>{t("سجل العقد الحالي وكل الدفعات المسجلة؛ ليس رصيداً تاريخياً للفترة المحددة. لا تُنشأ دفعة من بيانات الجدول.", "Current contract and all recorded payments; not a historical balance for the selected period. Schedule metadata does not create a payment.", "گرێبەستی ئێستا و هەموو پارەدانە تۆمارکراوەکان؛ نە باڵانسی مێژوویی ماوەی هەڵبژێردراو. زانیاری خشتە پارەدان دروست ناکات.")}</p>
    <dl>
      <dt>{t("الإجمالي المسجل", "Registered total", "کۆی تۆمارکراو")}</dt><dd>{amount(contract.totalPrice)}</dd>
      <dt>{t("المدفوع المسجل", "Registered paid", "دراوی تۆمارکراو")}</dt><dd>{amount(contract.paidAmount)}</dd>
      <dt>{t("المتبقي المسجل الحالي", "Current registered remaining", "ماوەی تۆمارکراوی ئێستا")}</dt><dd>{amount(contract.remainingAmount)}</dd>
    </dl>
    {!line.incomplete && line.side === "receivable" && line.currency === contract.currency &&
      line.remaining != null && Number(line.remaining) === Number(contract.remainingAmount) &&
      (contract.status === "active" || contract.status === "overdue") &&
      <ClaimSource lang={lang} claim={{ kind: "installment", id, owner, parentKey: `party:${partyId}`, currency: contract.currency,
        direction: "receivable", remaining: line.remaining }} />}
    <h3>{t("الدفعات المسجلة", "Recorded payments", "پارەدانە تۆمارکراوەکان")}</h3>
    <ul>{data.payments.map(payment => <li key={payment.id}><bdi>{payment.id}</bdi> · {payment.paymentDate} · {amount(payment.amount)} · {payment.paymentMethod || "—"}</li>)}</ul>
  </section>;
}
function DeliveryOriginal({ id, owner, store, scope, currency, fee, lang }: { id: string; owner: string; store: string; scope: string; currency: string; fee: boolean; lang: Lang }) {
  // Existing bounded query only. Never guess a sale, reversal or substitute when the exact row is absent.
  const q = trpc.delivery.listTransactions.useQuery({ companyId: owner, limit: deliverySourceLimit + 1 }, opts);
  const t = words(lang);
  if (sessionScope() !== scope) return <Unavailable lang={lang} />;
  if (q.isFetching) return <p role="status">…</p>;
  const rows = q.data;
  if (q.isError || !rows || rows.some(row => row.storeId !== store || row.deliveryCompanyId !== owner)) return <Unavailable lang={lang} />;
  const matches = rows.filter(row => row.id === id);
  if (!matches.length) return <Unavailable lang={lang} reason="missing" />;
  if (matches.length !== 1) return <Unavailable lang={lang} />;
  const row = matches[0];
  const labels: Record<string, string> = {
    sale: t("بيع توصيل", "Delivery sale", "فرۆشتنی گەیاندن"),
    settlement: t("تسوية توصيل", "Delivery settlement", "یەکلاییکردنەوەی گەیاندن"),
    return: t("مرتجع توصيل", "Delivery return", "گەڕاندنەوەی گەیاندن"),
    void: t("إلغاء بيع توصيل", "Delivery sale void", "هەڵوەشاندنەوەی فرۆشتنی گەیاندن"),
    adjustment: t("تعديل توصيل", "Delivery adjustment", "ڕێکخستنی گەیاندن"),
  };
  if (!Object.hasOwn(labels, row.transactionType)) return <Unavailable lang={lang} />;
  const amount = fee ? row.deliveryFee : currency === "IQD" ? row.amountDinar : row.amountUSD;
  return <section aria-label={t("حركة التوصيل الأصلية", "Original delivery transaction", "جووڵەی سەرەکی گەیاندن")} dir={lang === "en" ? "ltr" : "rtl"}>
    <strong>{labels[row.transactionType]} · <bdi>{row.id}</bdi></strong>
    <p>{row.transactionDate} · {row.reference || "—"}</p>
    <p>{t("سجل حركة فقط؛ لا يثبت تخصيص تحصيل لفاتورة أو مطابقة رصيد. الأجرة مرجعية فقط. العكس محفوظ في مصدر مستقل غير مورّد هنا.", "Transaction record only; not an invoice receipt allocation or a reconciled balance. Fees are reference only. Reversals are stored separately and are not supplied here.", "تەنیا تۆماری جووڵەیە؛ نە بەڵگەی دابەشکردنی وەرگرتن بۆ پسووڵە یان هاوتایی باڵانس. کرێ تەنیا سەرچاوەیە. هەڵوەشاندنەوەکان لە سەرچاوەی جیاوازن و لێرە دابین نەکراون.")}</p>
    <dl>
      <dt>{fee ? t("أجرة مرجعية فقط", "Reference fee only", "تەنیا کرێی سەرچاوە") : t("المبلغ المسجل بإشارة المصدر", "Recorded amount with source sign", "بڕی تۆمارکراو بە نیشانەی سەرچاوە")}</dt>
      <dd>{amount == null ? t("غير متاح", "Unavailable", "بەردەست نییە") : <bdi>{String(amount)} {currency}</bdi>}</dd>
      <dt>{t("مرجع البيع فقط", "Sale reference only", "تەنیا سەرچاوەی فرۆشتن")}</dt><dd><bdi>{row.saleId || "—"}</bdi></dd>
    </dl>
  </section>;
}
