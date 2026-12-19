/**
 * WarrantyCard - Printable warranty certificate with real QR code
 * Elegant design matching the Apple-inspired theme
 */
import { Button } from "@/components/ui/button";
import { Printer } from "lucide-react";
import { toast } from "sonner";
import QRCode from "qrcode";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";

interface WarrantyCardProps {
  warranty: {
    warrantyNumber: string;
    verifyKey?: string | null;
    customerName: string;
    customerPhone?: string | null;
    deviceName: string;
    deviceModel?: string | null;
    deviceColor?: string | null;
    deviceImei?: string | null;
    deviceStorage?: string | null;
    warrantyType: string;
    startDate: string;
    endDate: string;
    durationDays: number;
    conditions?: string | null;
    exclusions?: string | null;
  };
  storeName?: string;
  storePhone?: string;
}

const WARRANTY_TYPE_AR: Record<string, string> = {
  comprehensive: "شاملة",
  screen: "شاشة فقط",
  battery: "بطارية فقط",
  software: "سوفتوير",
  custom: "مخصصة",
};

export function WarrantyCard({ warranty, storeName = "Milon", storePhone }: WarrantyCardProps) {
  const { text } = useWorkspaceLanguage();
  const handlePrint = async () => {
    // Generate real QR code with verification URL
    const verifyUrl = `${window.location.origin}/warranty/verify?wn=${encodeURIComponent(warranty.warrantyNumber)}${warranty.verifyKey ? `&k=${encodeURIComponent(warranty.verifyKey)}` : ""}`;
    const qrDataUrl = await QRCode.toDataURL(verifyUrl, {
      width: 150,
      margin: 1,
      color: { dark: "#1d1d1f", light: "#ffffff" },
      errorCorrectionLevel: "M",
    });

    const html = generateWarrantyHTML(warranty, storeName, storePhone, qrDataUrl);
    const iframe = document.createElement("iframe");
    iframe.style.position = "absolute";
    iframe.style.left = "-9999px";
    iframe.style.top = "0";
    iframe.style.width = "210mm";
    iframe.style.height = "148mm";
    iframe.style.border = "none";
    document.body.appendChild(iframe);
    iframe.contentDocument?.open();
    iframe.contentDocument?.write(html);
    iframe.contentDocument?.close();
    iframe.onload = () => {
      setTimeout(() => {
        iframe.contentWindow?.print();
        setTimeout(() => {
          document.body.removeChild(iframe);
        }, 1000);
      }, 500);
    };
    toast.success(text("جاري طباعة بطاقة الضمان...", "Preparing the warranty card for printing..."));
  };

  return (
    <Button
      onClick={handlePrint}
      variant="outline"
      className="counter-action-secondary min-h-11 rounded-xl gap-2 text-sm"
    >
      <Printer className="w-4 h-4" aria-hidden="true" />
      {text("طباعة بطاقة الضمان", "Print warranty card")}
    </Button>
  );
}

function generateWarrantyHTML(
  warranty: WarrantyCardProps["warranty"],
  storeName: string,
  storePhone?: string,
  qrDataUrl?: string
): string {
  const typeLabel = WARRANTY_TYPE_AR[warranty.warrantyType] || warranty.warrantyType;

  return `<!DOCTYPE html>
<html dir="rtl" lang="ar">
<head>
  <meta charset="UTF-8">
  <title>بطاقة ضمان - ${warranty.warrantyNumber}</title>
  <style>
    @import url('https://fonts.googleapis.com/css2?family=Tajawal:wght@300;400;500;700;800&display=swap');
    
    * { margin: 0; padding: 0; box-sizing: border-box; }
    
    @page {
      size: A5 landscape;
      margin: 0;
    }
    
    body {
      font-family: 'Tajawal', sans-serif;
      background: #fff;
      color: #1d1d1f;
      width: 210mm;
      height: 148mm;
      overflow: hidden;
    }
    
    .card {
      width: 100%;
      height: 100%;
      padding: 12mm;
      position: relative;
      background: linear-gradient(135deg, #f8f9fa 0%, #ffffff 50%, #f0f4f8 100%);
      border: 2px solid #e5e7eb;
    }
    
    .card::before {
      content: '';
      position: absolute;
      top: 0;
      right: 0;
      width: 60mm;
      height: 60mm;
      background: radial-gradient(circle at top right, rgba(34, 197, 94, 0.06) 0%, transparent 70%);
    }
    
    .card::after {
      content: '';
      position: absolute;
      bottom: 0;
      left: 0;
      width: 80mm;
      height: 80mm;
      background: radial-gradient(circle at bottom left, rgba(59, 130, 246, 0.04) 0%, transparent 70%);
    }
    
    .header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      margin-bottom: 8mm;
      padding-bottom: 4mm;
      border-bottom: 1.5px solid #e5e7eb;
    }
    
    .store-name {
      font-size: 18pt;
      font-weight: 800;
      color: #1a1f2e;
      letter-spacing: -0.5px;
    }
    
    .warranty-badge {
      display: flex;
      align-items: center;
      gap: 2mm;
      background: linear-gradient(135deg, #2d6a4f, #1b4332);
      color: white;
      padding: 2mm 5mm;
      border-radius: 6mm;
      font-size: 9pt;
      font-weight: 700;
    }
    
    .warranty-number {
      font-size: 8pt;
      color: #6b7280;
      font-family: monospace;
      margin-top: 1mm;
    }
    
    .content {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 5mm;
      margin-bottom: 6mm;
    }
    
    .section {
      background: rgba(255, 255, 255, 0.8);
      border: 1px solid #e5e7eb;
      border-radius: 3mm;
      padding: 4mm;
    }
    
    .section-title {
      font-size: 8pt;
      font-weight: 700;
      color: #374151;
      margin-bottom: 2mm;
      text-transform: uppercase;
      letter-spacing: 0.5px;
    }
    
    .field {
      display: flex;
      justify-content: space-between;
      align-items: center;
      padding: 1mm 0;
      font-size: 8.5pt;
    }
    
    .field-label {
      color: #6b7280;
      font-weight: 400;
    }
    
    .field-value {
      color: #1d1d1f;
      font-weight: 600;
      text-align: left;
      direction: ltr;
    }
    
    .dates {
      display: flex;
      justify-content: space-around;
      background: #f0fdf4;
      border: 1px solid #bbf7d0;
      border-radius: 3mm;
      padding: 3mm 5mm;
      margin-bottom: 5mm;
    }
    
    .date-item {
      text-align: center;
    }
    
    .date-label {
      font-size: 7pt;
      color: #6b7280;
      margin-bottom: 1mm;
    }
    
    .date-value {
      font-size: 10pt;
      font-weight: 700;
      color: #166534;
    }
    
    .duration-badge {
      background: #dcfce7;
      color: #166534;
      padding: 1mm 3mm;
      border-radius: 2mm;
      font-size: 8pt;
      font-weight: 700;
    }
    
    .footer {
      position: absolute;
      bottom: 8mm;
      right: 12mm;
      left: 12mm;
      display: flex;
      justify-content: space-between;
      align-items: flex-end;
      font-size: 7pt;
      color: #9ca3af;
      border-top: 1px solid #e5e7eb;
      padding-top: 3mm;
    }
    
    .conditions {
      font-size: 6.5pt;
      color: #6b7280;
      line-height: 1.6;
      max-width: 65%;
    }
    
    .conditions strong {
      color: #ef4444;
      font-weight: 700;
    }
    
    .qr-section {
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 1mm;
    }
    
    .qr-section img {
      width: 18mm;
      height: 18mm;
      border-radius: 1.5mm;
    }
    
    .qr-label {
      font-size: 5.5pt;
      color: #6b7280;
      text-align: center;
    }
    
    @media print {
      body { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    }
  </style>
</head>
<body>
  <div class="card">
    <div class="header">
      <div>
        <div class="store-name">${storeName}</div>
        <div class="warranty-number">${warranty.warrantyNumber}</div>
        ${storePhone ? `<div class="warranty-number">هاتف: ${storePhone}</div>` : ""}
      </div>
      <div class="warranty-badge">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="m9 12 2 2 4-4"/></svg>
        بطاقة ضمان
      </div>
    </div>
    
    <div class="content">
      <div class="section">
        <div class="section-title">معلومات الجهاز</div>
        <div class="field"><span class="field-label">الجهاز</span><span class="field-value">${warranty.deviceName}</span></div>
        ${warranty.deviceModel ? `<div class="field"><span class="field-label">الموديل</span><span class="field-value">${warranty.deviceModel}</span></div>` : ""}
        ${warranty.deviceColor ? `<div class="field"><span class="field-label">اللون</span><span class="field-value">${warranty.deviceColor}</span></div>` : ""}
        ${warranty.deviceImei ? `<div class="field"><span class="field-label">IMEI</span><span class="field-value" style="font-family:monospace;font-size:7.5pt">${warranty.deviceImei}</span></div>` : ""}
        ${warranty.deviceStorage ? `<div class="field"><span class="field-label">التخزين</span><span class="field-value">${warranty.deviceStorage}</span></div>` : ""}
      </div>
      
      <div class="section">
        <div class="section-title">معلومات العميل</div>
        <div class="field"><span class="field-label">الاسم</span><span class="field-value">${warranty.customerName}</span></div>
        ${warranty.customerPhone ? `<div class="field"><span class="field-label">الهاتف</span><span class="field-value" style="direction:ltr">${warranty.customerPhone}</span></div>` : ""}
        <div class="field"><span class="field-label">نوع الضمان</span><span class="field-value">${typeLabel}</span></div>
        <div class="field"><span class="field-label">المدة</span><span class="field-value"><span class="duration-badge">${warranty.durationDays} يوم</span></span></div>
      </div>
    </div>
    
    <div class="dates">
      <div class="date-item">
        <div class="date-label">تاريخ البدء</div>
        <div class="date-value">${warranty.startDate}</div>
      </div>
      <div class="date-item">
        <div class="date-label">تاريخ الانتهاء</div>
        <div class="date-value">${warranty.endDate}</div>
      </div>
    </div>
    
    <div class="footer">
      <div class="conditions">
        ${warranty.conditions ? `<div style="margin-bottom:1mm">${warranty.conditions}</div>` : ""}
        ${warranty.exclusions ? `<strong>الاستثناءات:</strong> ${warranty.exclusions}` : ""}
      </div>
      <div class="qr-section">
        ${qrDataUrl ? `<img src="${qrDataUrl}" alt="QR Code" />` : ""}
        <span class="qr-label">امسح للتحقق من الضمان</span>
      </div>
    </div>
  </div>
</body>
</html>`;
}
