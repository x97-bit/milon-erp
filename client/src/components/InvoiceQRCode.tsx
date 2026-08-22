import { formatDate } from "@/lib/formatDate";
/**
 * Invoice QR Code Component
 * Generates a QR code containing invoice details for quick verification
 * Uses canvas-based rendering for both screen display and PDF embedding
 */

import { useEffect, useRef, useState } from "react";
import QRCode from "qrcode";

interface InvoiceQRData {
  invoiceNumber: string;
  date: string;
  customerName: string;
  totalAmount: number;
  currency: string;
  storeName: string;
  sellerName: string;
  itemsCount: number;
}

interface InvoiceQRCodeProps {
  data: InvoiceQRData;
  size?: number;
}

/**
 * Build a compact string from invoice data for the QR code
 */
function buildQRContent(data: InvoiceQRData): string {
  const lines = [
    `INV: ${data.invoiceNumber}`,
    `DATE: ${data.date}`,
    `STORE: ${data.storeName}`,
    `SELLER: ${data.sellerName}`,
    `CUSTOMER: ${data.customerName}`,
    `ITEMS: ${data.itemsCount}`,
    `TOTAL: ${new Intl.NumberFormat("en-US").format(data.totalAmount)} ${data.currency}`,
  ];
  return lines.join("\n");
}

/**
 * Generate QR code as a data URL (base64 PNG)
 * Used for embedding in PDFs and print views
 */
export async function generateQRDataURL(data: InvoiceQRData): Promise<string> {
  const content = buildQRContent(data);
  try {
    const dataUrl = await QRCode.toDataURL(content, {
      width: 140,
      margin: 1,
      color: {
        dark: "#0f172a",
        light: "#ffffff",
      },
      errorCorrectionLevel: "M",
    });
    return dataUrl;
  } catch {
    return "";
  }
}

/**
 * React component that renders a QR code on a canvas
 */
export function InvoiceQRCode({ data, size = 120 }: InvoiceQRCodeProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    if (!canvasRef.current) return;
    const content = buildQRContent(data);
    QRCode.toCanvas(canvasRef.current, content, {
      width: size,
      margin: 1,
      color: {
        dark: "#0f172a",
        light: "#ffffff",
      },
      errorCorrectionLevel: "M",
    }).catch(() => setError(true));
  }, [data, size]);

  if (error) return null;

  return (
    <div style={{
      display: "flex",
      flexDirection: "column",
      alignItems: "center",
      gap: "4px",
    }}>
      <canvas
        ref={canvasRef}
        style={{
          width: `${size}px`,
          height: `${size}px`,
          borderRadius: "6px",
          border: "1px solid #e2e8f0",
        }}
      />
      <div style={{
        fontSize: "8px",
        color: "#94a3b8",
        fontWeight: 600,
        letterSpacing: "0.5px",
        textAlign: "center",
      }}>
        QR VERIFICATION
      </div>
    </div>
  );
}

export type { InvoiceQRData };
