/**
 * «إيصال شراء جهاز من زبون» — A4 Arabic receipt the seller signs.
 *
 * The seller declares ownership of the device and that it is free of any
 * claim. Every dynamic value is HTML-escaped; the document runs under a
 * script-free CSP like the maintenance receipts. The private ID photo is
 * never embedded — only whether one was kept on file.
 */
import type { BusinessSettings } from "@/hooks/useBusinessSettings";
import { resolveStoreLogoUrl } from "@shared/brand";
import {
  CUSTOMER_DEVICE_CONDITION_LABELS,
  CUSTOMER_PURCHASE_SETTLEMENT_LABELS,
  type CustomerDeviceCondition,
  type CustomerPurchaseSettlement,
} from "@shared/customerPurchase";

export interface CustomerPurchaseReceiptData {
  receiptNumber: string;
  purchaseDate: string;
  createdAt?: string | Date | null;
  sellerName: string;
  sellerPhone: string;
  sellerIdNumber?: string | null;
  hasIdPhoto?: boolean;
  deviceName: string;
  model?: string | null;
  color?: string | null;
  storage?: string | null;
  imei?: string | null;
  condition: CustomerDeviceCondition | string;
  batteryHealth?: number | null;
  conditionNotes?: string | null;
  currency: "IQD" | "USD" | string;
  amount: number;
  settlement: CustomerPurchaseSettlement | string;
  /** Paid now from the till (partial/cash). Omitted on legacy rows → derived from settlement. */
  paidAmount?: number | null;
  remaining?: number | null;
  dueDate?: string | null;
  status?: string | null;
  voidReason?: string | null;
}

const C = {
  ink: "#0f172a",
  accent: "#17365E",
  copper: "#D85B16",
  line: "#cbd5e1",
  soft: "#f8fafc",
  muted: "#64748b",
  danger: "#b42318",
};

export function escapeReceiptHtml(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function formatReceiptAmount(amount: number, currency: string): string {
  const value = Number(amount || 0);
  if (currency === "USD") {
    return `$${value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  }
  return `${Math.round(value).toLocaleString("en-US")} IQD`;
}

function formatDate(value: string | Date | null | undefined): string {
  if (!value) return "";
  const raw = typeof value === "string" ? value : value.toISOString();
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(raw);
  if (!match) return escapeReceiptHtml(raw);
  return `${Number(match[3])}/${Number(match[2])}/${match[1]}`;
}

function row(label: string, value: string, opts: { ltr?: boolean; strong?: boolean } = {}) {
  return `<tr><th>${label}</th><td${opts.ltr ? ' dir="ltr"' : ""}${opts.strong ? ' class="strong"' : ""}>${value || "—"}</td></tr>`;
}

function card(title: string, rows: string) {
  return `<section class="card"><h2>${title}</h2><table><tbody>${rows}</tbody></table></section>`;
}

export function generateCustomerPurchaseReceipt(data: CustomerPurchaseReceiptData, settings: BusinessSettings): string {
  const e = escapeReceiptHtml;
  const storeName = e(settings.storeNameArabic || settings.storeNameEnglish || "المتجر");
  const storeNameEn = e((settings.storeNameEnglish || "").toUpperCase());
  const logoUrl = e(resolveStoreLogoUrl(settings.logoUrl));
  const condition = CUSTOMER_DEVICE_CONDITION_LABELS[data.condition as CustomerDeviceCondition]?.ar || e(data.condition);
  const settlement = CUSTOMER_PURCHASE_SETTLEMENT_LABELS[data.settlement as CustomerPurchaseSettlement]?.ar || e(data.settlement);
  const amount = formatReceiptAmount(data.amount, data.currency);
  const voided = data.status === "voided";
  const deviceTitle = [data.deviceName, data.model && data.model !== data.deviceName ? data.model : ""].filter(Boolean).join(" ");

  const seller = card("بيانات البائع", [
    row("الاسم", e(data.sellerName), { strong: true }),
    row("الهاتف", e(data.sellerPhone), { ltr: true }),
    row("رقم الهوية", e(data.sellerIdNumber || "")),
    row("صورة الهوية", data.hasIdPhoto ? "محفوظة لدى المتجر" : "لم تُرفق"),
  ].join(""));
  const device = card("بيانات الجهاز", [
    row("الجهاز", e(deviceTitle), { strong: true }),
    row("اللون", e(data.color || "")),
    row("السعة", e(data.storage || ""), { ltr: true }),
    row("IMEI", e(data.imei || ""), { ltr: true }),
  ].join(""));
  const state = card("حالة الجهاز", [
    row("الحالة", `مستعمل — ${condition}`),
    row("البطارية", data.batteryHealth === null || data.batteryHealth === undefined ? "" : `${Number(data.batteryHealth)}%`, { ltr: true }),
    row("ملاحظات", e(data.conditionNotes || "")),
  ].join(""));
  const total = Number(data.amount) || 0;
  const paidNow = data.paidAmount !== undefined && data.paidAmount !== null
    ? Number(data.paidAmount)
    : data.settlement === "cash" ? total : 0;
  const remainingNow = data.remaining !== undefined && data.remaining !== null ? Number(data.remaining) : Math.max(0, total - paidNow);
  const isPartial = data.settlement === "partial";
  const paidText = formatReceiptAmount(paidNow, data.currency);
  const remainingText = formatReceiptAmount(remainingNow, data.currency);
  const dueText = data.dueDate ? formatDate(data.dueDate) : "";
  const payment = card("المبلغ والتسديد", [
    row("سعر الشراء", e(amount), { ltr: true, strong: true }),
    row("طريقة التسديد", settlement),
    ...(isPartial ? [row("المدفوع نقداً", e(paidText), { ltr: true }), row("المتبقي ديناً للبائع", e(remainingText), { ltr: true, strong: true })] : []),
    ...(remainingNow > 0 && dueText ? [row("تاريخ الاستحقاق", dueText, { ltr: true })] : []),
    row("التاريخ", formatDate(data.purchaseDate), { ltr: true }),
  ].join(""));
  const dueClause = remainingNow > 0 && dueText ? ` يُستحق في <b dir="ltr">${dueText}</b>` : " يُسدَّد لاحقاً";
  const declaration = isPartial
    ? `أنا الموقّع أدناه <b>${e(data.sellerName)}</b> أُقرّ بأنني المالك الشرعي للجهاز المذكور أعلاه، وأنه خالٍ من أي رهن أو نزاع أو بلاغ سرقة، وقد بعته إلى ${storeName} بمبلغ <b dir="ltr">${e(amount)}</b>، استلمت منه نقداً <b dir="ltr">${e(paidText)}</b> ويبقى <b dir="ltr">${e(remainingText)}</b> ديناً لي على المتجر${dueClause}، وأتحمل المسؤولية القانونية الكاملة عن صحة هذه المعلومات.`
    : data.settlement === "payable"
    ? `أنا الموقّع أدناه <b>${e(data.sellerName)}</b> أُقرّ بأنني المالك الشرعي للجهاز المذكور أعلاه، وأنه خالٍ من أي رهن أو نزاع أو بلاغ سرقة، وقد بعته إلى ${storeName} بمبلغ <b dir="ltr">${e(amount)}</b> يبقى ديناً لي على المتجر${dueClause}، وأتحمل المسؤولية القانونية الكاملة عن صحة هذه المعلومات.`
    : `أنا الموقّع أدناه <b>${e(data.sellerName)}</b> أُقرّ بأنني المالك الشرعي للجهاز المذكور أعلاه، وأنه خالٍ من أي رهن أو نزاع أو بلاغ سرقة، وقد بعته إلى ${storeName} واستلمت كامل ثمنه نقداً وقدره <b dir="ltr">${e(amount)}</b>، وأتحمل المسؤولية القانونية الكاملة عن صحة هذه المعلومات.`;

  return `<!DOCTYPE html>
<html dir="rtl" lang="ar">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src https: data:; style-src 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; script-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'">
<title>إيصال شراء جهاز من زبون ${e(data.receiptNumber)}</title>
<style>
@import url('https://fonts.googleapis.com/css2?family=Cairo:wght@400;600;700;800&display=swap');
*{margin:0;padding:0;box-sizing:border-box}
@page{size:A4;margin:0}
html,body{width:210mm;min-height:297mm}
body{font-family:'Cairo',Arial,sans-serif;color:${C.ink};font-size:13px;line-height:1.65;direction:rtl;background:#fff;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.page{width:210mm;min-height:297mm;padding:18mm 16mm 14mm;display:flex;flex-direction:column;position:relative}
header{display:flex;justify-content:space-between;align-items:center;border-bottom:3px solid ${C.accent};padding-bottom:12px;margin-bottom:14px}
.brand{display:flex;gap:14px;align-items:center}
.logo{width:68px;height:68px;display:flex;align-items:center;justify-content:center}
.logo.framed{border:1.5px solid ${C.line};border-radius:12px;background:${C.soft}}
.logo img{max-width:62px;max-height:62px;object-fit:contain}
.store{font-size:21px;font-weight:800;line-height:1.2}
.store-en{font-size:11px;color:${C.muted};letter-spacing:3px;direction:ltr;text-align:right}
.meta{font-size:11px;color:${C.muted}}
.badge{text-align:center}
.badge b{display:block;background:${C.accent};color:#fff;border-radius:8px;padding:8px 18px;font-size:16px;font-weight:800}
.badge span{display:block;font-size:11px;color:${C.muted};margin-top:5px;direction:ltr}
.grid{display:grid;grid-template-columns:1fr 1fr;gap:12px}
.card{border:1.5px solid ${C.line};border-radius:8px;overflow:hidden;break-inside:avoid}
.card h2{background:${C.soft};border-bottom:1px solid ${C.line};font-size:12px;color:${C.accent};padding:6px 12px;font-weight:800}
.card table{width:100%;border-collapse:collapse}
.card th{width:36%;text-align:right;font-size:11px;color:${C.muted};font-weight:700;padding:6px 12px;border-bottom:1px solid #e2e8f0;vertical-align:top}
.card td{font-size:12.5px;font-weight:600;padding:6px 12px;border-bottom:1px solid #e2e8f0;word-break:break-word}
.card tr:last-child th,.card tr:last-child td{border-bottom:0}
.card td.strong{font-weight:800;color:${C.accent}}
.card td[dir="ltr"]{text-align:right;unicode-bidi:plaintext}
.declaration{margin-top:14px;border:1.5px solid ${C.copper};border-radius:8px;padding:12px 14px;background:#fff8f3;font-size:13px;line-height:1.9}
.declaration h2{font-size:13px;color:${C.copper};font-weight:800;margin-bottom:4px}
.void{margin-top:12px;border:2px solid ${C.danger};color:${C.danger};border-radius:8px;padding:8px 12px;font-weight:800;text-align:center}
.signs{display:flex;gap:22px;margin-top:auto;padding-top:26px}
.sign{flex:1;text-align:center}
.sign i{display:block;height:54px;border-bottom:2px solid ${C.line};margin-bottom:6px}
.sign b{font-size:12px;color:${C.muted}}
.sign small{display:block;font-size:9px;color:#94a3b8}
footer{border-top:2px solid ${C.accent};margin-top:14px;padding-top:8px;text-align:center;font-size:10px;color:${C.muted};direction:ltr}
</style>
</head>
<body>
<div class="page" data-customer-purchase-receipt>
<header>
  <div class="brand">
    ${logoUrl ? `<div class="logo framed"><img src="${logoUrl}" alt="Store logo"></div>` : ""}
    <div>
      <div class="store">${storeName}</div>
      <div class="store-en">${storeNameEn}</div>
      ${settings.phone ? `<div class="meta" dir="ltr">Tel: ${e(settings.phone)}</div>` : ""}
      ${settings.address ? `<div class="meta">${e(settings.address)}</div>` : ""}
    </div>
  </div>
  <div class="badge"><b>إيصال شراء جهاز مستعمل</b><span>${e(data.receiptNumber)} · ${formatDate(data.purchaseDate)}</span></div>
</header>
<div class="grid">${seller}${device}${state}${payment}</div>
<div class="declaration"><h2>إقرار البائع بالملكية</h2><p>${declaration}</p></div>
${voided ? `<div class="void">هذا الشراء مُلغى${data.voidReason ? ` — ${e(data.voidReason)}` : ""}</div>` : ""}
<div class="signs">
  <div class="sign"><i></i><b>توقيع البائع (الزبون)</b><small>Seller signature</small></div>
  <div class="sign"><i></i><b>بصمة الإبهام</b><small>Thumbprint</small></div>
  <div class="sign"><i></i><b>توقيع المتجر</b><small>Store signature</small></div>
</div>
<footer>${storeNameEn}${settings.phone ? ` | ${e(settings.phone)}` : ""}</footer>
</div>
</body>
</html>`;
}

/** Prints through a hidden same-origin iframe, like the maintenance receipts. */
export function printCustomerPurchaseReceipt(html: string) {
  const frame = document.createElement("iframe");
  frame.style.position = "fixed";
  frame.style.left = "-9999px";
  frame.style.width = "210mm";
  frame.title = "طباعة إيصال شراء من زبون";
  const cleanup = () => frame.remove();
  frame.onload = () => {
    setTimeout(() => {
      if (!frame.contentWindow) return cleanup();
      frame.contentWindow.addEventListener("afterprint", cleanup, { once: true });
      frame.contentWindow.print();
      setTimeout(cleanup, 60_000);
    }, 350);
  };
  frame.srcdoc = html;
  document.body.appendChild(frame);
}
