import { useDisplayCopy } from "@/lib/displayCopy";
/**
 * DESIGN: DAN ERP - Professional Wholesale Invoice
 * Clean bordered table-based layout with info grid boxes
 * Optimized for A4 printing with RTL Arabic support
 */

import { useRef, useEffect, useState } from "react";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { Invoice } from "./Invoice";
import { Printer, RotateCcw, Share2, Phone, FileText } from "lucide-react";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
import "@/styles/pearl-02-sales.css";
import type { SalesEntry, SaleItem, WarrantyPeriod } from "@/types/sales";
import { getWarrantyDisplayText, calculateWarrantyEndDate } from "@/types/sales";
import type { BusinessSettings } from "@/hooks/useBusinessSettings";
import { resolveStoreLogoUrl } from "@shared/brand";
import { toast } from "sonner";
import { generateInvoiceQR } from "@/utils/invoiceQRHelper";
import { EXPORT_DOCUMENT_CSP, escapeHtml, hardenExportFrame, safeBase64, safeImageSrc } from "@/utils/htmlSafety";
import { formatInvoiceNumber } from "@/lib/invoiceNumber";
import { canReturnSaleItem } from "@/lib/saleReturnQuantity";
import { salePaymentDisplay1221, SalePaymentTags1221, SalePaymentTotals1221 } from "@/components/sales/SalePaymentDisplay1221";
import { saleCustomerDisplayName } from "@/hooks/useSalesStore";
// The embedded Cairo font (~120KB) and html2canvas are needed only when an invoice
// is printed, shared or saved, so they load on that action, not with the sales page.
const loadCairoFont = () => import("@/utils/cairoFont").then(m => m.CAIRO_FONT_BASE64);

interface InvoiceModalProps {
  entry: SalesEntry | null;
  isOpen: boolean;
  onClose: () => void;
  onUpdatePhone?: (entryId: string, phone: string) => void;
  onReturnExchange?: (entry: SalesEntry, itemIndex: number, item: SaleItem) => void;
  showReturnExchange?: boolean;
}

const defaultSettings: BusinessSettings = {
  storeNameArabic: "",
  storeNameEnglish: "",
  businessName: "",
  tagline: "",
  address: "",
  phone: "",
  email: "",
  website: "",
  logoUrl: "",
  storeNumber: "",
};

function formatDate(dateString: string): string {
  if (!dateString) {
    const date = new Date();
    return date.getDate() + "/" + (date.getMonth() + 1) + "/" + date.getFullYear();
  }
  try {
    const date = new Date(dateString);
    return date.getDate() + "/" + (date.getMonth() + 1) + "/" + date.getFullYear();
  } catch {
    return dateString;
  }
}

function formatTime(dateString: string): string {
  try {
    const date = dateString ? new Date(dateString) : new Date();
    const hours = date.getHours();
    const minutes = date.getMinutes().toString().padStart(2, '0');
    const ampm = hours >= 12 ? 'PM' : 'AM';
    const h12 = hours % 12 || 12;
    return `${h12}:${minutes} ${ampm}`;
  } catch {
    return "";
  }
}

function formatDinar(price: number): string {
  if (!price && price !== 0) return "0 IQD";
  const formattedNumber = new Intl.NumberFormat("en-US").format(price);
  return formattedNumber + " IQD";
}

function formatUSD(price: number): string {
  if (!price && price !== 0) return "$0.00";
  return "$" + new Intl.NumberFormat("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(price);
}

function formatWarrantyEndDate(saleDate: string, period: WarrantyPeriod | undefined, days?: number): string {
  const endDate = calculateWarrantyEndDate(saleDate, period, days);
  if (!endDate) return "";
  return endDate.getDate() + "/" + (endDate.getMonth() + 1) + "/" + endDate.getFullYear();
}

// DAN ERP Style - Professional Wholesale Invoice HTML
export function generatePDFHTML(entry: SalesEntry, settings: BusinessSettings, cairoFontBase64: string, qrDataUrl?: string, _legacyPlatformLogo = false, displayLocale: "ar" | "en" | "ckb" = "ar"): string {
  const invoiceNumber = escapeHtml(formatInvoiceNumber(entry.invoiceNumber));
  const items: SaleItem[] = entry.items || [
    {
      inventoryId: "",
      name: entry.item || "",
      model: entry.item,
      color: entry.color,
      imei: entry.imei,
      priceDinar: entry.priceDinar,
      priceUSD: entry.priceUSD,
    },
  ];

  const hasQuantityColumn = items.some(item => (item.quantity || 1) > 1);
  const hasIMEI = items.some(item => item.imei);
  // UIX-06: show each recorded currency separately. IQD and USD are never converted or added.
  const itemsUsdTotal = items.reduce((sum, item) => item.exchangedOut === true ? sum : sum + (item.priceUSD || 0) * (item.quantity || 1), 0);
  const hasUsd = (entry.priceUSD || 0) > 0 || itemsUsdTotal > 0;
  const hasIqd = (entry.priceDinar || 0) > 0 || items.some(item => (item.priceDinar || 0) > 0) || !hasUsd;
  const bothCurrencies = hasIqd && hasUsd;
  const usdTotal = (entry.priceUSD || 0) > 0 ? entry.priceUSD : itemsUsdTotal;
  const fmtIqd = (value: number) => `${new Intl.NumberFormat('en-US').format(value)} IQD`;
  const fmtUsd = (value: number) => `$${new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value)}`;
  const priceTh = (label: string, last: boolean) => `<th style="padding: 10px 12px; font-weight: 700; color: #ffffff; text-align: center; font-size: 12px;${last ? '' : ' border-left: 1px solid rgba(255,255,255,0.1);'}">${label}</th>`;
  const priceHeadersHTML = [
    hasIqd ? priceTh(bothCurrencies ? 'سعر الوحدة (IQD)' : 'سعر الوحدة', false) : '',
    hasUsd ? priceTh(bothCurrencies ? 'سعر الوحدة (USD)' : 'سعر الوحدة', false) : '',
    hasIqd ? priceTh(bothCurrencies ? 'المبلغ الكلي (IQD)' : 'المبلغ الكلي', !hasUsd) : '',
    hasUsd ? priceTh(bothCurrencies ? 'المبلغ الكلي (USD)' : 'المبلغ الكلي', true) : '',
  ].join('');
  const priceCellsHTML = (item: SaleItem, qty: number, _isLast: boolean) => {
    const cellStyle = (strong: boolean, last: boolean) => `padding: 9px 12px; border-bottom: 1px solid ${borderColor};${last ? '' : ` border-left: 1px solid ${borderColor};`} text-align: center; font-size: ${strong ? 13 : 12}px; direction: ltr; font-weight: ${strong ? 700 : 600};`;
    const iqd = (value: number) => (bothCurrencies && !value ? '—' : fmtIqd(value));
    const usdText = (value: number) => (bothCurrencies && !value ? '—' : fmtUsd(value));
    const unitIqd = item.priceDinar || 0;
    const unitUsd = item.priceUSD || 0;
    return [
      hasIqd ? `<td style="${cellStyle(false, false)}">${item.exchangedOut === true ? '—' : iqd(unitIqd)}</td>` : '',
      hasUsd ? `<td style="${cellStyle(false, false)}">${item.exchangedOut === true ? '—' : usdText(unitUsd)}</td>` : '',
      hasIqd ? `<td style="${cellStyle(true, !hasUsd)}">${item.exchangedOut === true ? '—' : iqd(unitIqd * qty)}</td>` : '',
      hasUsd ? `<td style="${cellStyle(true, true)}">${item.exchangedOut === true ? '—' : usdText(unitUsd * qty)}</td>` : '',
    ].join('\n      ');
  };

  // Premium Color Palette (matching on-screen preview)
  const primaryColor = '#0f172a';
  const accentColor = '#1e40af';
  const borderColor = '#cbd5e1';
  const headerBg = '#f8fafc';
  const darkHeaderBg = '#1e293b';
  const textSecondary = '#64748b';
  const successGreen = '#059669';

  // Items HTML
  const itemsHTML = items.map((item, index) => {
    const qty = item.quantity || 1;
    const unitPrice = item.priceDinar;
    const totalPrice = unitPrice * qty;
    const bgColor = index % 2 === 0 ? '' : `background: ${headerBg};`;
    return `<tr${item.exchangedOut === true ? ' data-exchanged-out="true"' : ''} style="${bgColor}">
      <td style="padding: 9px 12px; border-bottom: 1px solid ${borderColor}; border-left: 1px solid ${borderColor}; text-align: center; font-size: 12px; font-weight: 600; color: ${textSecondary};">${index + 1}</td>
      <td style="padding: 9px 12px; border-bottom: 1px solid ${borderColor}; border-left: 1px solid ${borderColor}; text-align: right; font-size: 13px; font-weight: 600;">${escapeHtml(item.name || item.model || '-')}${item.exchangedOut === true ? '<div style="font-size: 11px; font-weight: 400;">مستبدل — للتوثيق فقط (ليس بيعاً جديداً)</div>' : ''}</td>
      ${hasIMEI ? `<td style="padding: 9px 12px; border-bottom: 1px solid ${borderColor}; border-left: 1px solid ${borderColor}; text-align: center; font-size: 10px; font-family: 'Courier New', monospace; direction: ltr; color: ${textSecondary};">${escapeHtml(item.imei || '-')}</td>` : ''}
      <td style="padding: 9px 12px; border-bottom: 1px solid ${borderColor}; border-left: 1px solid ${borderColor}; text-align: center; font-size: 12px;">${escapeHtml(item.color || '-')}</td>
      ${hasQuantityColumn ? `<td style="padding: 9px 12px; border-bottom: 1px solid ${borderColor}; border-left: 1px solid ${borderColor}; text-align: center; font-size: 13px; font-weight: 700;">${escapeHtml(qty)}</td>` : ''}
      ${priceCellsHTML(item, qty, index === items.length - 1)}
    </tr>`;
  }).join('');

  // Discount computation
  const itemsSubtotal = items.reduce((sum, item) => item.exchangedOut === true ? sum : sum + (item.priceDinar || 0) * (item.quantity || 1), 0);
  const subtotal = entry.subtotalDinar || itemsSubtotal;
  const finalTotal = entry.priceDinar;
  const discountAmount = entry.discountAmount || (subtotal - finalTotal);
  const hasDiscount = discountAmount > 0;
  const discountTypeLabel = entry.discountType === "percentage" 
    ? `${escapeHtml(entry.discountValue || 0)}%` 
    : entry.discountType === "fixed" 
      ? `${escapeHtml(new Intl.NumberFormat('en-US').format(entry.discountValue || 0))} IQD` 
      : "";
  const totalQty = items.reduce((sum, item) => item.exchangedOut === true ? sum : sum + (item.quantity || 1), 0);
  // The existing export is Arabic; use the same receipt semantics as the preview.
  const payment = salePaymentDisplay1221(entry, "ar");
  const paymentRow = (label: string, value: string) => `<div style="display: flex; justify-content: space-between; align-items: center; padding: 8px 14px; border-top: 1px solid ${borderColor};"><span style="font-size: 12px; font-weight: 700;">${escapeHtml(label)}</span><span style="font-size: 13px; font-weight: 700; direction: ltr;">${escapeHtml(value)}</span></div>`;
  const paymentHTML = `<div data-sale-payment-summary style="padding: 8px 14px;">${escapeHtml(payment.saleType)} · ${escapeHtml(payment.paymentLabel)}${payment.recordedMethod ? `<div style="font-size: 10px;">${escapeHtml(payment.recordedMethod)}</div>` : ''}</div>`
    + paymentRow(payment.paidLabel, payment.paidText)
    + (payment.debtText != null ? paymentRow(payment.debtLabel, entry.status === "voided" ? "—" : payment.debtText) : '')
    + (payment.note ? `<p style="padding: 8px 14px; font-size: 10px;">${escapeHtml(payment.note)}</p>` : '');

  // Warranty HTML
  let warrantyHTML = '';
  const hasWarranty = entry.warrantyDays && entry.warrantyDays > 0;
  if (hasWarranty) {
    warrantyHTML = `
    <div style="border: 1.5px solid ${successGreen}; border-radius: 8px; overflow: hidden; margin-bottom: 16px;">
      <div style="background: #ecfdf5; padding: 6px 12px; border-bottom: 1px solid ${successGreen}; display: flex; align-items: center; gap: 6px;">
        <span style="font-size: 14px;">🛡️</span>
        <span style="font-size: 12px; font-weight: 700; color: ${successGreen};">شهادة الضمان</span>
        <span style="font-size: 10px; color: ${textSecondary}; margin-right: auto;">Warranty Certificate</span>
      </div>
      <div style="padding: 10px 14px;">
        <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin-bottom: 8px;">
          <div>
            <span style="font-size: 10px; color: ${textSecondary}; display: block;">فترة الضمان</span>
            <span style="font-size: 13px; font-weight: 700;">${escapeHtml(getWarrantyDisplayText(entry.warrantyPeriod, entry.warrantyDays))}</span>
          </div>
          <div>
            <span style="font-size: 10px; color: ${textSecondary}; display: block;">تاريخ الانتهاء</span>
            <span style="font-size: 13px; font-weight: 700; direction: ltr; display: inline-block;">${escapeHtml(formatWarrantyEndDate(entry.saleDate, entry.warrantyPeriod, entry.warrantyDays))}</span>
          </div>
        </div>
        ${entry.warrantyNotes ? `<div style="font-size: 11px; color: ${textSecondary}; padding: 6px 0; border-top: 1px dashed ${borderColor};"><strong>ملاحظات:</strong> ${escapeHtml(entry.warrantyNotes)}</div>` : ''}
        <div style="font-size: 10px; color: ${textSecondary}; border-top: 1px dashed ${borderColor}; padding-top: 6px; line-height: 1.6;">
          • الضمان لا يشمل الأعطال الناتجة عن سوء الاستخدام أو السقوط أو الماء<br/>
          • يجب إحضار هذه الفاتورة عند طلب خدمة الضمان
        </div>
      </div>
    </div>`;
  }

  // Cell styles (no longer used for main layout but kept for compatibility)
  const labelStyle = `font-weight: bold; font-size: 12px; color: #374151; background: ${headerBg}; padding: 6px 10px; border: 1px solid ${borderColor}; white-space: nowrap;`;
  const valueStyle = `padding: 6px 10px; border: 1px solid ${borderColor}; font-size: 13px;`;

  const safeFont = safeBase64(cairoFontBase64);
  const safeLogo = safeImageSrc(resolveStoreLogoUrl(settings.logoUrl));
  const safeQr = safeImageSrc(qrDataUrl);
  return `<!DOCTYPE html>
<html dir="rtl" lang="ar">
<head>
  <meta charset="UTF-8">
  <meta http-equiv="Content-Security-Policy" content="${EXPORT_DOCUMENT_CSP}">
  <style>
    @font-face {
      font-family: 'Cairo';
      font-style: normal;
      font-weight: 400;
      font-display: block;
      src: url(data:font/truetype;base64,${safeFont}) format('truetype');
    }
    @font-face {
      font-family: 'Cairo';
      font-style: normal;
      font-weight: 600;
      font-display: block;
      src: url(data:font/truetype;base64,${safeFont}) format('truetype');
    }
    @font-face {
      font-family: 'Cairo';
      font-style: normal;
      font-weight: 700;
      font-display: block;
      src: url(data:font/truetype;base64,${safeFont}) format('truetype');
    }
    * { margin: 0; padding: 0; box-sizing: border-box; }
    body {
      font-family: 'Cairo', Arial, sans-serif;
      background: #fff;
      color: ${primaryColor};
      font-size: 13px;
      line-height: 1.6;
      direction: rtl;
      -webkit-font-smoothing: antialiased;
    }
    @page { size: A4; margin: 0; }
    html, body { width: 210mm; min-height: 297mm; margin: 0; padding: 0; }
    .invoice-container {
      width: 210mm;
      min-height: 297mm;
      padding: 20px 24px;
      margin: 0;
      background: #fff;
      position: relative;
      display: flex;
      flex-direction: column;
      box-sizing: border-box;
    }
  </style>
</head>
<body>
  <div class="invoice-container">
    <!-- Header -->
    <div style="display: flex; align-items: center; justify-content: space-between; padding-bottom: 16px; border-bottom: 3px solid ${accentColor}; margin-bottom: 16px;">
      <div style="display: flex; align-items: center; gap: 16px;">
        ${safeLogo ? `<div style="width: 80px; height: 80px; border-radius: 12px; overflow: hidden; border: 2px solid ${borderColor}; display: flex; align-items: center; justify-content: center; background: ${headerBg}; flex-shrink: 0;"><img src="${safeLogo}" alt="Store logo" style="max-height: 72px; max-width: 72px; object-fit: contain;" crossorigin="anonymous" /></div>` : ''}
        <div>
          <div style="font-size: 24px; font-weight: 800; color: ${primaryColor}; line-height: 1.2;">${escapeHtml(settings.storeNameArabic || '')}</div>
          <div style="font-size: 12px; font-weight: 600; color: ${textSecondary}; letter-spacing: 3px; direction: ltr; text-align: right; margin-top: 2px;">${escapeHtml((settings.storeNameEnglish || '').toUpperCase())}</div>
          ${settings.phone ? `<div style="font-size: 11px; color: ${textSecondary}; direction: ltr; margin-top: 4px;">Tel: ${escapeHtml(settings.phone)}</div>` : ''}
          ${settings.address ? `<div style="font-size: 11px; color: ${textSecondary}; margin-top: 2px;">${escapeHtml(settings.address)}</div>` : ''}
        </div>
      </div>
      <div style="text-align: center;">
        <div style="background: linear-gradient(135deg, ${accentColor}, #1e3a8a); color: #ffffff; padding: 10px 24px; border-radius: 8px; font-size: 18px; font-weight: 800; letter-spacing: 1px; box-shadow: 0 2px 8px rgba(30, 64, 175, 0.25);">فاتورة مبيعات</div>
        <div style="font-size: 10px; color: ${textSecondary}; margin-top: 6px; font-weight: 500;">Sales Invoice</div>
      </div>
    </div>

    <!-- Info Grid -->
    <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin-bottom: 16px;">
      <!-- Invoice Details Card -->
      <div style="border: 1.5px solid ${borderColor}; border-radius: 8px; overflow: hidden;">
        <div style="background: ${headerBg}; padding: 6px 12px; border-bottom: 1px solid ${borderColor}; font-size: 11px; font-weight: 700; color: ${accentColor}; letter-spacing: 0.5px;">بيانات الفاتورة</div>
        <table style="width: 100%; border-collapse: collapse;">
          <tr>
            <td style="padding: 7px 12px; font-size: 11px; color: ${textSecondary}; font-weight: 600; width: 40%; border-bottom: 1px solid ${borderColor};">رقم الفاتورة</td>
            <td style="padding: 7px 12px; font-size: 13px; font-weight: 700; direction: ltr; text-align: center; border-bottom: 1px solid ${borderColor}; color: ${accentColor};">${invoiceNumber}</td>
          </tr>
          <tr>
            <td style="padding: 7px 12px; font-size: 11px; color: ${textSecondary}; font-weight: 600; border-bottom: 1px solid ${borderColor};">التاريخ</td>
            <td style="padding: 7px 12px; font-size: 12px; font-weight: 600; direction: ltr; text-align: center; border-bottom: 1px solid ${borderColor};">${escapeHtml(formatDate(entry.saleDate))}</td>
          </tr>
          <tr>
            <td style="padding: 7px 12px; font-size: 11px; color: ${textSecondary}; font-weight: 600;">الوقت</td>
            <td style="padding: 7px 12px; font-size: 12px; font-weight: 600; direction: ltr; text-align: center;">${escapeHtml(formatTime(entry.saleDate))}</td>
          </tr>
          ${settings.storeNumber ? `<tr><td style="padding: 7px 12px; font-size: 11px; color: ${textSecondary}; font-weight: 600; border-top: 1px solid ${borderColor};">رقم المحل</td><td style="padding: 7px 12px; font-size: 12px; font-weight: 600; direction: ltr; text-align: center; border-top: 1px solid ${borderColor};">${escapeHtml(settings.storeNumber)}</td></tr>` : ''}
        </table>
      </div>
      <!-- Customer & Seller Card -->
      <div style="border: 1.5px solid ${borderColor}; border-radius: 8px; overflow: hidden;">
        <div style="background: ${headerBg}; padding: 6px 12px; border-bottom: 1px solid ${borderColor}; font-size: 11px; font-weight: 700; color: ${accentColor}; letter-spacing: 0.5px;">بيانات الأطراف</div>
        <table style="width: 100%; border-collapse: collapse;">
          <tr>
            <td style="padding: 7px 12px; font-size: 11px; color: ${textSecondary}; font-weight: 600; width: 35%; border-bottom: 1px solid ${borderColor};">منظم الفاتورة</td>
            <td style="padding: 7px 12px; font-size: 13px; font-weight: 600; border-bottom: 1px solid ${borderColor};">${escapeHtml(entry.sellerName)}</td>
          </tr>
          <tr>
            <td style="padding: 7px 12px; font-size: 11px; color: ${textSecondary}; font-weight: 600; border-bottom: 1px solid ${borderColor};">اسم العميل</td>
            <td style="padding: 7px 12px; font-size: 13px; font-weight: 700; border-bottom: 1px solid ${borderColor};">${escapeHtml(saleCustomerDisplayName(entry, displayLocale))}</td>
          </tr>
          ${entry.customerPhone ? `<tr><td style="padding: 7px 12px; font-size: 11px; color: ${textSecondary}; font-weight: 600;">هاتف العميل</td><td style="padding: 7px 12px; font-size: 12px; font-weight: 600; direction: ltr; text-align: right;">${escapeHtml(entry.customerPhone)}</td></tr>` : `<tr><td style="padding: 7px 12px;"></td><td style="padding: 7px 12px;"></td></tr>`}
        </table>
      </div>
    </div>

    <!-- Items Table -->
    <div style="border: 1.5px solid ${borderColor}; border-radius: 8px; overflow: hidden; margin-bottom: 16px; flex: 1;">
      <table style="width: 100%; border-collapse: collapse;">
        <thead>
          <tr style="background: ${darkHeaderBg};">
            <th style="padding: 10px 12px; font-weight: 700; color: #ffffff; text-align: center; font-size: 12px; border-left: 1px solid rgba(255,255,255,0.1);">#</th>
            <th style="padding: 10px 12px; font-weight: 700; color: #ffffff; text-align: right; font-size: 12px; border-left: 1px solid rgba(255,255,255,0.1);">اسم المادة</th>
            ${hasIMEI ? `<th style="padding: 10px 12px; font-weight: 700; color: #ffffff; text-align: center; font-size: 12px; border-left: 1px solid rgba(255,255,255,0.1);">IMEI</th>` : ''}
            <th style="padding: 10px 12px; font-weight: 700; color: #ffffff; text-align: center; font-size: 12px; border-left: 1px solid rgba(255,255,255,0.1);">اللون</th>
            ${hasQuantityColumn ? `<th style="padding: 10px 12px; font-weight: 700; color: #ffffff; text-align: center; font-size: 12px; border-left: 1px solid rgba(255,255,255,0.1);">الكمية</th>` : ''}
            ${priceHeadersHTML}
          </tr>
        </thead>
        <tbody>
          ${itemsHTML}
        </tbody>
      </table>
    </div>

    <!-- Totals Section -->
    <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin-bottom: 16px;">
      <!-- Quantity Summary -->
      <div style="border: 1.5px solid ${borderColor}; border-radius: 8px; padding: 12px 16px; display: flex; align-items: center; justify-content: space-between; background: ${headerBg};">
        <span style="font-size: 12px; font-weight: 600; color: ${textSecondary};">إجمالي الكمية</span>
        <span style="font-size: 18px; font-weight: 800; color: ${primaryColor};">${escapeHtml(totalQty)}</span>
      </div>
      <!-- Financial Summary -->
      <div style="border: 1.5px solid ${borderColor}; border-radius: 8px; overflow: hidden;">
        ${hasIqd ? `<div style="display: flex; justify-content: space-between; align-items: center; padding: 8px 14px; border-bottom: 1px solid ${borderColor}; background: ${headerBg};">
          <span style="font-size: 11px; font-weight: 600; color: ${textSecondary};">المجموع الفرعي</span>
          <span style="font-size: 13px; font-weight: 700; direction: ltr;">${new Intl.NumberFormat('en-US').format(subtotal)} IQD</span>
        </div>` : ''}
        ${hasIqd && hasDiscount ? `<div style="display: flex; justify-content: space-between; align-items: center; padding: 8px 14px; border-bottom: 1px solid ${borderColor}; background: #fef2f2;"><span style="font-size: 11px; font-weight: 600; color: #dc2626;">الخصم ${discountTypeLabel ? '(' + discountTypeLabel + ')' : ''}</span><span style="font-size: 13px; font-weight: 700; color: #dc2626; direction: ltr;">- ${new Intl.NumberFormat('en-US').format(discountAmount)} IQD</span></div>` : ''}
        ${hasIqd ? `<div style="display: flex; justify-content: space-between; align-items: center; padding: 12px 14px; background: ${darkHeaderBg};">
          <span style="font-size: 14px; font-weight: 800; color: #ffffff;">${bothCurrencies ? 'الإجمالي النهائي (IQD)' : 'الإجمالي النهائي'}</span>
          <span style="font-size: 18px; font-weight: 800; color: #ffffff; direction: ltr;">${new Intl.NumberFormat('en-US').format(finalTotal)} IQD</span>
        </div>` : ''}
        ${hasUsd ? `<div style="display: flex; justify-content: space-between; align-items: center; padding: 12px 14px; background: ${darkHeaderBg};${bothCurrencies ? ' border-top: 1px solid rgba(255,255,255,0.15);' : ''}">
          <span style="font-size: 14px; font-weight: 800; color: #ffffff;">${bothCurrencies ? 'الإجمالي النهائي (USD)' : 'الإجمالي النهائي'}</span>
          <span style="font-size: 18px; font-weight: 800; color: #ffffff; direction: ltr;">${fmtUsd(usdTotal)}</span>
        </div>` : ''}
        ${paymentHTML}
      </div>
    </div>

    <!-- Warranty -->
    ${warrantyHTML}

    <!-- Signatures + QR Code -->
    <div style="display: flex; justify-content: space-between; align-items: flex-end; gap: 24px; margin-top: auto; padding-top: 24px;">
      <div style="flex: 1; text-align: center;">
        <div style="height: 50px; border-bottom: 2px solid ${borderColor}; margin-bottom: 8px;"></div>
        <div style="font-size: 12px; color: ${textSecondary}; font-weight: 700;">توقيع البائع</div>
        <div style="font-size: 9px; color: #94a3b8; margin-top: 2px;">Seller Signature</div>
      </div>
      ${safeQr ? `
      <div style="flex-shrink: 0; text-align: center;">
        <img src="${safeQr}" style="width: 100px; height: 100px; border-radius: 6px; border: 1px solid #e2e8f0;" />
        <div style="font-size: 8px; color: #94a3b8; font-weight: 600; letter-spacing: 0.5px; margin-top: 4px;">QR VERIFICATION</div>
      </div>
      ` : ''}
      <div style="flex: 1; text-align: center;">
        <div style="height: 50px; border-bottom: 2px solid ${borderColor}; margin-bottom: 8px;"></div>
        <div style="font-size: 12px; color: ${textSecondary}; font-weight: 700;">توقيع المشتري</div>
        <div style="font-size: 9px; color: #94a3b8; margin-top: 2px;">Buyer Signature</div>
      </div>
    </div>

    <!-- Footer -->
    <div style="border-top: 2px solid ${accentColor}; padding-top: 12px; text-align: center; margin-top: 16px;">
      <div style="font-size: 14px; color: ${primaryColor}; font-weight: 700;">شكراً لتعاملكم معنا</div>
      <div style="font-size: 10px; color: ${textSecondary}; margin-top: 4px; direction: ltr; letter-spacing: 0.5px;">${escapeHtml((settings.storeNameEnglish || '').toUpperCase())} ${settings.phone ? '| ' + escapeHtml(settings.phone) : ''} ${settings.address ? '| ' + escapeHtml(settings.address) : ''}</div>
    </div>
  </div>
</body>
</html>`;
}

export function InvoiceModal({ entry, isOpen, onClose, onUpdatePhone, onReturnExchange, showReturnExchange = false }: InvoiceModalProps) {
  const uiCopy = useDisplayCopy();
  const { text, isRtl, locale, language } = useWorkspaceLanguage();
  const invoiceRef = useRef<HTMLDivElement>(null);
  const [businessSettings, setBusinessSettings] = useState<BusinessSettings>(defaultSettings);
  const [isGeneratingPDF, setIsGeneratingPDF] = useState(false);
  const [isEditingPhone, setIsEditingPhone] = useState(false);
  const [editedPhone, setEditedPhone] = useState(entry?.customerPhone || "");

  // Load business settings from cloud database via tRPC
  const { data: cloudSettings } = trpc.settings.getAll.useQuery(undefined, {
    enabled: isOpen,
  });

  // Update settings when cloud data loads
  useEffect(() => {
    if (cloudSettings) {
      setBusinessSettings({
        ...defaultSettings,
        storeNameArabic: cloudSettings.storeNameArabic || defaultSettings.storeNameArabic,
        storeNameEnglish: cloudSettings.storeNameEnglish || defaultSettings.storeNameEnglish,
        phone: cloudSettings.storePhone || defaultSettings.phone,
        address: cloudSettings.storeAddress || defaultSettings.address,
        logoUrl: cloudSettings.storeLogoUrl || defaultSettings.logoUrl,
        tagline: cloudSettings.storeTagline || defaultSettings.tagline,
        storeNumber: cloudSettings.storeNumber || defaultSettings.storeNumber,
      });
    }
  }, [cloudSettings]);

  // Sync edited phone when entry changes
  useEffect(() => {
    if (entry) {
      setEditedPhone(entry.customerPhone || "");
      setIsEditingPhone(false);
    }
  }, [entry]);

  if (!entry) return null;

  const invoiceNumber = formatInvoiceNumber(entry.invoiceNumber);
  const customerDisplayName = saleCustomerDisplayName(entry, locale ?? language);

  const handleSavePhone = () => {
    if (onUpdatePhone && entry) {
      onUpdatePhone(entry.id, editedPhone);
      setIsEditingPhone(false);
      toast.success(uiCopy("تم حفظ رقم الهاتف"));
    }
  };

  const handlePrint = async () => {
    if (!entry) return;
    const pdfSettings = { ...businessSettings, logoUrl: resolveStoreLogoUrl(businessSettings.logoUrl) };

    // Preserve the existing custom-image conversion; missing/platform logos stay omitted.
    if (pdfSettings.logoUrl && (pdfSettings.logoUrl.startsWith('http') || pdfSettings.logoUrl.startsWith('/'))) {
      try {
        const logoSrc = pdfSettings.logoUrl.startsWith('/') 
          ? `${window.location.origin}${pdfSettings.logoUrl}` 
          : pdfSettings.logoUrl;
        const response = await fetch(logoSrc);
        const blob = await response.blob();
        const logoBase64 = await new Promise<string>((resolve) => {
          const reader = new FileReader();
          reader.onloadend = () => resolve(reader.result as string);
          reader.readAsDataURL(blob);
        });
        if (logoBase64) pdfSettings.logoUrl = logoBase64;
      } catch (e) {
        console.warn('Could not fetch logo for print:', e);
      }
    }

    const qrDataUrl = await generateInvoiceQR(entry, pdfSettings.storeNameArabic || '');
    const htmlContent = generatePDFHTML(entry, pdfSettings, await loadCairoFont(), qrDataUrl, false, locale ?? language);
    
    const iframe = hardenExportFrame(document.createElement('iframe'));
    iframe.style.position = 'absolute';
    iframe.style.left = '-9999px';
    iframe.style.top = '0';
    iframe.style.width = '210mm';
    iframe.style.height = '350mm';
    iframe.style.border = 'none';
    document.body.appendChild(iframe);
    
    iframe.contentDocument?.open();
    iframe.contentDocument?.write(htmlContent);
    iframe.contentDocument?.close();
    
    iframe.onload = () => {
      setTimeout(() => {
        iframe.contentWindow?.print();
        setTimeout(() => {
          document.body.removeChild(iframe);
        }, 1000);
      }, 500);
    };
  };

  // Helper: convert an image URL to base64 data URL
  const imageToDataUrl = async (url: string): Promise<string> => {
    try {
      // For same-origin or data URLs, use canvas approach
      if (url.startsWith('data:')) return url;
      
      // Fetch the image as blob and convert to data URL
      const response = await fetch(url, { mode: 'cors' });
      const blob = await response.blob();
      return new Promise<string>((resolve) => {
        const reader = new FileReader();
        reader.onloadend = () => resolve(reader.result as string || '');
        reader.onerror = () => resolve('');
        reader.readAsDataURL(blob);
      });
    } catch {
      // If fetch fails, try via Image + canvas
      try {
        return new Promise<string>((resolve) => {
          const img = new Image();
          img.crossOrigin = 'anonymous';
          img.onload = () => {
            const canvas = document.createElement('canvas');
            canvas.width = img.naturalWidth;
            canvas.height = img.naturalHeight;
            const ctx = canvas.getContext('2d');
            ctx?.drawImage(img, 0, 0);
            resolve(canvas.toDataURL('image/png'));
          };
          img.onerror = () => resolve('');
          img.src = url;
        });
      } catch {
        return '';
      }
    }
  };

  const handleShareWhatsApp = async () => {
    if (!entry) return;
    try {
      toast.info(uiCopy("جاري تجهيز الصورة..."));
      
      // Use generatePDFHTML which has all inline hex colors (no oklch/Tailwind)
      const pdfSettings = { ...businessSettings, logoUrl: resolveStoreLogoUrl(businessSettings.logoUrl) };
      
      // Preserve the existing custom-image conversion; missing/platform logos stay omitted.
      if (pdfSettings.logoUrl && (pdfSettings.logoUrl.startsWith('http') || pdfSettings.logoUrl.startsWith('/'))) {
        try {
          const logoSrc = pdfSettings.logoUrl.startsWith('/') 
            ? `${window.location.origin}${pdfSettings.logoUrl}` 
            : pdfSettings.logoUrl;
          const logoBase64 = await imageToDataUrl(logoSrc);
          if (logoBase64) pdfSettings.logoUrl = logoBase64;
        } catch (e) {
          console.warn('Could not fetch logo for share:', e);
        }
      }
      
      // Generate QR code as data URL
      const qrDataUrl = await generateInvoiceQR(entry, pdfSettings.storeNameArabic || '');
      
      // Generate self-contained HTML with all inline styles (hex colors only, no oklch)
      const htmlContent = generatePDFHTML(entry, pdfSettings, await loadCairoFont(), qrDataUrl, false, locale ?? language);
      
      // Create a hidden iframe to render the HTML in isolation
      const iframe = hardenExportFrame(document.createElement('iframe'));
      iframe.style.position = 'fixed';
      iframe.style.left = '-9999px';
      iframe.style.top = '0';
      iframe.style.width = '794px';
      iframe.style.height = '1123px';
      iframe.style.border = 'none';
      document.body.appendChild(iframe);
      
      iframe.contentDocument?.open();
      iframe.contentDocument?.write(htmlContent);
      iframe.contentDocument?.close();
      
      // Wait for iframe content to fully render
      await new Promise<void>((resolve) => {
        iframe.onload = () => resolve();
        setTimeout(resolve, 2000);
      });
      
      // CRITICAL: Wait for fonts to be fully loaded inside the iframe
      if (iframe.contentDocument?.fonts) {
        await iframe.contentDocument.fonts.ready;
        await new Promise(resolve => setTimeout(resolve, 300));
      } else {
        await new Promise(resolve => setTimeout(resolve, 2000));
      }
      
      const iframeBody = iframe.contentDocument?.body;
      if (!iframeBody) {
        throw new Error('Could not access iframe content');
      }
      
      const captureWidth = 794;
      const captureHeight = iframeBody.scrollHeight || 1123;
      
      const { default: html2canvas } = await import("html2canvas");
      const canvas = await html2canvas(iframeBody, {
        scale: 2,
        useCORS: true,
        allowTaint: false,
        backgroundColor: '#ffffff',
        width: captureWidth,
        height: captureHeight,
        logging: false,
        imageTimeout: 10000,
      });
      
      document.body.removeChild(iframe);
      
      canvas.toBlob(async (blob) => {
        if (!blob) {
          toast.error(uiCopy("خطأ في تحويل الفاتورة"));
          return;
        }
        
        const file = new File([blob], `invoice-${entry.invoiceNumber || 'sale'}.png`, { type: 'image/png' });
        
        if (navigator.share && navigator.canShare({ files: [file] })) {
          try {
            await navigator.share({
              files: [file],
              title: uiCopy`فاتورة ${customerDisplayName}`,
              text: `فاتورة رقم ${entry.invoiceNumber || ''} - ${customerDisplayName}`,
            });
            toast.success(uiCopy("تم المشاركة بنجاح"));
          } catch (shareErr: any) {
            if (shareErr.name !== 'AbortError') {
              const url = URL.createObjectURL(blob);
              const a = document.createElement('a');
              a.href = url;
              a.download = `invoice-${entry.invoiceNumber || 'sale'}.png`;
              a.click();
              URL.revokeObjectURL(url);
              toast.success(uiCopy("تم تحميل صورة الفاتورة"));
            }
          }
        } else {
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = `invoice-${entry.invoiceNumber || 'sale'}.png`;
          a.click();
          URL.revokeObjectURL(url);
          toast.success(uiCopy("تم تحميل صورة الفاتورة"));
        }
      }, 'image/png', 0.95);
    } catch (error) {
      console.error('WhatsApp share error:', error);
      toast.error(uiCopy("حدث خطأ أثناء تجهيز الصورة"));
    }
  };

  const handleDownloadPDF = async () => {
    if (!entry) return;
    setIsGeneratingPDF(true);
    try {
      toast.info(uiCopy("جاري تجهيز PDF... اختر 'Save as PDF' أو 'حفظ كـ PDF' من نافذة الطباعة"));
      
      const pdfSettings = { ...businessSettings, logoUrl: resolveStoreLogoUrl(businessSettings.logoUrl) };
      
      // Preserve the existing custom-image conversion; missing/platform logos stay omitted.
      if (pdfSettings.logoUrl && (pdfSettings.logoUrl.startsWith('http') || pdfSettings.logoUrl.startsWith('/'))) {
        try {
          const logoSrc = pdfSettings.logoUrl.startsWith('/') 
            ? `${window.location.origin}${pdfSettings.logoUrl}` 
            : pdfSettings.logoUrl;
          const logoBase64 = await imageToDataUrl(logoSrc);
          if (logoBase64) pdfSettings.logoUrl = logoBase64;
        } catch (e) {
          console.warn('Could not fetch logo for PDF:', e);
        }
      }
      
      // Generate QR code as data URL
      const qrDataUrl = await generateInvoiceQR(entry, pdfSettings.storeNameArabic || '');
      
      // Generate self-contained HTML with all inline styles
      const htmlContent = generatePDFHTML(entry, pdfSettings, await loadCairoFont(), qrDataUrl, false, locale ?? language);
      
      // Create iframe and use browser's native print-to-PDF
      // This is the ONLY reliable way to render Arabic fonts correctly
      const iframe = hardenExportFrame(document.createElement('iframe'));
      iframe.style.position = 'absolute';
      iframe.style.left = '-9999px';
      iframe.style.top = '0';
      iframe.style.width = '210mm';
      iframe.style.height = '350mm';
      iframe.style.border = 'none';
      document.body.appendChild(iframe);
      
      iframe.contentDocument?.open();
      iframe.contentDocument?.write(htmlContent);
      iframe.contentDocument?.close();
      
      iframe.onload = () => {
        setTimeout(() => {
          iframe.contentWindow?.print();
          setTimeout(() => {
            document.body.removeChild(iframe);
          }, 1000);
        }, 500);
      };
      
      toast.success(uiCopy("تم فتح نافذة الطباعة - اختر 'Save as PDF'"));
    } catch (error) {
      console.error('PDF generation error:', error);
      const errMsg = error instanceof Error ? error.message : String(error);
      toast.error(uiCopy`حدث خطأ أثناء تجهيز PDF: ${errMsg}`);
    } finally {
      setIsGeneratingPDF(false);
    }
  };

  return (
    <Dialog open={isOpen} onOpenChange={onClose}>
      <DialogContent className="pearl-sales-invoice-dialog" dir={isRtl ? "rtl" : "ltr"}>
        <DialogHeader className="pearl-sales-invoice-heading">
          <DialogTitle>
            {text("مراجعة الفاتورة", "Invoice review")} <bdi dir="ltr">{invoiceNumber}</bdi>
          </DialogTitle>
          <DialogDescription>{text("راجع بيانات الفاتورة المسجلة. الطباعة والمشاركة لا تغيّران سجل البيع أو تنفذان تحصيلاً.", "Review the recorded invoice. Printing and sharing do not change the sale or collect funds.")}</DialogDescription>
        </DialogHeader>

        {/* Action Buttons */}
        <div className="pearl-sales-invoice-actions">
          {/* Phone Edit */}
          {onUpdatePhone && (
            <div className="pearl-sales-phone-edit">
              {isEditingPhone ? (
                <>
                  <input
                    type="tel"
                    value={editedPhone}
                    onChange={(e) => setEditedPhone(e.target.value)}
                    className="pearl-sales-phone-input"
                    dir="ltr"
                    aria-label={text("رقم هاتف الزبون", "Customer phone number")}
                    placeholder={text("رقم الهاتف", "Phone number")}
                  />
                  <Button size="sm" variant="default" onClick={handleSavePhone}>{text("حفظ", "Save")}</Button>
                  <Button size="sm" variant="ghost" onClick={() => setIsEditingPhone(false)}>{text("إلغاء", "Cancel")}</Button>
                </>
              ) : (
                <Button size="sm" variant="outline" onClick={() => setIsEditingPhone(true)}>
                  <Phone aria-hidden="true" />{entry.customerPhone ? <bdi dir="ltr">{entry.customerPhone}</bdi> : text("إضافة رقم هاتف", "Add phone number")}
                </Button>
              )}
            </div>
          )}

          <Button size="sm" variant="outline" onClick={handleShareWhatsApp}>
            <Share2 aria-hidden="true" />
            {text("مشاركة", "Share")}
          </Button>
          <Button size="sm" variant="default" className="pearl-sales-primary" onClick={handleDownloadPDF} disabled={isGeneratingPDF}>
            <Printer aria-hidden="true" />
            {isGeneratingPDF ? text("جاري التجهيز…", "Preparing…") : text("طباعة / PDF", "Print / PDF")}
          </Button>
        </div>

        <div className="pearl-sales-invoice-body">
        <aside className="pearl-sales-invoice-context" aria-label={text("بيانات الفاتورة المسجلة", "Recorded invoice context")}>
          <h3>{customerDisplayName}</h3>
          <dl>
            <div><dt>{text("منظم الفاتورة", "Seller")}</dt><dd>{entry.sellerName}</dd></div>
            <div><dt>{text("التاريخ", "Date")}</dt><dd><bdi dir="ltr">{entry.saleDate}</bdi></dd></div>
            {entry.customerPhone && <div><dt>{text("الهاتف", "Phone")}</dt><dd><bdi dir="ltr">{entry.customerPhone}</bdi></dd></div>}
            <div className="is-net"><dt>{text("صافي الفاتورة المحفوظ", "Stored invoice net")}</dt><dd><bdi dir="ltr">{entry.priceDinar.toLocaleString("en-US")} IQD</bdi></dd></div>
            {(entry.priceUSD || 0) > 0 && <div className="is-net"><dt>{text("صافي الفاتورة بالدولار", "Stored invoice net (USD)")}</dt><dd><bdi dir="ltr">{formatUSD(entry.priceUSD)}</bdi></dd></div>}
            {entry.discountAmount != null && entry.discountAmount > 0 && <div><dt>{text("الخصم المسجل", "Recorded discount")}</dt><dd><bdi dir="ltr">−{entry.discountAmount.toLocaleString("en-US")} IQD</bdi></dd></div>}
          </dl>
          <SalePaymentTags1221 entry={entry} locale={locale ?? language} />
          <SalePaymentTotals1221 entry={entry} locale={locale ?? language} />
          <p className="pearl-sales-review-note">{text("نسخة العميل تحتفظ بتنسيقها الأصلي. على الشاشة الصغيرة، مرّر المعاينة أفقياً لرؤية الورقة كاملة.", "The customer copy retains its original layout. On small screens, scroll horizontally to inspect the complete paper.")}</p>

        {/* Return/Exchange Actions */}
        {showReturnExchange && onReturnExchange && entry.items && entry.items.length > 0 && (
          <div className="pearl-sales-return-options">
            <h4>{text("إرجاع / استبدال", "Return / exchange")}</h4>
            <p>{text("اختر العنصر للمتابعة في الإجراء المستقل.", "Choose an item to continue in the separate workflow.")}</p>
            <div className="flex flex-wrap gap-2">
              {entry.items.map((item, idx) => (
                <Button
                  key={idx}
                  size="sm"
                  variant="outline"
                  onClick={() => onReturnExchange(entry, idx, item)}
                  disabled={entry.status === "voided" || !canReturnSaleItem(item)}
                >
                  <RotateCcw aria-hidden="true" />
                  {item.status === "returned" ? text("تم الإرجاع", "Returned") : (item.name || item.model || `${text("منتج", "Product")} ${idx + 1}`)}
                </Button>
              ))}
            </div>
          </div>
        )}
        </aside>

        {/* Invoice Preview */}
        <section className="pearl-sales-document-section" aria-label={text("معاينة نسخة العميل", "Customer copy preview")}>
          <h3><FileText aria-hidden="true" />{text("نسخة العميل — معاينة فقط", "Customer copy — preview only")}</h3>
          <div className="pearl-sales-document-scroll" tabIndex={0} role="region" aria-label={text("ورقة الفاتورة — قابلة للتمرير", "Invoice paper — scrollable")}>
          <div className="pearl-sales-document-paper" dir="rtl">
            <Invoice ref={invoiceRef} entry={entry} businessSettings={businessSettings} />
          </div>
          </div>
        </section>
        </div>
      </DialogContent>
    </Dialog>
  );
}
