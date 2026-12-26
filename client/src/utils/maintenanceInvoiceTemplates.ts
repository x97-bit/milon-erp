/**
 * Professional Maintenance Invoice Templates
 * Matching the DAN ERP Sales Invoice design language:
 * - A4 format with proper print CSS (no overflow:hidden cutoff)
 * - Info grid cards with bordered sections
 * - Dark header table for items
 * - Gradient badge for invoice type
 * - Store number support
 * - Cairo font via Google Fonts CDN
 */

import type { BusinessSettings } from "@/hooks/useBusinessSettings";
import { resolveStoreLogoUrl } from '@shared/brand';
import { businessDate } from "@shared/businessDate";
import { readSimpleMaintenanceSnapshot } from "@shared/simpleMaintenance";

// Shared color palette (matches sales invoice)
const COLORS = {
  primary: '#0f172a',
  accent: '#1e40af',
  border: '#cbd5e1',
  headerBg: '#f8fafc',
  darkHeader: '#1e293b',
  textSecondary: '#64748b',
  success: '#059669',
  warning: '#d97706',
  danger: '#dc2626',
};

function formatDateEN(dateString: string): string {
  if (!dateString) {
    const d = new Date();
    return `${d.getDate()}/${d.getMonth() + 1}/${d.getFullYear()}`;
  }
  try {
    const d = new Date(dateString);
    return `${d.getDate()}/${d.getMonth() + 1}/${d.getFullYear()}`;
  } catch {
    return dateString;
  }
}

function formatTimeEN(dateString?: string): string {
  try {
    const d = dateString ? new Date(dateString) : new Date();
    const h = d.getHours();
    const m = d.getMinutes().toString().padStart(2, '0');
    const ampm = h >= 12 ? 'PM' : 'AM';
    return `${h % 12 || 12}:${m} ${ampm}`;
  } catch {
    return '';
  }
}

function baseStyles(): string {
  return `
    @import url('https://fonts.googleapis.com/css2?family=Cairo:wght@400;600;700;800&display=swap');
    * { margin: 0; padding: 0; box-sizing: border-box; }
    body {
      font-family: 'Cairo', Arial, sans-serif;
      background: #fff;
      color: ${COLORS.primary};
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
    .no-print { display: none !important; }
  `;
}

function headerHTML(settings: BusinessSettings, badgeText: string, badgeSubtext: string, badgeColor?: string): string {
  const storeName = settings.storeNameArabic || '';
  const storeNameEn = (settings.storeNameEnglish || '').toUpperCase();
  // Omit known platform defaults from the merchant-owned image slot.
  const logoUrl = resolveStoreLogoUrl(settings.logoUrl);
  const bgColor = badgeColor || COLORS.accent;

  return `
    <div style="display:flex;align-items:center;justify-content:space-between;padding-bottom:16px;border-bottom:3px solid ${bgColor};margin-bottom:16px;">
      <div style="display:flex;align-items:center;gap:16px;">
        ${logoUrl ? `<div style="width:80px;height:80px;border-radius:12px;overflow:hidden;border:2px solid ${COLORS.border};display:flex;align-items:center;justify-content:center;background:${COLORS.headerBg};flex-shrink:0;"><img src="${logoUrl}" alt="Store logo" style="max-height:72px;max-width:72px;object-fit:contain;" onerror="this.parentElement.style.display='none'" /></div>` : ''}
        <div>
          <div style="font-size:24px;font-weight:800;color:${COLORS.primary};line-height:1.2;">${storeName}</div>
          <div style="font-size:12px;font-weight:600;color:${COLORS.textSecondary};letter-spacing:3px;direction:ltr;text-align:right;margin-top:2px;">${storeNameEn}</div>
          ${settings.phone ? `<div style="font-size:11px;color:${COLORS.textSecondary};direction:ltr;margin-top:4px;">Tel: ${settings.phone}</div>` : ''}
          ${settings.address ? `<div style="font-size:11px;color:${COLORS.textSecondary};margin-top:2px;">${settings.address}</div>` : ''}
        </div>
      </div>
      <div style="text-align:center;">
        <div style="background:linear-gradient(135deg,${bgColor},${bgColor === COLORS.accent ? '#1e3a8a' : bgColor});color:#ffffff;padding:10px 24px;border-radius:8px;font-size:18px;font-weight:800;letter-spacing:1px;box-shadow:0 2px 8px rgba(0,0,0,0.15);">${badgeText}</div>
        <div style="font-size:10px;color:${COLORS.textSecondary};margin-top:6px;font-weight:500;">${badgeSubtext}</div>
      </div>
    </div>
  `;
}

function infoCardHTML(title: string, rows: Array<{ label: string; value: string; highlight?: boolean }>): string {
  const rowsHTML = rows.map((r, i) => `
    <tr>
      <td style="padding:7px 12px;font-size:11px;color:${COLORS.textSecondary};font-weight:600;width:40%;${i < rows.length - 1 ? `border-bottom:1px solid ${COLORS.border};` : ''}">${r.label}</td>
      <td style="padding:7px 12px;font-size:13px;font-weight:${r.highlight ? '700' : '600'};${r.highlight ? `color:${COLORS.accent};` : ''}direction:ltr;text-align:center;${i < rows.length - 1 ? `border-bottom:1px solid ${COLORS.border};` : ''}">${r.value}</td>
    </tr>
  `).join('');

  return `
    <div style="border:1.5px solid ${COLORS.border};border-radius:8px;overflow:hidden;">
      <div style="background:${COLORS.headerBg};padding:6px 12px;border-bottom:1px solid ${COLORS.border};font-size:11px;font-weight:700;color:${COLORS.accent};letter-spacing:0.5px;">${title}</div>
      <table style="width:100%;border-collapse:collapse;">
        <tbody>${rowsHTML}</tbody>
      </table>
    </div>
  `;
}

function signaturesHTML(): string {
  return `
    <div style="display:flex;justify-content:space-between;align-items:flex-end;gap:24px;margin-top:auto;padding-top:24px;">
      <div style="flex:1;text-align:center;">
        <div style="height:50px;border-bottom:2px solid ${COLORS.border};margin-bottom:8px;"></div>
        <div style="font-size:12px;color:${COLORS.textSecondary};font-weight:700;">توقيع المحل</div>
        <div style="font-size:9px;color:#94a3b8;margin-top:2px;">Store Signature</div>
      </div>
      <div style="flex:1;text-align:center;">
        <div style="height:50px;border-bottom:2px solid ${COLORS.border};margin-bottom:8px;"></div>
        <div style="font-size:12px;color:${COLORS.textSecondary};font-weight:700;">توقيع الزبون</div>
        <div style="font-size:9px;color:#94a3b8;margin-top:2px;">Customer Signature</div>
      </div>
    </div>
  `;
}

function footerHTML(settings: BusinessSettings): string {
  const storeName = settings.storeNameArabic || '';
  const storeNameEn = (settings.storeNameEnglish || '').toUpperCase();
  return `
    <div style="border-top:2px solid ${COLORS.accent};padding-top:12px;text-align:center;margin-top:16px;">
      <div style="font-size:14px;color:${COLORS.primary};font-weight:700;">شكراً لثقتكم بنا</div>
      <div style="font-size:10px;color:${COLORS.textSecondary};margin-top:4px;direction:ltr;letter-spacing:0.5px;">${storeNameEn} ${settings.phone ? '| ' + settings.phone : ''} ${settings.address ? '| ' + settings.address : ''}</div>
    </div>
  `;
}

function termsHTML(items: string[]): string {
  const listItems = items.map(t => `<li style="font-size:11px;color:#555;padding:3px 0;padding-right:15px;position:relative;line-height:1.6;"><span style="position:absolute;right:0;color:${COLORS.primary};font-weight:bold;">•</span>${t}</li>`).join('');
  return `
    <div style="border:1.5px solid ${COLORS.border};border-radius:8px;overflow:hidden;margin-bottom:16px;">
      <div style="background:${COLORS.headerBg};padding:6px 12px;border-bottom:1px solid ${COLORS.border};font-size:11px;font-weight:700;color:${COLORS.accent};">الشروط والأحكام</div>
      <div style="padding:10px 14px;">
        <ul style="list-style:none;padding:0;margin:0;">${listItems}</ul>
      </div>
    </div>
  `;
}

function wrapInvoice(content: string, title: string): string {
  return `<!DOCTYPE html>
<html dir="rtl" lang="ar">
<head>
  <meta charset="UTF-8">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src https: data:; style-src 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; script-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'">
  <title>${title}</title>
  <style>${baseStyles()}</style>
</head>
<body>
  <div class="invoice-container">
    ${content}
  </div>
</body>
</html>`;
}

// ═══════════════════════════════════════════════════════════════
// 1. SINGLE DEVICE INTAKE RECEIPT (إيصال استلام جهاز للصيانة)
// ═══════════════════════════════════════════════════════════════
export function generateIntakeReceipt(item: any, settings: BusinessSettings): string {
  const receiptNumber = `MNT-${item.id.slice(0, 8).toUpperCase()}`;
  const receiptDate = item.receivedDate || businessDate();

  const content = `
    ${headerHTML(settings, 'إيصال استلام صيانة', 'Maintenance Intake Receipt')}

    ${trackingIdentityHTML(item.id)}

    <!-- Info Grid -->
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-bottom:16px;">
      ${infoCardHTML('بيانات الإيصال', [
        { label: 'رقم الإيصال', value: receiptNumber, highlight: true },
        { label: 'تاريخ الاستلام', value: formatDateEN(receiptDate) },
        { label: 'الوقت', value: formatTimeEN() },
        ...(settings.storeNumber ? [{ label: 'رقم المحل', value: settings.storeNumber }] : []),
      ])}
      ${infoCardHTML('بيانات الزبون', [
        { label: 'اسم الزبون', value: item.customerName, highlight: true },
        { label: 'رقم الهاتف', value: item.customerPhone || 'غير محدد' },
        ...(item.technicianName ? [{ label: 'الفني المسؤول', value: item.technicianName }] : []),
      ])}
    </div>

    <!-- Device Info Table -->
    <div style="border:1.5px solid ${COLORS.border};border-radius:8px;overflow:hidden;margin-bottom:16px;">
      <table style="width:100%;border-collapse:collapse;">
        <thead>
          <tr style="background:${COLORS.darkHeader};">
            <th style="padding:10px 12px;font-weight:700;color:#ffffff;text-align:right;font-size:12px;border-left:1px solid rgba(255,255,255,0.1);">الموديل</th>
            <th style="padding:10px 12px;font-weight:700;color:#ffffff;text-align:center;font-size:12px;border-left:1px solid rgba(255,255,255,0.1);">اللون</th>
            <th style="padding:10px 12px;font-weight:700;color:#ffffff;text-align:center;font-size:12px;">IMEI</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td style="padding:9px 12px;font-size:13px;font-weight:600;border-bottom:1px solid ${COLORS.border};border-left:1px solid ${COLORS.border};">${item.deviceModel}</td>
            <td style="padding:9px 12px;font-size:13px;text-align:center;border-bottom:1px solid ${COLORS.border};border-left:1px solid ${COLORS.border};">${item.deviceColor || '-'}</td>
            <td style="padding:9px 12px;font-size:11px;text-align:center;direction:ltr;font-family:'Courier New',monospace;border-bottom:1px solid ${COLORS.border};">${item.deviceImei || '-'}</td>
          </tr>
        </tbody>
      </table>
    </div>

    <!-- Issue Description -->
    <div style="border:1.5px solid ${COLORS.border};border-radius:8px;overflow:hidden;margin-bottom:16px;">
      <div style="background:${COLORS.headerBg};padding:6px 12px;border-bottom:1px solid ${COLORS.border};font-size:11px;font-weight:700;color:${COLORS.accent};">وصف المشكلة / العطل</div>
      <div style="padding:12px 14px;font-size:13px;line-height:1.8;color:#333;">${item.issueDescription || 'غير محدد'}</div>
    </div>

    <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-bottom:16px;">
      ${infoCardHTML('حالة الجهاز عند الاستلام', [
        { label: 'الشاشة', value: safe(item.intakeScreenCondition || 'غير موثق') },
        { label: 'الهيكل', value: safe(item.intakeBodyCondition || 'غير موثق') },
        { label: 'التشغيل', value: item.intakePowersOn ? 'يعمل' : 'لا يعمل/غير مؤكد' },
        { label: 'مؤشر السوائل', value: item.intakeLiquidDamage ? 'موجود' : 'غير موجود' },
        { label: 'الملحقات', value: safe(jsonList(item.intakeAccessories).join('، ') || 'لا توجد') },
      ])}
      ${infoCardHTML('إقرارات الخصوصية', [
        { label: 'إقرار الخصوصية', value: item.privacyAcknowledged ? 'مؤكد' : 'غير مؤكد', highlight: Boolean(item.privacyAcknowledged) },
        { label: 'النسخة الاحتياطية', value: item.backupConfirmed ? 'مؤكدة' : 'غير مؤكدة' },
        { label: 'إزالة SIM', value: item.simRemovedConfirmed ? 'مؤكدة' : 'غير مؤكدة' },
        { label: 'وضع الصيانة', value: item.repairModeConfirmed ? 'مؤكد' : 'غير مؤكد' },
      ])}
    </div>

    ${item.notes ? `
    <div style="border:1.5px solid ${COLORS.border};border-radius:8px;overflow:hidden;margin-bottom:16px;">
      <div style="background:${COLORS.headerBg};padding:6px 12px;border-bottom:1px solid ${COLORS.border};font-size:11px;font-weight:700;color:${COLORS.accent};">ملاحظات</div>
      <div style="padding:12px 14px;font-size:13px;line-height:1.8;color:#555;">${item.notes}</div>
    </div>` : ''}

    ${termsHTML([
      'يتم تحديد تكلفة الصيانة بعد الفحص وإبلاغ الزبون قبل البدء بالعمل',
      'المحل غير مسؤول عن أي بيانات مخزنة على الجهاز',
      'يجب استلام الجهاز خلال 30 يوم من تاريخ إكمال الصيانة',
      'الإيصال مطلوب عند استلام الجهاز',
      'لا يتم استرجاع المبلغ بعد إتمام الصيانة',
    ])}

    ${signaturesHTML()}
    ${footerHTML(settings)}
  `;

  return wrapInvoice(content, `إيصال استلام جهاز - ${receiptNumber}`);
}

// ═══════════════════════════════════════════════════════════════
// 2. GROUPED INTAKE RECEIPT (إيصال استلام أجهزة متعددة)
// ═══════════════════════════════════════════════════════════════
export function generateGroupedIntakeReceipt(data: {
  customerName: string;
  customerPhone: string;
  receivedDate: string;
  technicianName: string;
  devices: Array<{ deviceModel: string; deviceColor: string; deviceImei: string; issueDescription: string; notes: string }>;
}, settings: BusinessSettings): string {
  const receiptNumber = `GRP-${Date.now().toString(36).toUpperCase()}`;

  const devicesRows = data.devices.map((device, index) => `
    <tr style="${index % 2 !== 0 ? `background:${COLORS.headerBg};` : ''}">
      <td style="padding:9px 12px;border-bottom:1px solid ${COLORS.border};border-left:1px solid ${COLORS.border};text-align:center;font-size:12px;font-weight:600;color:${COLORS.textSecondary};">${index + 1}</td>
      <td style="padding:9px 12px;border-bottom:1px solid ${COLORS.border};border-left:1px solid ${COLORS.border};font-size:13px;font-weight:600;">${device.deviceModel}</td>
      <td style="padding:9px 12px;border-bottom:1px solid ${COLORS.border};border-left:1px solid ${COLORS.border};text-align:center;font-size:12px;">${device.deviceColor || '-'}</td>
      <td style="padding:9px 12px;border-bottom:1px solid ${COLORS.border};border-left:1px solid ${COLORS.border};text-align:center;font-size:10px;direction:ltr;font-family:'Courier New',monospace;color:${COLORS.textSecondary};">${device.deviceImei || '-'}</td>
      <td style="padding:9px 12px;border-bottom:1px solid ${COLORS.border};font-size:12px;">${device.issueDescription || '-'}</td>
    </tr>
  `).join('');

  const content = `
    ${headerHTML(settings, 'إيصال استلام أجهزة', 'Multi-Device Intake Receipt')}

    <!-- Info Grid -->
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-bottom:16px;">
      ${infoCardHTML('بيانات الإيصال', [
        { label: 'رقم الإيصال', value: receiptNumber, highlight: true },
        { label: 'تاريخ الاستلام', value: formatDateEN(data.receivedDate) },
        { label: 'عدد الأجهزة', value: String(data.devices.length) },
        ...(settings.storeNumber ? [{ label: 'رقم المحل', value: settings.storeNumber }] : []),
      ])}
      ${infoCardHTML('بيانات الزبون', [
        { label: 'اسم الزبون', value: data.customerName, highlight: true },
        { label: 'رقم الهاتف', value: data.customerPhone || 'غير محدد' },
        ...(data.technicianName ? [{ label: 'الفني المسؤول', value: data.technicianName }] : []),
      ])}
    </div>

    <!-- Devices Table -->
    <div style="border:1.5px solid ${COLORS.border};border-radius:8px;overflow:hidden;margin-bottom:16px;flex:1;">
      <table style="width:100%;border-collapse:collapse;">
        <thead>
          <tr style="background:${COLORS.darkHeader};">
            <th style="padding:10px 12px;font-weight:700;color:#ffffff;text-align:center;font-size:12px;border-left:1px solid rgba(255,255,255,0.1);">#</th>
            <th style="padding:10px 12px;font-weight:700;color:#ffffff;text-align:right;font-size:12px;border-left:1px solid rgba(255,255,255,0.1);">الموديل</th>
            <th style="padding:10px 12px;font-weight:700;color:#ffffff;text-align:center;font-size:12px;border-left:1px solid rgba(255,255,255,0.1);">اللون</th>
            <th style="padding:10px 12px;font-weight:700;color:#ffffff;text-align:center;font-size:12px;border-left:1px solid rgba(255,255,255,0.1);">IMEI</th>
            <th style="padding:10px 12px;font-weight:700;color:#ffffff;text-align:right;font-size:12px;">المشكلة</th>
          </tr>
        </thead>
        <tbody>
          ${devicesRows}
        </tbody>
      </table>
    </div>

    <!-- Total Devices Badge -->
    <div style="border:1.5px solid ${COLORS.border};border-radius:8px;padding:12px 16px;display:flex;align-items:center;justify-content:space-between;background:${COLORS.headerBg};margin-bottom:16px;">
      <span style="font-size:12px;font-weight:600;color:${COLORS.textSecondary};">إجمالي الأجهزة المستلمة</span>
      <span style="font-size:18px;font-weight:800;color:${COLORS.primary};">${data.devices.length}</span>
    </div>

    ${termsHTML([
      'يتم تحديد تكلفة الصيانة بعد الفحص وإبلاغ الزبون قبل البدء بالعمل',
      'المحل غير مسؤول عن أي بيانات مخزنة على الجهاز',
      'يجب استلام الأجهزة خلال 30 يوم من تاريخ إكمال الصيانة',
      'الإيصال مطلوب عند استلام الأجهزة',
      'لا يتم استرجاع المبلغ بعد إتمام الصيانة',
    ])}

    ${signaturesHTML()}
    ${footerHTML(settings)}
  `;

  return wrapInvoice(content, `إيصال استلام أجهزة - ${receiptNumber}`);
}

// ═══════════════════════════════════════════════════════════════
// 3. SINGLE DEVICE DELIVERY RECEIPT (إيصال تسليم جهاز بعد الصيانة)
// ═══════════════════════════════════════════════════════════════
export function generateDeliveryReceipt(item: any, settings: BusinessSettings): string {
  const receiptNumber = `DLV-${item.id.slice(0, 8).toUpperCase()}`;
  const deliveryDate = businessDate();
  const customerPrice = item.chargeAmount || 0;

  const content = `
    ${headerHTML(settings, 'فاتورة تسليم صيانة', 'Maintenance Delivery Invoice', '#166534')}

    ${trackingIdentityHTML(item.id)}

    <!-- Info Grid -->
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-bottom:16px;">
      ${infoCardHTML('بيانات الفاتورة', [
        { label: 'رقم الفاتورة', value: receiptNumber, highlight: true },
        { label: 'تاريخ التسليم', value: formatDateEN(deliveryDate) },
        { label: 'تاريخ الاستلام', value: formatDateEN(item.receivedDate || '') },
        ...(settings.storeNumber ? [{ label: 'رقم المحل', value: settings.storeNumber }] : []),
      ])}
      ${infoCardHTML('بيانات الزبون', [
        { label: 'اسم الزبون', value: item.customerName, highlight: true },
        { label: 'رقم الهاتف', value: item.customerPhone || 'غير محدد' },
      ])}
    </div>

    <!-- Device & Issue Table -->
    <div style="border:1.5px solid ${COLORS.border};border-radius:8px;overflow:hidden;margin-bottom:16px;">
      <table style="width:100%;border-collapse:collapse;">
        <thead>
          <tr style="background:${COLORS.darkHeader};">
            <th style="padding:10px 12px;font-weight:700;color:#ffffff;text-align:right;font-size:12px;border-left:1px solid rgba(255,255,255,0.1);">الموديل</th>
            <th style="padding:10px 12px;font-weight:700;color:#ffffff;text-align:center;font-size:12px;border-left:1px solid rgba(255,255,255,0.1);">اللون</th>
            <th style="padding:10px 12px;font-weight:700;color:#ffffff;text-align:center;font-size:12px;border-left:1px solid rgba(255,255,255,0.1);">IMEI</th>
            <th style="padding:10px 12px;font-weight:700;color:#ffffff;text-align:right;font-size:12px;">العطل</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td style="padding:9px 12px;font-size:13px;font-weight:600;border-bottom:1px solid ${COLORS.border};border-left:1px solid ${COLORS.border};">${item.deviceModel}</td>
            <td style="padding:9px 12px;font-size:13px;text-align:center;border-bottom:1px solid ${COLORS.border};border-left:1px solid ${COLORS.border};">${item.deviceColor || '-'}</td>
            <td style="padding:9px 12px;font-size:11px;text-align:center;direction:ltr;font-family:'Courier New',monospace;border-bottom:1px solid ${COLORS.border};border-left:1px solid ${COLORS.border};color:${COLORS.textSecondary};">${item.deviceImei || '-'}</td>
            <td style="padding:9px 12px;font-size:12px;border-bottom:1px solid ${COLORS.border};">${item.issueDescription || '-'}</td>
          </tr>
        </tbody>
      </table>
    </div>

    <!-- Total Amount -->
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-bottom:16px;">
      <div style="border:1.5px solid ${COLORS.border};border-radius:8px;padding:12px 16px;display:flex;align-items:center;justify-content:space-between;background:${COLORS.headerBg};">
        <span style="font-size:12px;font-weight:600;color:${COLORS.textSecondary};">الحالة</span>
        <span style="font-size:14px;font-weight:700;color:${COLORS.success};">تم التسليم</span>
      </div>
      <div style="border:1.5px solid ${COLORS.border};border-radius:8px;overflow:hidden;">
        <div style="display:flex;justify-content:space-between;align-items:center;padding:12px 14px;background:${COLORS.darkHeader};">
          <span style="font-size:14px;font-weight:800;color:#ffffff;">مبلغ الصيانة</span>
          <span style="font-size:18px;font-weight:800;color:#ffffff;direction:ltr;">${new Intl.NumberFormat('en-US').format(customerPrice)} IQD</span>
        </div>
      </div>
    </div>

    <!-- Notes -->
    <div style="border:1.5px solid #fde68a;border-radius:8px;overflow:hidden;margin-bottom:16px;background:#fffbeb;">
      <div style="padding:12px 14px;">
        <p style="font-size:12px;color:#92400e;font-weight:600;margin-bottom:6px;">ملاحظات هامة:</p>
        <ul style="font-size:11px;color:#78350f;line-height:2;padding-right:18px;margin:0;">
          <li>يُرجى فحص الجهاز والتأكد من عمله بشكل صحيح قبل المغادرة</li>
          <li>تسري مدة ضمان الصيانة وشروطها وفق ما هو مثبت في سجل الضمان أو الاتفاق المعتمد</li>
          <li>لا يشمل الضمان الأعطال الناتجة عن سوء الاستخدام أو السقوط أو الماء</li>
          <li>يُرجى الاحتفاظ بهذه الفاتورة كمرجع</li>
        </ul>
      </div>
    </div>

    ${signaturesHTML()}
    ${footerHTML(settings)}
  `;

  return wrapInvoice(content, `فاتورة تسليم صيانة - ${receiptNumber}`);
}

// ═══════════════════════════════════════════════════════════════
// 4. GROUPED DELIVERY RECEIPT (فاتورة تسليم أجهزة متعددة)
// ═══════════════════════════════════════════════════════════════
export function generateGroupedDeliveryReceipt(group: {
  customerName: string;
  customerPhone: string;
  receivedDate: string;
  devices: any[];
}, settings: BusinessSettings): string {
  const completedDevices = group.devices.filter((d: any) => d.status === 'completed' || d.status === 'delivered');
  const receiptNumber = `GDL-${Date.now().toString(36).toUpperCase()}`;
  const deliveryDate = businessDate();
  const totalAmount = completedDevices.reduce((sum: number, d: any) => sum + (d.chargeAmount || 0), 0);

  const devicesRows = completedDevices.map((d: any, i: number) => `
    <tr style="${i % 2 !== 0 ? `background:${COLORS.headerBg};` : ''}">
      <td style="padding:9px 12px;border-bottom:1px solid ${COLORS.border};border-left:1px solid ${COLORS.border};text-align:center;font-size:12px;font-weight:600;color:${COLORS.textSecondary};">${i + 1}</td>
      <td style="padding:9px 12px;border-bottom:1px solid ${COLORS.border};border-left:1px solid ${COLORS.border};font-size:13px;font-weight:600;">${d.deviceModel}</td>
      <td style="padding:9px 12px;border-bottom:1px solid ${COLORS.border};border-left:1px solid ${COLORS.border};text-align:center;font-size:12px;">${d.deviceColor || '-'}</td>
      <td style="padding:9px 12px;border-bottom:1px solid ${COLORS.border};border-left:1px solid ${COLORS.border};text-align:center;font-size:10px;direction:ltr;font-family:'Courier New',monospace;color:${COLORS.textSecondary};">${d.deviceImei || '-'}</td>
      <td style="padding:9px 12px;border-bottom:1px solid ${COLORS.border};border-left:1px solid ${COLORS.border};font-size:12px;">${d.issueDescription || '-'}</td>
      <td style="padding:9px 12px;border-bottom:1px solid ${COLORS.border};text-align:center;font-size:13px;font-weight:700;direction:ltr;">${new Intl.NumberFormat('en-US').format(d.chargeAmount || 0)} IQD</td>
    </tr>
  `).join('');

  const content = `
    ${headerHTML(settings, 'فاتورة تسليم أجهزة', 'Multi-Device Delivery Invoice', '#166534')}

    <!-- Info Grid -->
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-bottom:16px;">
      ${infoCardHTML('بيانات الفاتورة', [
        { label: 'رقم الفاتورة', value: receiptNumber, highlight: true },
        { label: 'تاريخ التسليم', value: formatDateEN(deliveryDate) },
        { label: 'تاريخ الاستلام', value: formatDateEN(group.receivedDate) },
        { label: 'عدد الأجهزة', value: String(completedDevices.length) },
        ...(settings.storeNumber ? [{ label: 'رقم المحل', value: settings.storeNumber }] : []),
      ])}
      ${infoCardHTML('بيانات الزبون', [
        { label: 'اسم الزبون', value: group.customerName, highlight: true },
        { label: 'رقم الهاتف', value: group.customerPhone || 'غير محدد' },
      ])}
    </div>

    <!-- Devices Table -->
    <div style="border:1.5px solid ${COLORS.border};border-radius:8px;overflow:hidden;margin-bottom:16px;flex:1;">
      <table style="width:100%;border-collapse:collapse;">
        <thead>
          <tr style="background:${COLORS.darkHeader};">
            <th style="padding:10px 12px;font-weight:700;color:#ffffff;text-align:center;font-size:12px;border-left:1px solid rgba(255,255,255,0.1);">#</th>
            <th style="padding:10px 12px;font-weight:700;color:#ffffff;text-align:right;font-size:12px;border-left:1px solid rgba(255,255,255,0.1);">الموديل</th>
            <th style="padding:10px 12px;font-weight:700;color:#ffffff;text-align:center;font-size:12px;border-left:1px solid rgba(255,255,255,0.1);">اللون</th>
            <th style="padding:10px 12px;font-weight:700;color:#ffffff;text-align:center;font-size:12px;border-left:1px solid rgba(255,255,255,0.1);">IMEI</th>
            <th style="padding:10px 12px;font-weight:700;color:#ffffff;text-align:right;font-size:12px;border-left:1px solid rgba(255,255,255,0.1);">العطل</th>
            <th style="padding:10px 12px;font-weight:700;color:#ffffff;text-align:center;font-size:12px;">المبلغ</th>
          </tr>
        </thead>
        <tbody>
          ${devicesRows}
        </tbody>
      </table>
    </div>

    <!-- Totals -->
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-bottom:16px;">
      <div style="border:1.5px solid ${COLORS.border};border-radius:8px;padding:12px 16px;display:flex;align-items:center;justify-content:space-between;background:${COLORS.headerBg};">
        <span style="font-size:12px;font-weight:600;color:${COLORS.textSecondary};">إجمالي الأجهزة</span>
        <span style="font-size:18px;font-weight:800;color:${COLORS.primary};">${completedDevices.length}</span>
      </div>
      <div style="border:1.5px solid ${COLORS.border};border-radius:8px;overflow:hidden;">
        <div style="display:flex;justify-content:space-between;align-items:center;padding:12px 14px;background:${COLORS.darkHeader};">
          <span style="font-size:14px;font-weight:800;color:#ffffff;">الإجمالي النهائي</span>
          <span style="font-size:18px;font-weight:800;color:#ffffff;direction:ltr;">${new Intl.NumberFormat('en-US').format(totalAmount)} IQD</span>
        </div>
      </div>
    </div>

    <!-- Notes -->
    <div style="border:1.5px solid #fde68a;border-radius:8px;overflow:hidden;margin-bottom:16px;background:#fffbeb;">
      <div style="padding:12px 14px;">
        <p style="font-size:12px;color:#92400e;font-weight:600;margin-bottom:6px;">ملاحظات هامة:</p>
        <ul style="font-size:11px;color:#78350f;line-height:2;padding-right:18px;margin:0;">
          <li>يُرجى فحص الأجهزة والتأكد من عملها بشكل صحيح قبل المغادرة</li>
          <li>تسري مدة ضمان الصيانة وشروطها وفق ما هو مثبت في سجلات الضمان أو الاتفاقات المعتمدة</li>
          <li>لا يشمل الضمان الأعطال الناتجة عن سوء الاستخدام أو السقوط أو الماء</li>
          <li>يُرجى الاحتفاظ بهذه الفاتورة كمرجع</li>
        </ul>
      </div>
    </div>

    ${signaturesHTML()}
    ${footerHTML(settings)}
  `;

  return wrapInvoice(content, `فاتورة تسليم أجهزة - ${receiptNumber}`);
}

// ═══════════════════════════════════════════════════════════════
// 5. INTERNAL INVOICE (فاتورة داخلية - سري)
// ═══════════════════════════════════════════════════════════════
export function generateInternalInvoice(item: any, settings: BusinessSettings): string {
  const invoiceNumber = `INT-${item.id.slice(0, 8).toUpperCase()}`;
  const printDate = businessDate();
  const partsCost = item.partsCost || 0;
  const laborCost = item.laborCost || 0;
  const totalCost = partsCost + laborCost;
  const chargeAmount = item.chargeAmount || 0;
  const profit = chargeAmount - totalCost;
  const profitMargin = chargeAmount > 0 ? ((profit / chargeAmount) * 100).toFixed(1) : '0';

  const content = `
    ${headerHTML(settings, 'فاتورة داخلية', 'Internal Invoice - Confidential', COLORS.danger)}

    <!-- Confidential Watermark -->
    <div style="position:absolute;top:50%;left:50%;transform:translate(-50%,-50%) rotate(-30deg);font-size:60px;font-weight:800;color:rgba(220,38,38,0.05);pointer-events:none;white-space:nowrap;">سري - للاستخدام الداخلي</div>

    <!-- Info Grid -->
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-bottom:16px;">
      ${infoCardHTML('بيانات الفاتورة', [
        { label: 'رقم الفاتورة', value: invoiceNumber, highlight: true },
        { label: 'تاريخ الطباعة', value: formatDateEN(printDate) },
        { label: 'الحالة', value: item.status === 'delivered' ? 'تم التسليم' : item.status === 'completed' ? 'مكتمل' : item.status === 'in_progress' ? 'قيد العمل' : 'مستلم' },
        ...(settings.storeNumber ? [{ label: 'رقم المحل', value: settings.storeNumber }] : []),
      ])}
      ${infoCardHTML('بيانات الزبون والجهاز', [
        { label: 'اسم الزبون', value: item.customerName, highlight: true },
        { label: 'الموديل', value: item.deviceModel },
        { label: 'IMEI', value: item.deviceImei || 'غير محدد' },
        { label: 'تاريخ الاستلام', value: formatDateEN(item.receivedDate || '') },
      ])}
    </div>

    <!-- Issue & Work -->
    <div style="border:1.5px solid ${COLORS.border};border-radius:8px;overflow:hidden;margin-bottom:16px;">
      <div style="background:${COLORS.headerBg};padding:6px 12px;border-bottom:1px solid ${COLORS.border};font-size:11px;font-weight:700;color:${COLORS.accent};">المشكلة والعمل المنجز</div>
      <div style="padding:10px 14px;">
        <div style="margin-bottom:8px;"><span style="font-size:11px;color:${COLORS.textSecondary};font-weight:600;">العطل: </span><span style="font-size:13px;">${item.issueDescription || 'غير محدد'}</span></div>
        ${item.technicianName ? `<div style="margin-bottom:8px;"><span style="font-size:11px;color:${COLORS.textSecondary};font-weight:600;">الفني: </span><span style="font-size:13px;">${item.technicianName}</span></div>` : ''}
        ${item.notes ? `<div style="margin-bottom:8px;"><span style="font-size:11px;color:${COLORS.textSecondary};font-weight:600;">ملاحظات: </span><span style="font-size:13px;">${item.notes}</span></div>` : ''}
        ${item.completedDate ? `<div><span style="font-size:11px;color:${COLORS.textSecondary};font-weight:600;">تاريخ الإكمال: </span><span style="font-size:13px;">${formatDateEN(item.completedDate)}</span></div>` : ''}
      </div>
    </div>

    <!-- Financial Details Table -->
    <div style="border:1.5px solid ${COLORS.border};border-radius:8px;overflow:hidden;margin-bottom:16px;">
      <table style="width:100%;border-collapse:collapse;">
        <thead>
          <tr style="background:${COLORS.darkHeader};">
            <th style="padding:10px 12px;font-weight:700;color:#ffffff;text-align:right;font-size:12px;border-left:1px solid rgba(255,255,255,0.1);">البند</th>
            <th style="padding:10px 12px;font-weight:700;color:#ffffff;text-align:center;font-size:12px;">المبلغ</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td style="padding:9px 12px;font-size:13px;border-bottom:1px solid ${COLORS.border};border-left:1px solid ${COLORS.border};">تكلفة قطع الغيار</td>
            <td style="padding:9px 12px;font-size:13px;font-weight:600;text-align:center;direction:ltr;border-bottom:1px solid ${COLORS.border};">${new Intl.NumberFormat('en-US').format(partsCost)} IQD</td>
          </tr>
          <tr style="background:${COLORS.headerBg};">
            <td style="padding:9px 12px;font-size:13px;border-bottom:1px solid ${COLORS.border};border-left:1px solid ${COLORS.border};">أجرة العمل (الفني)</td>
            <td style="padding:9px 12px;font-size:13px;font-weight:600;text-align:center;direction:ltr;border-bottom:1px solid ${COLORS.border};">${new Intl.NumberFormat('en-US').format(laborCost)} IQD</td>
          </tr>
          <tr>
            <td style="padding:9px 12px;font-size:13px;font-weight:700;border-bottom:1px solid ${COLORS.border};border-left:1px solid ${COLORS.border};">إجمالي التكلفة</td>
            <td style="padding:9px 12px;font-size:14px;font-weight:700;text-align:center;direction:ltr;border-bottom:1px solid ${COLORS.border};">${new Intl.NumberFormat('en-US').format(totalCost)} IQD</td>
          </tr>
          <tr style="background:#eff6ff;">
            <td style="padding:9px 12px;font-size:13px;font-weight:700;color:${COLORS.accent};border-bottom:1px solid ${COLORS.border};border-left:1px solid ${COLORS.border};">قيمة الخدمة (ليست إثبات قبض)</td>
            <td style="padding:9px 12px;font-size:14px;font-weight:700;text-align:center;direction:ltr;color:${COLORS.accent};border-bottom:1px solid ${COLORS.border};">${new Intl.NumberFormat('en-US').format(chargeAmount)} IQD</td>
          </tr>
          <tr style="background:${profit >= 0 ? '#f0fdf4' : '#fef2f2'};">
            <td style="padding:12px;font-size:14px;font-weight:800;color:${profit >= 0 ? '#166534' : '#991b1b'};border-left:1px solid ${COLORS.border};">صافي الربح (${profitMargin}%)</td>
            <td style="padding:12px;font-size:18px;font-weight:800;text-align:center;direction:ltr;color:${profit >= 0 ? '#166534' : '#991b1b'};">${new Intl.NumberFormat('en-US').format(profit)} IQD</td>
          </tr>
        </tbody>
      </table>
    </div>

    <!-- Footer -->
    <div style="border-top:2px solid ${COLORS.danger};padding-top:12px;text-align:center;margin-top:auto;">
      <div style="font-size:12px;color:${COLORS.danger};font-weight:700;">⚠️ هذه الفاتورة للاستخدام الداخلي فقط - لا تُسلّم للزبون</div>
      <div style="font-size:10px;color:${COLORS.textSecondary};margin-top:4px;direction:ltr;letter-spacing:0.5px;">${(settings.storeNameEnglish || '').toUpperCase()} ${settings.phone ? '| ' + settings.phone : ''}</div>
    </div>
  `;

  return wrapInvoice(content, `فاتورة داخلية - ${invoiceNumber}`);
}

function safe(value: unknown): string {
  return String(value ?? "").replace(/[&<>'"]/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;" })[char] || char);
}

/** The portal accepts the saved ID exactly, not the shortened invoice number. */
function trackingIdentityHTML(id: unknown): string {
  if (typeof id !== "string" || !id) return "";
  return `<section data-repair-tracking style="border:1.5px solid ${COLORS.border};border-radius:8px;padding:12px 14px;margin-bottom:16px;break-inside:avoid;">
    <div style="font-weight:800;">رمز التتبع الكامل / Tracking ID / کۆدی تەواوی بەدواداچوون</div>
    <bdi data-repair-tracking-id dir="ltr" style="display:block;font-family:monospace;font-size:16px;font-weight:700;overflow-wrap:anywhere;word-break:break-all;">${safe(id)}</bdi>
    <p lang="ar" dir="rtl">في صفحة تتبع الصيانة، أدخل هذا الرمز كاملًا وآخر 4 أرقام من هاتف الاستلام، وليس رقم الإيصال المختصر.</p>
    <p lang="en" dir="ltr">On the repair tracking page, enter this full ID and the last 4 intake phone digits, not the shortened receipt number.</p>
    <p lang="ckb" dir="rtl">لە پەڕەی بەدواداچوونی چاککردنەوە، ئەم کۆدە بە تەواوی و دوا 4 ژمارەی تەلەفۆنی کاتی وەرگرتن بنووسە، نەک ژمارەی کورتی پسووڵە.</p>
  </section>`;
}

function jsonList(value: unknown): string[] {
  if (Array.isArray(value)) return value.map(String);
  if (typeof value !== "string" || !value.trim()) return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

function money(value: unknown): string {
  return `${new Intl.NumberFormat("en-US").format(Number(value || 0))} IQD`;
}

function sectionHTML(title: string, body: string): string {
  return `<div style="border:1.5px solid ${COLORS.border};border-radius:8px;overflow:hidden;margin-bottom:14px;break-inside:avoid;"><div style="background:${COLORS.headerBg};padding:7px 12px;border-bottom:1px solid ${COLORS.border};font-size:11px;font-weight:800;color:${COLORS.accent};">${safe(title)}</div><div style="padding:11px 13px;">${body}</div></div>`;
}

function documentIdentity(bundle: any) {
  const record = bundle.record || {};
  return `<div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-bottom:14px;">
    ${infoCardHTML("بيانات التذكرة", [
      { label: "رقم التذكرة", value: safe(`MNT-${String(record.id || "").slice(0, 8).toUpperCase()}`), highlight: true },
      { label: "تاريخ الاستلام", value: safe(formatDateEN(record.receivedDate || "")) },
      { label: "الحالة", value: safe(record.status || "—") },
      { label: "الفني", value: safe(record.assignedTechnicianName || record.technicianName || "غير مكلّف") },
    ])}
    ${infoCardHTML("الزبون والجهاز", [
      { label: "الزبون", value: safe(record.customerName || "—"), highlight: true },
      { label: "الهاتف", value: safe(record.customerPhone || "—") },
      { label: "الجهاز", value: safe(record.deviceModel || "—") },
      { label: "IMEI", value: safe(record.deviceImei || "—") },
    ])}
  </div>`;
}

export function generateMaintenanceEstimateDocument(bundle: any, settings: BusinessSettings): string {
  const estimate = bundle.estimates?.find((item: any) => item.status === "approved") || bundle.estimates?.[0];
  if (!estimate) throw new Error("لا يوجد عرض سعر للطباعة");
  const diagnosis = bundle.diagnoses?.find((item: any) => item.id === estimate.diagnosisId) || bundle.diagnoses?.[0];
  const rows = (estimate.items || []).map((item: any, index: number) => `<tr style="background:${index % 2 ? COLORS.headerBg : "#fff"};"><td style="padding:8px;border-bottom:1px solid ${COLORS.border};">${safe(item.description)}</td><td style="padding:8px;text-align:center;border-bottom:1px solid ${COLORS.border};">${safe(item.itemType === "part" ? "قطعة" : item.itemType === "labor" ? "عمل" : "أخرى")}</td><td style="padding:8px;text-align:center;border-bottom:1px solid ${COLORS.border};">${Number(item.quantity || 0)}</td><td style="padding:8px;text-align:center;border-bottom:1px solid ${COLORS.border};direction:ltr;">${money(item.unitPrice)}</td><td style="padding:8px;text-align:center;border-bottom:1px solid ${COLORS.border};direction:ltr;font-weight:700;">${money(item.lineTotal)}</td></tr>`).join("");
  const content = `${headerHTML(settings, "عرض سعر صيانة", "Maintenance Estimate", COLORS.accent)}${documentIdentity(bundle)}
    ${sectionHTML("التشخيص ونطاق العمل", `<p style="font-weight:700;margin-bottom:5px;">${safe(diagnosis?.findings || diagnosis?.symptomSummary || "لم يسجل تشخيص")}</p><p style="color:${COLORS.textSecondary};">${safe(estimate.scopeSummary)}</p>`)}
    <div style="border:1.5px solid ${COLORS.border};border-radius:8px;overflow:hidden;margin-bottom:14px;"><table style="width:100%;border-collapse:collapse;"><thead><tr style="background:${COLORS.darkHeader};color:#fff;"><th style="padding:9px;text-align:right;">البند</th><th>النوع</th><th>الكمية</th><th>سعر الوحدة</th><th>الإجمالي</th></tr></thead><tbody>${rows}</tbody></table></div>
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-bottom:14px;">${infoCardHTML("صلاحية العرض", [{ label: "الإصدار", value: String(estimate.version) }, { label: "صالح حتى", value: safe(estimate.validUntil) }, { label: "مدة الإنجاز", value: `${Number(estimate.expectedDurationDays || 0)} يوم` }, { label: "الحالة", value: safe(estimate.status) }])}${infoCardHTML("ملخص المبالغ", [{ label: "القطع", value: money(estimate.partsTotal) }, { label: "العمل", value: money(estimate.laborTotal) }, { label: "أخرى", value: money(estimate.otherTotal) }, { label: "الخصم", value: money(estimate.discountAmount) }, { label: "المبلغ المعتمد", value: money(estimate.totalAmount), highlight: true }])}</div>
    ${estimate.decisionCustomerName ? sectionHTML("قرار الزبون", `<p><strong>صاحب القرار:</strong> ${safe(estimate.decisionCustomerName)}</p><p style="margin-top:4px;"><strong>الدليل:</strong> ${safe(estimate.decisionEvidence || "—")}</p>${estimate.rejectionReason ? `<p style="margin-top:4px;color:${COLORS.danger};"><strong>سبب الرفض:</strong> ${safe(estimate.rejectionReason)}</p>` : ""}`) : ""}
    ${termsHTML(["لا يبدأ العمل خارج نطاق هذا العرض دون إصدار جديد وموافقة موثقة.", "لا يعني العرض حجز قطعة خارجية ما لم تظهر كقطعة محجوزة أو مستلمة في النظام.", "المبلغ النهائي عند التسليم يطابق الإصدار المعتمد، بعد خصم أي وديعة مسجلة."])}${signaturesHTML()}${footerHTML(settings)}`;
  return wrapInvoice(content, `عرض سعر صيانة - ${safe(bundle.record?.id || "")}`);
}

export function generateMaintenanceQaDocument(bundle: any, settings: BusinessSettings): string {
  const qa = bundle.qaInspections?.[0];
  if (!qa) throw new Error("لا يوجد فحص QA للطباعة");
  let checks: Record<string, string> = {};
  try { checks = typeof qa.checklist === "string" ? JSON.parse(qa.checklist) : qa.checklist || {}; } catch { checks = {}; }
  const labels: Record<string, string> = { repairedIssue: "العطل المبلّغ عنه", powerAndBoot: "التشغيل والإقلاع", displayAndTouch: "الشاشة واللمس", chargingAndBattery: "الشحن والبطارية", audio: "الصوت", cameras: "الكاميرات", connectivity: "الاتصال", biometrics: "البصمة", privacyAndCustomerData: "خصوصية البيانات" };
  const rows = Object.entries(checks).map(([key, value]) => `<tr><td style="padding:8px;border-bottom:1px solid ${COLORS.border};">${safe(labels[key] || key)}</td><td style="padding:8px;text-align:center;border-bottom:1px solid ${COLORS.border};font-weight:700;color:${value === "fail" ? COLORS.danger : value === "pass" ? COLORS.success : COLORS.textSecondary};">${value === "pass" ? "ناجح" : value === "fail" ? "فاشل" : "لا ينطبق"}</td></tr>`).join("");
  const content = `${headerHTML(settings, "محضر فحص الجودة", "Quality Assurance Record", qa.result === "failed" ? COLORS.danger : COLORS.success)}${documentIdentity(bundle)}
    <div style="border:1.5px solid ${COLORS.border};border-radius:8px;overflow:hidden;margin-bottom:14px;"><table style="width:100%;border-collapse:collapse;"><thead><tr style="background:${COLORS.darkHeader};color:#fff;"><th style="padding:9px;text-align:right;">نقطة الفحص</th><th style="padding:9px;">النتيجة</th></tr></thead><tbody>${rows}</tbody></table></div>
    ${sectionHTML("قرار QA", `<p><strong>النتيجة:</strong> ${qa.result === "failed" ? "فشل — أعيد للفني" : qa.result === "overridden" ? "اجتياز بتجاوز موثق من المالك" : "اجتياز"}</p><p style="margin-top:4px;"><strong>وقت الفحص:</strong> ${safe(new Date(qa.createdAt).toLocaleString("ar-IQ-u-nu-latn"))}</p>${qa.failureReason ? `<p style="margin-top:4px;color:${COLORS.danger};"><strong>سبب الفشل:</strong> ${safe(qa.failureReason)}</p>` : ""}${qa.overrideReason ? `<p style="margin-top:4px;color:${COLORS.warning};"><strong>سبب التجاوز:</strong> ${safe(qa.overrideReason)}</p>` : ""}${qa.notes ? `<p style="margin-top:4px;"><strong>ملاحظات:</strong> ${safe(qa.notes)}</p>` : ""}`)}
    ${signaturesHTML()}${footerHTML(settings)}`;
  return wrapInvoice(content, `محضر QA - ${safe(bundle.record?.id || "")}`);
}

export function generateMaintenanceLifecycleDocument(bundle: any, settings: BusinessSettings): string {
  const record = bundle.record || {};
  const diagnosis = bundle.diagnoses?.[0];
  const estimate = bundle.estimates?.find((item: any) => item.status === "approved") || bundle.estimates?.[0];
  const qa = bundle.qaInspections?.[0];
  const deposits = (bundle.partRequests || []).reduce((sum: number, request: any) => sum + Number(request.depositAmount || 0) - Number(request.depositRefundAmount || 0), 0);
  const accessories = (() => { try { return JSON.parse(record.intakeAccessories || "[]"); } catch { return []; } })();
  const partsRows = (bundle.usedParts || []).map((part: any) => `<tr><td style="padding:8px;border-bottom:1px solid ${COLORS.border};">${safe(part.partName)}</td><td style="padding:8px;text-align:center;border-bottom:1px solid ${COLORS.border};">${Number(part.quantity || 0)}</td></tr>`).join("") || `<tr><td colspan="2" style="padding:12px;text-align:center;color:${COLORS.textSecondary};">لا توجد قطع مصروفة</td></tr>`;
  const content = `${headerHTML(settings, "ملف صيانة وتسليم", "Repair & Delivery Dossier", COLORS.success)}${documentIdentity(bundle)}
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;">${sectionHTML("فحص الاستلام", `<p>الشاشة: <strong>${safe(record.intakeScreenCondition || "غير موثق")}</strong></p><p>الهيكل: <strong>${safe(record.intakeBodyCondition || "غير موثق")}</strong></p><p>التشغيل: <strong>${record.intakePowersOn ? "يعمل" : "لا يعمل"}</strong></p><p>سوائل: <strong>${record.intakeLiquidDamage ? "مؤشر موجود" : "لا يوجد مؤشر"}</strong></p><p>الملحقات: <strong>${safe(accessories.join("، ") || "لا توجد")}</strong></p>`)}${sectionHTML("إقرارات الخصوصية", `<p>إقرار الخصوصية: <strong>${record.privacyAcknowledged ? "مؤكد" : "غير مؤكد"}</strong></p><p>النسخة الاحتياطية: <strong>${record.backupConfirmed ? "مؤكد" : "غير مؤكد"}</strong></p><p>SIM: <strong>${record.simRemovedConfirmed ? "مزال" : "غير مؤكد"}</strong></p><p>وضع الصيانة: <strong>${record.repairModeConfirmed ? "مفعّل/مؤكد" : "غير مؤكد"}</strong></p>`)} </div>
    ${sectionHTML("التشخيص والعمل", `<p><strong>العطل:</strong> ${safe(record.issueDescription || "—")}</p><p style="margin-top:4px;"><strong>النتائج:</strong> ${safe(diagnosis?.findings || "—")}</p><p style="margin-top:4px;"><strong>العمل المقترح:</strong> ${safe(diagnosis?.proposedWork || estimate?.scopeSummary || "—")}</p>`)}
    <div style="border:1.5px solid ${COLORS.border};border-radius:8px;overflow:hidden;margin-bottom:14px;"><div style="background:${COLORS.headerBg};padding:7px 12px;font-weight:800;color:${COLORS.accent};">القطع المصروفة</div><table style="width:100%;border-collapse:collapse;"><thead><tr style="background:${COLORS.darkHeader};color:#fff;"><th style="padding:8px;text-align:right;">القطعة</th><th>الكمية</th></tr></thead><tbody>${partsRows}</tbody></table></div>
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;">${infoCardHTML("اعتماد الجودة", [{ label: "الحالة", value: qa?.result === "failed" ? "فشل" : qa?.result === "overridden" ? "تجاوز موثق" : qa ? "اجتاز" : "غير منفذ", highlight: Boolean(qa && qa.result !== "failed") }, { label: "تاريخ الإكمال", value: safe(record.completedDate || "—") }, { label: "تاريخ التسليم", value: safe(record.deliveredDate || "—") }])}${infoCardHTML("التسوية", [{ label: "العرض المعتمد", value: estimate ? `#${estimate.version}` : "—" }, { label: "المبلغ", value: money(record.chargeAmount), highlight: true }, { label: "الودائع", value: money(deposits) }, { label: "المتبقي", value: money(Math.max(0, Number(record.chargeAmount || 0) - deposits)) }])}</div>
    ${bundle.claim ? sectionHTML("الضمان المرتبط", `<p><strong>المطالبة:</strong> ${safe(bundle.claim.claimNumber)}</p><p><strong>القرار:</strong> ${safe(bundle.claim.decision)}</p><p><strong>الحل:</strong> ${safe(bundle.claim.resolution || "قيد التنفيذ")}</p><p><strong>كلفة الضمان:</strong> ${money(bundle.claim.costDinar)}</p>`) : ""}
    ${signaturesHTML()}${footerHTML(settings)}`;
  return wrapInvoice(content, `ملف صيانة وتسليم - ${safe(record.id || "")}`);
}

export function generateWarrantyResolutionDocument(bundle: any, settings: BusinessSettings): string {
  const claim = bundle.claim;
  if (!claim) throw new Error("لا توجد مطالبة ضمان مرتبطة");
  const content = `${headerHTML(settings, "محضر حل مطالبة ضمان", "Warranty Claim Resolution", COLORS.warning)}${documentIdentity(bundle)}
    ${sectionHTML("بيانات المطالبة", `<p><strong>رقم المطالبة:</strong> ${safe(claim.claimNumber)}</p><p><strong>وصف المشكلة:</strong> ${safe(claim.problemDescription)}</p><p><strong>القرار:</strong> ${safe(claim.decision)}</p><p><strong>الحل:</strong> ${safe(claim.resolution || "قيد التنفيذ")}</p><p><strong>التفاصيل:</strong> ${safe(claim.resolutionNotes || "—")}</p><p><strong>دليل الزبون:</strong> ${safe(claim.resolutionEvidence || "—")}</p>`)}
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;">${infoCardHTML("الأثر", [{ label: "كلفة الضمان", value: money(claim.costDinar), highlight: true }, { label: "مبلغ الاسترداد", value: money(claim.refundAmount) }, { label: "طريقة الاسترداد", value: safe(claim.refundPaymentMethod || "—") }, { label: "مرجع الاسترداد", value: safe(claim.refundReference || "—") }])}${infoCardHTML("المراجع", [{ label: "صنف الاستبدال", value: safe(claim.resolutionInventoryId || "—") }, { label: "حركة القاصة", value: safe(claim.cashTransactionId || "—") }, { label: "قيد اليومية", value: safe(claim.journalEntryId || "—") }, { label: "تاريخ الحل", value: safe(claim.resolvedDate || "—") }])}</div>
    ${signaturesHTML()}${footerHTML(settings)}`;
  return wrapInvoice(content, `حل مطالبة ضمان - ${safe(claim.claimNumber)}`);
}

/** Customer receipts show the stored service total only; delivery omits private work details. */
export function generateSimpleMaintenanceReceipt(item: any, settings: BusinessSettings, delivery = false): string {
  const pricing = delivery ? undefined : readSimpleMaintenanceSnapshot(item.workflowTemplateSnapshot)?.pricing;
  const safeSettings = {
    ...settings,
    storeNameArabic: safe(settings.storeNameArabic),
    storeNameEnglish: safe(settings.storeNameEnglish),
    phone: safe(settings.phone), address: safe(settings.address),
    storeNumber: safe(settings.storeNumber), logoUrl: safe(settings.logoUrl),
  };
  const total = Number(item.chargeAmount || 0);
  const reference = `MNT-${String(item.id || "").slice(0, 8).toUpperCase()}`;
  const methods: Record<string, string> = { cash: "نقدي", card: "بطاقة", credit: "آجل — دين لنا" };
  const dateEN = (value: unknown): string => {
    const date = new Date(String(value || ""));
    return Number.isNaN(date.getTime()) ? "—" : new Intl.DateTimeFormat("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "Asia/Baghdad" }).format(date);
  };
  const financial = `<section data-receipt-financial style="border:1.5px solid ${COLORS.border};border-radius:8px;padding:16px 18px;margin-bottom:16px;break-inside:avoid;page-break-inside:avoid;">
    <div data-service-total style="display:flex;justify-content:space-between;align-items:center;gap:16px;color:#111;">
      <span style="font-size:16px;font-weight:700;">المبلغ الإجمالي</span>
      <bdi dir="ltr" style="font-size:24px;font-weight:800;color:#111;white-space:nowrap;">${money(total)}</bdi>
    </div><p style="margin-top:10px;padding-top:10px;border-top:1px solid ${COLORS.border};font-size:12px;color:${COLORS.textSecondary};">${delivery ? `طريقة الدفع: ${safe(methods[item.paymentMethod] || "محفوظة في السجل")}` : "طلب استلام — لم يسجّل تحصيل"}</p>
  </section>`;
  const content = `${headerHTML(safeSettings, delivery ? "إيصال تسليم صيانة" : "إيصال استلام صيانة", "MILON · Repair Receipt", COLORS.darkHeader)}
    ${trackingIdentityHTML(item.id)}
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-bottom:16px;">
    ${infoCardHTML("بيانات الطلب", [{ label: "رقم الطلب", value: safe(reference), highlight: true }, { label: "تاريخ الاستلام", value: safe(dateEN(item.receivedDate)) }, ...(item.expectedCompletionDate ? [{ label: "الموعد المتوقع", value: safe(dateEN(item.expectedCompletionDate)) }] : [])])}
    ${infoCardHTML("الزبون والجهاز", [{ label: "اسم الزبون", value: safe(item.customerName), highlight: true }, { label: "رقم الهاتف", value: safe(item.customerPhone || "—") }, { label: "الجهاز", value: safe(item.deviceModel) }, ...(item.deviceImei ? [{ label: "IMEI", value: safe(item.deviceImei) }] : [])])}</div>
    ${sectionHTML("العطل المحتمل", `<p style="white-space:pre-wrap;overflow-wrap:anywhere;">${safe(item.issueDescription || "—")}</p>${!delivery && pricing?.partDescription ? `<p style="margin-top:8px;"><strong>القطعة المطلوبة:</strong> ${safe(pricing.partDescription)}</p>` : ""}`)}
    ${financial}
    ${!delivery && item.notes ? sectionHTML("ملاحظات الاستلام", `<p style="white-space:pre-wrap;overflow-wrap:anywhere;">${safe(item.notes)}</p>`) : ""}
    ${delivery ? termsHTML(["يُرجى فحص الجهاز والتأكد من عمله بشكل صحيح قبل المغادرة", "تسري مدة ضمان الصيانة وشروطها وفق ما هو مثبت في سجل الضمان أو الاتفاق المعتمد", "لا يشمل الضمان الأعطال الناتجة عن سوء الاستخدام أو السقوط أو الماء", "يُرجى الاحتفاظ بهذه الفاتورة كمرجع"]) : termsHTML(["يتم تحديد تكلفة الصيانة بعد الفحص وإبلاغ الزبون قبل البدء بالعمل", "المحل غير مسؤول عن أي بيانات مخزنة على الجهاز", "يجب استلام الجهاز خلال 30 يوم من تاريخ إكمال الصيانة", "الإيصال مطلوب عند استلام الجهاز", "لا يتم استرجاع المبلغ بعد إتمام الصيانة"])}
    ${signaturesHTML()}${footerHTML(safeSettings)}`;
  return wrapInvoice(content, `${delivery ? "تسليم" : "استلام"} صيانة - ${safe(reference)}`);
}

/** A payment document is distinct from the charge-only service receipt. */
export function generateMaintenancePaymentReceipt(item: any, evidence: any, settings: BusinessSettings): string {
  const safeSettings = { ...settings, storeNameArabic: safe(settings.storeNameArabic), storeNameEnglish: safe(settings.storeNameEnglish), phone: safe(settings.phone), address: safe(settings.address), storeNumber: safe(settings.storeNumber), logoUrl: safe(settings.logoUrl) };
  const methods: Record<string, string> = { cash: "نقدي", card: "إلكتروني / بطاقة", credit: "آجل", mixed: "مختلط" };
  const labels: Record<string, string> = { delivered: "إيصال تسوية وتسليم صيانة", service_deposit: "إيصال عربون خدمة", service_deposit_refund: "إيصال رد عربون خدمة", custody_released: "محضر رد جهاز غير مصلح" };
  if (!labels[evidence?.eventType]) throw new Error("لا يوجد أثر مالي أو عهدة صالح للطباعة");
  const lines: Array<{ label: string; value: string }> = [
    { label: "مرجع الحدث", value: safe(evidence.id) },
    { label: "العميل", value: safe(item.customerName) },
    { label: "الجهاز", value: safe(item.deviceModel) },
    { label: "التاريخ", value: safe(evidence.effectiveDate || evidence.createdAt || "محفوظ في السجل") },
  ];
  if (evidence.eventType === "delivered") {
    const deposit = Number(evidence.depositApplied);
    const total = Number(evidence.originalChargeAmount);
    const collected = evidence.allocations ? Number(evidence.amountCollected) : evidence.paymentMethod === "credit" ? 0 : Number(evidence.amount);
    const credit = evidence.creditAmount ?? (evidence.paymentMethod === "credit" ? Number(evidence.amount) : 0);
    if (![deposit, total, collected, credit].every(v => Number.isSafeInteger(v) && v >= 0) || deposit + collected + credit !== total) throw new Error("مبالغ إيصال التسليم غير متصالحة");
    lines.push({ label: "قيمة الخدمة", value: money(total) }, { label: "الوديعة المطبقة سابقاً", value: money(deposit) }, { label: "المقبوض عند التسليم", value: money(collected) }, { label: "المحول إلى ذمة", value: money(credit) });
    for (const allocation of evidence.allocations || []) lines.push({ label: `قناة الدفع — ${safe(methods[allocation.paymentMethod] || allocation.paymentMethod)}`, value: money(allocation.amountIqd) });
  } else if (evidence.eventType === "custody_released") {
    lines.push({ label: "اسم المستلم", value: safe(evidence.recipientName) }, { label: "مرجع إقرار الاستلام", value: safe(evidence.confirmationReference) }, { label: "النتيجة", value: safe(evidence.outcome) }, { label: "إيراد إصلاح", value: money(0) });
  } else {
    if (!Number.isSafeInteger(evidence.amountIqd) || evidence.amountIqd <= 0 || !evidence.journalEntryId) throw new Error("إيصال العربون غير موثق");
    lines.push({ label: "المبلغ", value: money(evidence.amountIqd) }, { label: "قناة الدفع", value: safe(methods[evidence.paymentMethod] || evidence.paymentMethod) }, { label: "مرجع الدفع", value: safe(evidence.paymentReference || evidence.cashTransactionId || "—") });
  }
  const content = `${headerHTML(safeSettings, labels[evidence.eventType], "MILON · Documented Payment / Custody", COLORS.darkHeader)}${trackingIdentityHTML(item.id)}${infoCardHTML("الأثر الموثق — لا ينشئ إيراداً إضافياً", lines)}${signaturesHTML()}${footerHTML(safeSettings)}`;
  return wrapInvoice(content, safe(labels[evidence.eventType]));
}
