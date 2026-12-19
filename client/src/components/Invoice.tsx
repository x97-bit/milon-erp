import { useDisplayCopy, useDisplayLocale } from "@/lib/displayCopy";
/**
 * Professional Invoice Preview - Enhanced Design
 * Elegant, clean layout with premium typography and spacing
 * Optimized for A4 printing with RTL Arabic support
 */

import { forwardRef } from "react";
import type { SalesEntry, SaleItem, WarrantyPeriod } from "@/types/sales";
import { getWarrantyDisplayText, calculateWarrantyEndDate } from "@/types/sales";
import type { BusinessSettings } from "@/hooks/useBusinessSettings";
import { InvoiceQRCode } from "./InvoiceQRCode";
import type { InvoiceQRData } from "./InvoiceQRCode";
import { resolveStoreLogoUrl } from "@shared/brand";
import { formatInvoiceNumber } from "@/lib/invoiceNumber";

interface InvoiceProps {
  entry: SalesEntry;
  businessSettings: BusinessSettings;
}

function formatDate(dateString: string): string {
  if (!dateString) {
    const date = new Date();
    return `${date.getDate().toString().padStart(2, '0')}/${(date.getMonth() + 1).toString().padStart(2, '0')}/${date.getFullYear()}`;
  }
  try {
    const date = new Date(dateString);
    return `${date.getDate().toString().padStart(2, '0')}/${(date.getMonth() + 1).toString().padStart(2, '0')}/${date.getFullYear()}`;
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
  return new Intl.NumberFormat("en-US").format(price) + " IQD";
}

function formatWarrantyEndDate(saleDate: string, period: WarrantyPeriod | undefined, days?: number): string {
  const endDate = calculateWarrantyEndDate(saleDate, period, days);
  if (!endDate) return "";
  return `${endDate.getDate().toString().padStart(2, '0')}/${(endDate.getMonth() + 1).toString().padStart(2, '0')}/${endDate.getFullYear()}`;
}

export const Invoice = forwardRef<HTMLDivElement, InvoiceProps>(
  ({ entry, businessSettings }, ref) => {
    const uiCopy = useDisplayCopy();
    const displayLocale = useDisplayLocale();
    const storeNameArabic = businessSettings.storeNameArabic || "";
    const storeNameEnglish = (businessSettings.storeNameEnglish || "").toUpperCase();
    // Merchant slots show only an owner-selected logo, never the platform default.
    const logoSrc = resolveStoreLogoUrl(businessSettings.logoUrl);
    
    const invoiceNumber = formatInvoiceNumber(entry.invoiceNumber);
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

    const hasIMEI = items.some(i => i.imei);
    const hasQuantity = items.some(i => (i.quantity || 1) > 1);
    
    // Discount
    const itemsSubtotal = items.reduce((sum, item) => item.exchangedOut === true ? sum : sum + (item.priceDinar || 0) * (item.quantity || 1), 0);
    const subtotal = entry.subtotalDinar || itemsSubtotal;
    const finalTotal = entry.priceDinar;
    const discountAmount = entry.discountAmount || (subtotal - finalTotal);
    const hasDiscount = discountAmount > 0;
    const discountTypeLabel = entry.discountType === "percentage" 
      ? `${entry.discountValue || 0}%` 
      : entry.discountType === "fixed" 
        ? `${formatDinar(entry.discountValue || 0)}` 
        : "";
    const totalQty = items.reduce((sum, item) => item.exchangedOut === true ? sum : sum + (item.quantity || 1), 0);
    // Partial sale: show what was paid at the counter and what stayed on the customer's account.
    const showPartial = entry.saleType === "partial" && (entry.paidNowDinar || 0) > 0 && (entry.remainingDinar || 0) > 0;

    // Premium Color Palette
    const primaryColor = '#000000';    // Deep navy
    const accentColor = '#000000';     // Royal blue
    const borderColor = '#000000';     // Soft slate border
    const headerBg = '#f0f0f0';        // Very light gray
    const darkHeaderBg = '#000000';    // Dark header for totals
    const textPrimary = '#000000';
    const textSecondary = '#333333';
    const successGreen = '#000000';

    return (
      <div
        ref={ref}
        dir="rtl"
        style={{
          width: "210mm",
          minHeight: "297mm",
          margin: "0 auto",
          backgroundColor: "#ffffff",
          fontFamily: displayLocale === "ckb" ? "'Milon Sorani', 'Cairo', sans-serif" : "'Cairo', 'Segoe UI', Arial, sans-serif",
          fontSize: "13px",
          color: textPrimary,
          position: "relative",
          display: "flex",
          flexDirection: "column",
          padding: "20px 24px",
          boxSizing: "border-box",
        }}
      >
        {/* ═══════════════ HEADER ═══════════════ */}
        <div style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          paddingBottom: "16px",
          borderBottom: `3px solid ${accentColor}`,
          marginBottom: "16px",
        }}>
          {/* Logo + Store Info */}
          <div style={{ display: "flex", alignItems: "center", gap: "16px" }}>
            {logoSrc && <div style={{
              width: "72px",
              height: "72px",
              borderRadius: "50%",
              overflow: "hidden",
              border: "none",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              backgroundColor: "#ffffff",
              flexShrink: 0,
              boxShadow: "0 2px 8px rgba(0,0,0,0.1)",
              padding: "6px",
            }}>
              <img
                src={logoSrc}
                alt="Store logo"
                crossOrigin="anonymous"
                style={{
                  maxHeight: "58px",
                  maxWidth: "58px",
                  objectFit: "contain",
                }}
              />
            </div>}
            <div>
              <div style={{ fontSize: "24px", fontWeight: 800, color: primaryColor, lineHeight: 1.2 }}>
                {storeNameArabic}
              </div>
              <div style={{ fontSize: "12px", fontWeight: 600, color: textSecondary, letterSpacing: "3px", direction: "ltr", textAlign: "right", marginTop: "2px" }}>
                {storeNameEnglish}
              </div>
              {businessSettings.phone && (
                <div style={{ fontSize: "11px", color: textSecondary, direction: "ltr", marginTop: "4px" }}>
                  Tel: {businessSettings.phone}
                </div>
              )}
              {businessSettings.address && (
                <div style={{ fontSize: "11px", color: textSecondary, marginTop: "2px" }}>
                  {businessSettings.address}
                </div>
              )}
            </div>
          </div>

          {/* Invoice Badge */}
          <div style={{ textAlign: "center" }}>
            <div style={{
              background: "#000",
              color: "#ffffff",
              padding: "10px 24px",
              borderRadius: "0",
              fontSize: "18px",
              fontWeight: 800,
              letterSpacing: "1px",
              boxShadow: "none",
            }}>{uiCopy("فاتورة مبيعات")}</div>
            <div style={{ fontSize: "10px", color: textSecondary, marginTop: "6px", fontWeight: 500 }}>Sales Invoice</div>
          </div>
        </div>

        {/* ═══════════════ INFO GRID ═══════════════ */}
        <div style={{
          display: "grid",
          gridTemplateColumns: "1fr 1fr",
          gap: "12px",
          marginBottom: "16px",
        }}>
          {/* Invoice Details Card */}
          <div style={{
            border: `1.5px solid ${borderColor}`,
            borderRadius: "0",
            overflow: "hidden",
          }}>
            <div style={{
              background: headerBg,
              padding: "6px 12px",
              borderBottom: `1px solid ${borderColor}`,
              fontSize: "11px",
              fontWeight: 700,
              color: accentColor,
              textTransform: "uppercase",
              letterSpacing: "0.5px",
            }}>{uiCopy("بيانات الفاتورة")}</div>
            <table style={{ width: "100%", borderCollapse: "collapse" }}>
              <tbody>
                <tr>
                  <td style={{ padding: "7px 12px", fontSize: "11px", color: textSecondary, fontWeight: 600, width: "40%", borderBottom: `1px solid ${borderColor}` }}>{uiCopy("رقم الفاتورة")}</td>
                  <td style={{ padding: "7px 12px", fontSize: "13px", fontWeight: 700, direction: "ltr", textAlign: "center", borderBottom: `1px solid ${borderColor}`, color: accentColor }}>{invoiceNumber}</td>
                </tr>
                <tr>
                  <td style={{ padding: "7px 12px", fontSize: "11px", color: textSecondary, fontWeight: 600, borderBottom: `1px solid ${borderColor}` }}>{uiCopy("التاريخ")}</td>
                  <td style={{ padding: "7px 12px", fontSize: "12px", fontWeight: 600, direction: "ltr", textAlign: "center", borderBottom: `1px solid ${borderColor}` }}>{formatDate(entry.saleDate)}</td>
                </tr>
                <tr>
                  <td style={{ padding: "7px 12px", fontSize: "11px", color: textSecondary, fontWeight: 600 }}>{uiCopy("الوقت")}</td>
                  <td style={{ padding: "7px 12px", fontSize: "12px", fontWeight: 600, direction: "ltr", textAlign: "center" }}>{formatTime(entry.saleDate)}</td>
                </tr>
                {businessSettings.storeNumber && (
                  <tr>
                    <td style={{ padding: "7px 12px", fontSize: "11px", color: textSecondary, fontWeight: 600, borderTop: `1px solid ${borderColor}` }}>{uiCopy("رقم المحل")}</td>
                    <td style={{ padding: "7px 12px", fontSize: "12px", fontWeight: 600, direction: "ltr", textAlign: "center", borderTop: `1px solid ${borderColor}` }}>{businessSettings.storeNumber}</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          {/* Customer & Seller Card */}
          <div style={{
            border: `1.5px solid ${borderColor}`,
            borderRadius: "0",
            overflow: "hidden",
          }}>
            <div style={{
              background: headerBg,
              padding: "6px 12px",
              borderBottom: `1px solid ${borderColor}`,
              fontSize: "11px",
              fontWeight: 700,
              color: accentColor,
              textTransform: "uppercase",
              letterSpacing: "0.5px",
            }}>{uiCopy("بيانات الأطراف")}</div>
            <table style={{ width: "100%", borderCollapse: "collapse" }}>
              <tbody>
                <tr>
                  <td style={{ padding: "7px 12px", fontSize: "11px", color: textSecondary, fontWeight: 600, width: "35%", borderBottom: `1px solid ${borderColor}` }}>{uiCopy("منظم الفاتورة")}</td>
                  <td style={{ padding: "7px 12px", fontSize: "13px", fontWeight: 600, borderBottom: `1px solid ${borderColor}` }}>{entry.sellerName}</td>
                </tr>
                <tr>
                  <td style={{ padding: "7px 12px", fontSize: "11px", color: textSecondary, fontWeight: 600, borderBottom: `1px solid ${borderColor}` }}>{uiCopy("اسم العميل")}</td>
                  <td style={{ padding: "7px 12px", fontSize: "13px", fontWeight: 700, borderBottom: `1px solid ${borderColor}` }}>{entry.customerName}</td>
                </tr>
                {entry.customerPhone && (
                  <tr>
                    <td style={{ padding: "7px 12px", fontSize: "11px", color: textSecondary, fontWeight: 600 }}>{uiCopy("هاتف العميل")}</td>
                    <td style={{ padding: "7px 12px", fontSize: "12px", fontWeight: 600, direction: "ltr", textAlign: "right" }}>{entry.customerPhone}</td>
                  </tr>
                )}
                {!entry.customerPhone && (
                  <tr>
                    <td style={{ padding: "7px 12px", fontSize: "11px", color: textSecondary, fontWeight: 600 }}></td>
                    <td style={{ padding: "7px 12px" }}></td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* ═══════════════ ITEMS TABLE ═══════════════ */}
        <div style={{
          border: `1.5px solid ${borderColor}`,
          borderRadius: "0",
          overflow: "hidden",
          marginBottom: "16px",
          flex: 1,
        }}>
          <table style={{ width: "100%", borderCollapse: "collapse" }}>
            <thead>
              <tr style={{ background: darkHeaderBg }}>
                <th style={{ padding: "10px 12px", fontWeight: 700, color: "#ffffff", textAlign: "center", fontSize: "12px", borderLeft: `1px solid rgba(255,255,255,0.1)` }}>#</th>
                <th style={{ padding: "10px 12px", fontWeight: 700, color: "#ffffff", textAlign: "right", fontSize: "12px", borderLeft: `1px solid rgba(255,255,255,0.1)` }}>{uiCopy("اسم المادة")}</th>
                {hasIMEI && <th style={{ padding: "10px 12px", fontWeight: 700, color: "#ffffff", textAlign: "center", fontSize: "12px", borderLeft: `1px solid rgba(255,255,255,0.1)` }}>IMEI</th>}
                <th style={{ padding: "10px 12px", fontWeight: 700, color: "#ffffff", textAlign: "center", fontSize: "12px", borderLeft: `1px solid rgba(255,255,255,0.1)` }}>{uiCopy("اللون")}</th>
                {hasQuantity && <th style={{ padding: "10px 12px", fontWeight: 700, color: "#ffffff", textAlign: "center", fontSize: "12px", borderLeft: `1px solid rgba(255,255,255,0.1)` }}>{uiCopy("الكمية")}</th>}
                <th style={{ padding: "10px 12px", fontWeight: 700, color: "#ffffff", textAlign: "center", fontSize: "12px", borderLeft: `1px solid rgba(255,255,255,0.1)` }}>{uiCopy("سعر الوحدة")}</th>
                <th style={{ padding: "10px 12px", fontWeight: 700, color: "#ffffff", textAlign: "center", fontSize: "12px" }}>{uiCopy("المبلغ الكلي")}</th>
              </tr>
            </thead>
            <tbody>
              {items.map((item, index) => {
                const qty = item.quantity || 1;
                const unitPrice = item.priceDinar;
                const totalPrice = unitPrice * qty;
                const isEven = index % 2 === 0;
                return (
                  <tr key={index} data-exchanged-out={item.exchangedOut === true ? "true" : undefined} style={{ background: isEven ? "#ffffff" : headerBg }}>
                    <td style={{ padding: "9px 12px", textAlign: "center", fontSize: "12px", fontWeight: 600, color: textSecondary, borderBottom: `1px solid ${borderColor}`, borderLeft: `1px solid ${borderColor}` }}>
                      {index + 1}
                    </td>
                    <td style={{ padding: "9px 12px", textAlign: "right", fontSize: "13px", fontWeight: 600, borderBottom: `1px solid ${borderColor}`, borderLeft: `1px solid ${borderColor}` }}>
                      {item.name || item.model || "-"}
                      {item.exchangedOut === true && <div style={{ fontSize: "11px", fontWeight: 400 }}>{uiCopy("مستبدل — للتوثيق فقط (ليس بيعاً جديداً)")}</div>}
                    </td>
                    {hasIMEI && (
                      <td style={{ padding: "9px 12px", textAlign: "center", fontSize: "10px", fontFamily: "'Courier New', monospace", direction: "ltr", borderBottom: `1px solid ${borderColor}`, borderLeft: `1px solid ${borderColor}`, color: textSecondary }}>
                        {item.imei || "-"}
                      </td>
                    )}
                    <td style={{ padding: "9px 12px", textAlign: "center", fontSize: "12px", borderBottom: `1px solid ${borderColor}`, borderLeft: `1px solid ${borderColor}` }}>
                      {item.color || "-"}
                    </td>
                    {hasQuantity && (
                      <td style={{ padding: "9px 12px", textAlign: "center", fontSize: "13px", fontWeight: 700, borderBottom: `1px solid ${borderColor}`, borderLeft: `1px solid ${borderColor}` }}>
                        {qty}
                      </td>
                    )}
                    <td style={{ padding: "9px 12px", textAlign: "center", fontSize: "12px", fontWeight: 600, direction: "ltr", borderBottom: `1px solid ${borderColor}`, borderLeft: `1px solid ${borderColor}` }}>
                      {item.exchangedOut === true ? "—" : `${new Intl.NumberFormat("en-US").format(unitPrice)} IQD`}
                    </td>
                    <td style={{ padding: "9px 12px", textAlign: "center", fontSize: "13px", fontWeight: 700, direction: "ltr", borderBottom: `1px solid ${borderColor}` }}>
                      {item.exchangedOut === true ? "—" : `${new Intl.NumberFormat("en-US").format(totalPrice)} IQD`}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* ═══════════════ TOTALS SECTION ═══════════════ */}
        <div style={{
          display: "grid",
          gridTemplateColumns: "1fr 1fr",
          gap: "12px",
          marginBottom: "16px",
        }}>
          {/* Quantity Summary */}
          <div style={{
            border: `1.5px solid ${borderColor}`,
            borderRadius: "0",
            padding: "12px 16px",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            background: headerBg,
          }}>
            <span style={{ fontSize: "12px", fontWeight: 600, color: textSecondary }}>{uiCopy("إجمالي الكمية")}</span>
            <span style={{ fontSize: "18px", fontWeight: 800, color: primaryColor }}>{totalQty}</span>
          </div>

          {/* Financial Summary */}
          <div style={{
            border: `1.5px solid ${borderColor}`,
            borderRadius: "0",
            overflow: "hidden",
          }}>
            {/* Subtotal */}
            <div style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              padding: "8px 14px",
              borderBottom: `1px solid ${borderColor}`,
              background: headerBg,
            }}>
              <span style={{ fontSize: "11px", fontWeight: 600, color: textSecondary }}>{uiCopy("المجموع الفرعي")}</span>
              <span style={{ fontSize: "13px", fontWeight: 700, direction: "ltr" }}>{new Intl.NumberFormat("en-US").format(subtotal)} IQD</span>
            </div>

            {/* Discount */}
            {hasDiscount && (
              <div style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                padding: "8px 14px",
                borderBottom: `1px solid ${borderColor}`,
                background: "#fef2f2",
              }}>
                <span style={{ fontSize: "11px", fontWeight: 600, color: "#dc2626" }}>{uiCopy("الخصم ")}{discountTypeLabel && `(${discountTypeLabel})`}
                </span>
                <span style={{ fontSize: "13px", fontWeight: 700, color: "#dc2626", direction: "ltr" }}>
                  - {new Intl.NumberFormat("en-US").format(discountAmount)} IQD
                </span>
              </div>
            )}

            {/* Grand Total */}
            <div style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              padding: "12px 14px",
              background: darkHeaderBg,
            }}>
              <span style={{ fontSize: "14px", fontWeight: 800, color: "#ffffff" }}>{uiCopy("الإجمالي النهائي")}</span>
              <span style={{ fontSize: "18px", fontWeight: 800, color: "#ffffff", direction: "ltr" }}>
                {new Intl.NumberFormat("en-US").format(finalTotal)} IQD
              </span>
            </div>

            {/* Partial payment split */}
            {showPartial && (
              <>
                <div style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  padding: "8px 14px",
                  borderTop: `1px solid ${borderColor}`,
                }}>
                  <span style={{ fontSize: "12px", fontWeight: 700 }}>{uiCopy("الدفعة المقدمة عند البيع")}</span>
                  <span style={{ fontSize: "13px", fontWeight: 700, direction: "ltr" }}>{new Intl.NumberFormat("en-US").format(entry.paidNowDinar || 0)} IQD</span>
                </div>
                <div style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  padding: "8px 14px",
                  borderTop: `1px solid ${borderColor}`,
                  background: headerBg,
                }}>
                  <span style={{ fontSize: "12px", fontWeight: 700 }}>{uiCopy("صافي المسجل على حساب الدين")}</span>
                  <span style={{ fontSize: "13px", fontWeight: 800, direction: "ltr" }}>{new Intl.NumberFormat("en-US").format(entry.remainingDinar || 0)} IQD</span>
                </div>
              </>
            )}
          </div>
        </div>

        {/* ═══════════════ WARRANTY SECTION ═══════════════ */}
        {entry.warrantyDays && entry.warrantyDays > 0 && (
          <div style={{
            border: `1.5px solid ${successGreen}`,
            borderRadius: "0",
            overflow: "hidden",
            marginBottom: "16px",
          }}>
            <div style={{
              background: "#ecfdf5",
              padding: "6px 12px",
              borderBottom: `1px solid ${successGreen}`,
              display: "flex",
              alignItems: "center",
              gap: "6px",
            }}>
              <span style={{ fontSize: "14px" }}>🛡️</span>
              <span style={{ fontSize: "12px", fontWeight: 700, color: successGreen }}>{uiCopy("شهادة الضمان")}</span>
              <span style={{ fontSize: "10px", color: textSecondary, marginRight: "auto" }}>Warranty Certificate</span>
            </div>
            <div style={{ padding: "10px 14px" }}>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "8px", marginBottom: "8px" }}>
                <div>
                  <span style={{ fontSize: "10px", color: textSecondary, display: "block" }}>{uiCopy("فترة الضمان")}</span>
                  <span style={{ fontSize: "13px", fontWeight: 700 }}>{getWarrantyDisplayText(entry.warrantyPeriod, entry.warrantyDays)}</span>
                </div>
                <div>
                  <span style={{ fontSize: "10px", color: textSecondary, display: "block" }}>{uiCopy("تاريخ الانتهاء")}</span>
                  <span style={{ fontSize: "13px", fontWeight: 700, direction: "ltr", display: "inline-block" }}>
                    {formatWarrantyEndDate(entry.saleDate, entry.warrantyPeriod, entry.warrantyDays)}
                  </span>
                </div>
              </div>
              {entry.warrantyNotes && (
                <div style={{ fontSize: "11px", color: textSecondary, padding: "6px 0", borderTop: `1px dashed ${borderColor}` }}>
                  <strong>{uiCopy("ملاحظات:")}</strong> {entry.warrantyNotes}
                </div>
              )}
              <div style={{ fontSize: "10px", color: textSecondary, borderTop: `1px dashed ${borderColor}`, paddingTop: "6px", lineHeight: 1.6 }}>{uiCopy("• الضمان لا يشمل الأعطال الناتجة عن سوء الاستخدام أو السقوط أو الماء")}<br />{uiCopy("• يجب إحضار هذه الفاتورة عند طلب خدمة الضمان")}</div>
            </div>
          </div>
        )}

        {/* ═══════════════ SIGNATURES + QR CODE ═══════════════ */}
        <div style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "flex-end",
          gap: "24px",
          marginTop: "auto",
          paddingTop: "24px",
        }}>
          {/* Seller Signature */}
          <div style={{ flex: 1, textAlign: "center" }}>
            <div style={{ height: "50px", borderBottom: `2px solid ${borderColor}`, marginBottom: "8px" }}></div>
            <div style={{ fontSize: "12px", color: textSecondary, fontWeight: 700 }}>{uiCopy("توقيع البائع")}</div>
            <div style={{ fontSize: "9px", color: "#94a3b8", marginTop: "2px" }}>Seller Signature</div>
          </div>

          {/* QR Code - Center */}
          <div style={{ flexShrink: 0 }}>
            <InvoiceQRCode
              data={{
                invoiceNumber,
                date: formatDate(entry.saleDate),
                customerName: entry.customerName,
                totalAmount: finalTotal,
                currency: "IQD",
                storeName: storeNameArabic,
                sellerName: entry.sellerName,
                itemsCount: totalQty,
              } as InvoiceQRData}
              size={100}
            />
          </div>

          {/* Buyer Signature */}
          <div style={{ flex: 1, textAlign: "center" }}>
            <div style={{ height: "50px", borderBottom: `2px solid ${borderColor}`, marginBottom: "8px" }}></div>
            <div style={{ fontSize: "12px", color: textSecondary, fontWeight: 700 }}>{uiCopy("توقيع المشتري")}</div>
            <div style={{ fontSize: "9px", color: "#94a3b8", marginTop: "2px" }}>Buyer Signature</div>
          </div>
        </div>

        {/* ═══════════════ FOOTER ═══════════════ */}
        <div style={{
          borderTop: `2px solid ${accentColor}`,
          paddingTop: "12px",
          textAlign: "center",
          marginTop: "16px",
        }}>
          <div style={{ fontSize: "14px", color: primaryColor, fontWeight: 700 }}>{uiCopy("شكراً لتعاملكم معنا")}</div>
          <div style={{ fontSize: "10px", color: textSecondary, marginTop: "4px", direction: "ltr", letterSpacing: "0.5px" }}>
            {storeNameEnglish} {businessSettings.phone ? `| ${businessSettings.phone}` : ''} {businessSettings.address ? `| ${businessSettings.address}` : ''}
          </div>
        </div>
      </div>
    );
  }
);

Invoice.displayName = "Invoice";
