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
import { resolveStoreLogoUrl } from "@shared/brand";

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
  const storeName = settings.storeNameArabic || 'متجر ميلون';
  const storeNameEn = (settings.storeNameEnglish || 'Milon Store').toUpperCase();
  const logoUrl = resolveStoreLogoUrl(settings.logoUrl);
  const bgColor = badgeColor || COLORS.accent;

  return `
    <div style="display:flex;align-items:center;justify-content:space-between;padding-bottom:16px;border-bottom:3px solid ${bgColor};margin-bottom:16px;">
      <div style="display:flex;align-items:center;gap:16px;">
        <div style="width:80px;height:80px;border-radius:12px;overflow:hidden;border:2px solid ${COLORS.border};display:flex;align-items:center;justify-content:center;background:${COLORS.headerBg};flex-shrink:0;">
          <img src="${logoUrl}" alt="Logo" style="max-height:72px;max-width:72px;object-fit:contain;" onerror="this.parentElement.style.display='none'" />
        </div>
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
  const storeName = settings.storeNameArabic || 'متجر ميلون';
  const storeNameEn = (settings.storeNameEnglish || 'Milon Store').toUpperCase();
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
  const receiptDate = item.receivedDate || new Date().toISOString().split("T")[0];

  const content = `
    ${headerHTML(settings, 'إيصال استلام صيانة', 'Maintenance Intake Receipt')}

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
  const deliveryDate = new Date().toISOString().split("T")[0];
  const customerPrice = item.chargeAmount || 0;

  const content = `
    ${headerHTML(settings, 'فاتورة تسليم صيانة', 'Maintenance Delivery Invoice', '#166534')}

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
        <span style="font-size:14px;font-weight:700;color:${COLORS.success};">تم التسليم ✓</span>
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
          <li>ضمان الصيانة: 7 أيام من تاريخ التسليم (لنفس العطل فقط)</li>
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
  const deliveryDate = new Date().toISOString().split("T")[0];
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
          <li>ضمان الصيانة: 7 أيام من تاريخ التسليم (لنفس العطل فقط)</li>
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
  const printDate = new Date().toISOString().split("T")[0];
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
            <td style="padding:9px 12px;font-size:13px;font-weight:700;color:${COLORS.accent};border-bottom:1px solid ${COLORS.border};border-left:1px solid ${COLORS.border};">المبلغ المحصّل من الزبون</td>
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
      <div style="font-size:10px;color:${COLORS.textSecondary};margin-top:4px;direction:ltr;letter-spacing:0.5px;">${(settings.storeNameEnglish || 'Milon Store').toUpperCase()} ${settings.phone ? '| ' + settings.phone : ''}</div>
    </div>
  `;

  return wrapInvoice(content, `فاتورة داخلية - ${invoiceNumber}`);
}
