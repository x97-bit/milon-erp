import { useState, useMemo, useRef } from "react";
import { trpc } from "@/lib/trpc";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Search, User, Truck, Users, FileText, ArrowDownCircle, ArrowUpCircle, Printer, Building2, Receipt, CreditCard, Wallet, Calendar, Package, Download } from "lucide-react";
import { formatDate } from "@/lib/formatDate";
import { BRAND_MARK_URL } from "@shared/brand";

// ===== PDF EXPORT HELPER =====
function generatePDF(_title: string, subtitle: string, stats: {label: string; value: string; color?: string}[], headers: string[], rows: string[][]) {
  const printWindow = window.open("", "_blank");
  if (!printWindow) return;
  const logoUrl = BRAND_MARK_URL;
  const statsHtml = stats.map(s => `<div class="stat"><span class="stat-label">${s.label}</span><span class="stat-value">${s.value}</span></div>`).join("");
  const rowsHtml = rows.map((row, i) => `<tr>${row.map(cell => `<td>${cell}</td>`).join("")}</tr>`).join("");
  const headersHtml = headers.map(h => `<th>${h}</th>`).join("");
  const dateStr = new Date().toLocaleDateString("en-GB");
  const timeStr = new Date().toLocaleTimeString("en-GB", {hour:"2-digit",minute:"2-digit"});
  const docNum = `MS-${Date.now().toString(36).toUpperCase().slice(-6)}`;
  printWindow.document.write(`<!DOCTYPE html><html dir="rtl"><head><meta charset="utf-8"><title>كشف حساب — ${subtitle}</title>
  <style>
    @import url('https://fonts.googleapis.com/css2?family=Cairo:wght@400;600;700&display=swap');
    *{margin:0;padding:0;box-sizing:border-box}
    body{font-family:'Cairo',sans-serif;color:#000;background:#fff;max-width:210mm;margin:0 auto;padding:0;font-size:12px;line-height:1.5}
    
    /* Header */
    .header{background:#1a1a2e;color:#fff;padding:20px 36px;display:flex;justify-content:space-between;align-items:center}
    .header-right{display:flex;align-items:center;gap:12px}
    .header-logo{width:48px;height:48px;object-fit:contain;border-radius:50%;background:rgba(255,255,255,0.95);padding:4px;box-shadow:0 2px 8px rgba(0,0,0,0.2)}
    .header-brand h1{font-size:15px;font-weight:700;color:#fff;margin:0;line-height:1.2;letter-spacing:0.5px}
    .header-brand p{font-size:9px;color:rgba(255,255,255,0.55);margin:2px 0 0 0;font-weight:400}
    .header-center{text-align:center}
    .header-center h2{font-size:18px;font-weight:700;color:#fff;margin:0;letter-spacing:2px}
    .header-left{text-align:left;font-size:10px;color:rgba(255,255,255,0.65);line-height:1.8}
    
    /* Content area */
    .content{padding:20px 36px 24px}
    
    /* Document info */
    .doc-info{display:flex;justify-content:space-between;align-items:baseline;margin-bottom:16px;padding:10px 14px;background:#f8f9fa;border-bottom:2px solid #1a1a2e}
    .doc-info-right{font-size:14px;font-weight:700;color:#000}
    .doc-info-left{font-size:11px;color:#555}
    
    /* Stats row */
    .stats{display:flex;gap:0;margin-bottom:20px;border:1px solid #000}
    .stat{flex:1;padding:10px 12px;text-align:center;border-left:1px solid #000}
    .stat:last-child{border-left:none}
    .stat-label{display:block;font-size:10px;color:#555;margin-bottom:3px}
    .stat-value{display:block;font-size:14px;font-weight:700;color:#000}
    
    /* Table */
    table{width:100%;border-collapse:collapse;border:1px solid #2a2a4a}
    th{text-align:right;padding:8px 10px;font-size:11px;color:#fff;font-weight:600;background:#1a1a2e;border:1px solid #2a2a4a}
    td{padding:7px 10px;font-size:11px;color:#111;border:1px solid #e0e0e0}
    tr:nth-child(even) td{background:#fafafa}
    .credit{color:#000;font-weight:700}.debit{color:#000;font-weight:700}
    
    /* Totals row */
    tr.total td{font-weight:700;background:#f0f0f0;border-top:2px solid #000}
    
    /* Footer */
    .footer{margin-top:24px;padding:12px 36px;background:#1a1a2e;display:flex;justify-content:space-between;align-items:center;font-size:9px;color:rgba(255,255,255,0.6)}
    .footer-right{display:flex;align-items:center;gap:8px}
    .footer-logo{width:22px;height:22px;object-fit:contain;border-radius:50%;background:rgba(255,255,255,0.9);padding:2px;opacity:0.9}
    
    /* Print */
    @media print{
      body{padding:0;-webkit-print-color-adjust:exact;print-color-adjust:exact}
      @page{size:A4;margin:8mm 0}
      .header,.footer,th{-webkit-print-color-adjust:exact;print-color-adjust:exact}
    }
  </style></head><body>
  
  <div class="header">
    <div class="header-right">
      <img src="${logoUrl}" class="header-logo" alt="Milon" />
      <div class="header-brand">
        <h1>Milon</h1>
      </div>
    </div>
    <div class="header-center">
      <h2>كشف حساب</h2>
    </div>
    <div class="header-left">
      Date: ${dateStr}<br/>
      Time: ${timeStr}<br/>
      Doc: ${docNum}
    </div>
  </div>
  
  <div class="content">
  <div class="doc-info">
    <div class="doc-info-right"><strong style="font-size:14px">${subtitle}</strong></div>
    <div class="doc-info-left">Statement Date: ${dateStr}</div>
  </div>
  
  <div class="stats">${statsHtml}</div>
  
  <table><thead><tr>${headersHtml}</tr></thead><tbody>${rowsHtml}</tbody></table>
  </div>
  
  <div class="footer">
    <div class="footer-right">
      <img src="${logoUrl}" class="footer-logo" alt="" />
      <span>Milon ERP</span>
    </div>
    <div>Page 1 of 1</div>
    <div>${docNum}</div>
  </div>
  
  </body></html>`);
  printWindow.document.close();
  setTimeout(() => printWindow.print(), 400);
}

// ===== EXCEL EXPORT HELPER =====
function generateExcel(title: string, subtitle: string, headers: string[], rows: string[][]) {
  // Generate CSV with BOM for Arabic support in Excel
  const BOM = "\uFEFF";
  const csvHeaders = headers.join(",");
  const csvRows = rows.map(row => row.map(cell => `"${(cell || "").replace(/"/g, '""')}"`).join(",")).join("\n");
  const csvContent = BOM + csvHeaders + "\n" + csvRows;
  const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${title} - ${subtitle} - ${new Date().toLocaleDateString("en-GB")}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

// ===== DATE RANGE FILTER =====
function DateRangeBar({ from, to, onFromChange, onToChange, onClear }: { from: string; to: string; onFromChange: (v: string) => void; onToChange: (v: string) => void; onClear: () => void }) {
  return (
    <div className="flex flex-wrap items-center gap-3 p-4 bg-muted/30 rounded-xl border border-border">
      <Calendar className="w-5 h-5 text-muted-foreground" />
      <span className="text-[14px] text-muted-foreground font-medium">فلترة بالتاريخ:</span>
      <Input type="date" value={from} onChange={e => onFromChange(e.target.value)} className="h-10 w-40 text-[14px] rounded-lg" placeholder="من" />
      <span className="text-muted-foreground">—</span>
      <Input type="date" value={to} onChange={e => onToChange(e.target.value)} className="h-10 w-40 text-[14px] rounded-lg" placeholder="إلى" />
      {(from || to) && <Button variant="ghost" size="sm" onClick={onClear} className="text-[13px] text-muted-foreground">مسح</Button>}
    </div>
  );
}

// ===== CUSTOMER STATEMENT =====
function CustomerStatement() {
  const [search, setSearch] = useState("");
  const [selectedCustomer, setSelectedCustomer] = useState<string | null>(null);
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");

  const { data: salesData } = trpc.sales.list.useQuery({ limit: 500 });
  const { data: debtsData } = trpc.debts.list.useQuery(undefined);
  const { data: installmentsData } = trpc.installments.list.useQuery({ status: "all" });

  const customers = useMemo(() => {
    const map = new Map<string, { name: string; totalSales: number; totalDebts: number; totalInstallments: number; totalQuantity: number; transactions: any[] }>();

    (salesData?.items || []).forEach((sale: any) => {
      const name = sale.customerName || "عميل غير معروف";
      if (!map.has(name)) map.set(name, { name, totalSales: 0, totalDebts: 0, totalInstallments: 0, totalQuantity: 0, transactions: [] });
      const c = map.get(name)!;
      const qty = sale.items?.length || 1;
      c.totalSales += sale.totalPriceDinar || 0;
      c.totalQuantity += qty;
      c.transactions.push({ type: "sale", date: sale.saleDate, amount: sale.totalPriceDinar || 0, quantity: qty, description: `فاتورة #${sale.invoiceNumber} — ${qty} عنصر`, direction: "in" });
    });

    ((debtsData as any[]) || []).forEach((debt: any) => {
      const name = debt.customerName;
      if (!map.has(name)) map.set(name, { name, totalSales: 0, totalDebts: 0, totalInstallments: 0, totalQuantity: 0, transactions: [] });
      const c = map.get(name)!;
      c.totalDebts += parseFloat(debt.remainingAmount) || 0;
      c.transactions.push({ type: "debt", date: debt.createdAt, amount: parseFloat(debt.totalAmount) || 0, quantity: 0, description: `دين — متبقي: ${parseFloat(debt.remainingAmount)?.toLocaleString()} IQD`, direction: "out" });
    });

    (((installmentsData as any)?.items || installmentsData || []) as any[]).forEach((inst: any) => {
      const name = inst.customerName;
      if (!map.has(name)) map.set(name, { name, totalSales: 0, totalDebts: 0, totalInstallments: 0, totalQuantity: 0, transactions: [] });
      const c = map.get(name)!;
      c.totalInstallments += parseFloat(inst.remainingAmount) || 0;
      c.transactions.push({ type: "installment", date: inst.createdAt, amount: parseFloat(inst.totalPrice) || 0, quantity: 0, description: `أقساط — متبقي: ${parseFloat(inst.remainingAmount)?.toLocaleString()} IQD`, direction: "out" });
    });

    return Array.from(map.values()).filter(c => !search || c.name.includes(search));
  }, [salesData, debtsData, installmentsData, search]);

  const selected = selectedCustomer ? customers.find(c => c.name === selectedCustomer) : null;
  const filteredTxns = useMemo(() => {
    if (!selected) return [];
    return selected.transactions
      .filter(t => { const d = formatDate(t.date); return (!dateFrom || d >= dateFrom) && (!dateTo || d <= dateTo); })
      .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
  }, [selected, dateFrom, dateTo]);

  const handleExportPDF = () => {
    if (!selected) return;
    generatePDF("كشف حساب", selected.name,
      [{ label: "إجمالي المشتريات", value: `${selected.totalSales.toLocaleString()} IQD` },
       { label: "الكمية الإجمالية", value: `${selected.totalQuantity}` },
       { label: "الديون المتبقية", value: `${selected.totalDebts.toLocaleString()} IQD`, color: "#dc2626" },
       { label: "الأقساط المتبقية", value: `${selected.totalInstallments.toLocaleString()} IQD`, color: "#ea580c" }],
      ["#", "النوع", "الوصف", "الكمية", "التاريخ", "المبلغ (IQD)", "الرصيد (IQD)"],
      filteredTxns.map((t, i) => {
        const bal = filteredTxns.slice(0, i + 1).reduce((b, x) => x.type === "sale" ? b + x.amount : b - x.amount, 0);
        return [
        `${i+1}`, t.type === "sale" ? "بيع" : t.type === "debt" ? "دين" : "أقساط",
        t.description, t.quantity > 0 ? `${t.quantity}` : "—", formatDate(t.date),
        `<span class="${t.type === "sale" ? "credit" : "debit"}">${t.amount.toLocaleString()}</span>`,
        `${bal.toLocaleString()}`
        ];
      })
    );
  };

  const handleExportExcel = () => {
    if (!selected) return;
    generateExcel("كشف حساب", selected.name,
      ["#", "النوع", "الوصف", "الكمية", "التاريخ", "المبلغ (IQD)", "الرصيد (IQD)"],
      filteredTxns.map((t, i) => {
        const bal = filteredTxns.slice(0, i + 1).reduce((b, x) => x.type === "sale" ? b + x.amount : b - x.amount, 0);
        return [`${i+1}`, t.type === "sale" ? "بيع" : t.type === "debt" ? "دين" : "أقساط", t.description, t.quantity > 0 ? `${t.quantity}` : "—", formatDate(t.date), `${t.amount}`, `${bal}`];
      })
    );
  };


  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row gap-4">
        <div className="relative flex-1 max-w-lg">
          <Search className="absolute right-4 top-1/2 -translate-y-1/2 w-5 h-5 text-muted-foreground" />
          <Input value={search} onChange={e => setSearch(e.target.value)} placeholder="بحث عن عميل..." className="pr-12 h-12 text-[15px] rounded-xl" id="customer-search" name="customer-search" />
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="space-y-3 max-h-[600px] overflow-y-auto pr-1">
          {customers.map(c => (
            <div key={c.name} className={`cursor-pointer rounded-2xl border p-5 transition-all hover:shadow-md ${selectedCustomer === c.name ? "ring-2 ring-primary bg-primary/5 border-primary/30" : "border-border bg-card hover:bg-muted/30"}`} onClick={() => setSelectedCustomer(c.name)}>
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <div className="w-11 h-11 rounded-xl bg-blue-50 flex items-center justify-center"><User className="w-5 h-5 text-blue-600" /></div>
                  <div>
                    <span className="font-semibold text-[15px] text-foreground">{c.name}</span>
                    <p className="text-sm text-muted-foreground mt-0.5">{c.totalQuantity} عنصر — {c.transactions.length} حركة</p>
                  </div>
                </div>
                <div className="flex flex-col items-end gap-1.5">
                  {c.totalDebts > 0 && <Badge variant="destructive" className="text-[13px] px-3 py-1">دين: {c.totalDebts.toLocaleString()}</Badge>}
                  {c.totalInstallments > 0 && <Badge variant="outline" className="text-[13px] px-3 py-1">أقساط: {c.totalInstallments.toLocaleString()}</Badge>}
                  {c.totalDebts === 0 && c.totalInstallments === 0 && <Badge variant="outline" className="text-[13px] px-3 py-1 text-green-600 border-green-200 bg-green-50">مسدد</Badge>}
                </div>
              </div>
            </div>
          ))}
          {customers.length === 0 && <p className="text-center text-muted-foreground py-12 text-[15px]">لا يوجد عملاء</p>}
        </div>

        <div className="lg:col-span-2">
          {selected ? (
            <div className="bg-card border border-border rounded-2xl overflow-hidden">
              <div className="p-6 border-b border-border bg-muted/20">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-4">
                    <div className="w-14 h-14 rounded-2xl bg-primary/10 flex items-center justify-center"><Receipt className="w-7 h-7 text-primary" /></div>
                    <div><h3 className="text-xl font-bold text-foreground">كشف حساب</h3><p className="text-[15px] text-muted-foreground mt-1">{selected.name}</p></div>
                  </div>
                  <div className="flex gap-2">
                    <Button variant="outline" onClick={handleExportPDF} className="h-11 px-5 text-[14px] rounded-xl gap-2"><Download className="w-4 h-4" />PDF</Button><Button variant="outline" onClick={handleExportExcel} className="h-11 px-5 text-[14px] rounded-xl gap-2"><Download className="w-4 h-4" />Excel</Button>
                  </div>
                </div>
              </div>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-4 p-6">
                <div className="bg-blue-50 rounded-2xl p-5 text-center"><div className="flex items-center justify-center gap-2 mb-2"><Wallet className="w-5 h-5 text-blue-600" /><p className="text-sm text-blue-600 font-medium">المشتريات</p></div><p className="text-2xl font-bold text-blue-700">{selected.totalSales.toLocaleString()}</p><p className="text-sm text-blue-500 mt-1">IQD</p></div>
                <div className="bg-violet-50 rounded-2xl p-5 text-center"><div className="flex items-center justify-center gap-2 mb-2"><Package className="w-5 h-5 text-violet-600" /><p className="text-sm text-violet-600 font-medium">الكمية</p></div><p className="text-2xl font-bold text-violet-700">{selected.totalQuantity}</p><p className="text-sm text-violet-500 mt-1">عنصر</p></div>
                <div className="bg-red-50 rounded-2xl p-5 text-center"><div className="flex items-center justify-center gap-2 mb-2"><CreditCard className="w-5 h-5 text-red-600" /><p className="text-sm text-red-600 font-medium">الديون</p></div><p className="text-2xl font-bold text-red-700">{selected.totalDebts.toLocaleString()}</p><p className="text-sm text-red-500 mt-1">IQD</p></div>
                <div className="bg-orange-50 rounded-2xl p-5 text-center"><div className="flex items-center justify-center gap-2 mb-2"><Calendar className="w-5 h-5 text-orange-600" /><p className="text-sm text-orange-600 font-medium">الأقساط</p></div><p className="text-2xl font-bold text-orange-700">{selected.totalInstallments.toLocaleString()}</p><p className="text-sm text-orange-500 mt-1">IQD</p></div>
              </div>
              <div className="px-6"><DateRangeBar from={dateFrom} to={dateTo} onFromChange={setDateFrom} onToChange={setDateTo} onClear={() => { setDateFrom(""); setDateTo(""); }} /></div>
              <div className="px-6 pb-6 mt-4">
                <h4 className="text-[15px] font-semibold text-foreground mb-4">سجل الحركات ({filteredTxns.length})</h4>
                <div className="border border-border rounded-xl overflow-hidden">
                  <table className="w-full">
                    <thead><tr className="bg-muted/50">
                      <th className="text-right px-5 py-3.5 text-[13px] font-semibold text-muted-foreground">#</th>
                      <th className="text-right px-5 py-3.5 text-[13px] font-semibold text-muted-foreground">النوع</th>
                      <th className="text-right px-5 py-3.5 text-[13px] font-semibold text-muted-foreground">الوصف</th>
                      <th className="text-right px-5 py-3.5 text-[13px] font-semibold text-muted-foreground">الكمية</th>
                      <th className="text-right px-5 py-3.5 text-[13px] font-semibold text-muted-foreground">التاريخ</th>
                      <th className="text-right px-5 py-3.5 text-[13px] font-semibold text-muted-foreground">المبلغ</th>
                      <th className="text-right px-5 py-3.5 text-[13px] font-semibold text-muted-foreground">الرصيد</th>
                    </tr></thead>
                    <tbody>
                      {filteredTxns.map((txn, i) => {
                        const runningBalance = filteredTxns.slice(0, i + 1).reduce((bal, t) => t.type === "sale" ? bal + t.amount : bal - t.amount, 0);
                        return (
                        <tr key={i} className="border-t border-border/50 hover:bg-muted/30 transition-colors">
                          <td className="px-5 py-4 text-[14px] text-muted-foreground">{i + 1}</td>
                          <td className="px-5 py-4"><div className="flex items-center gap-2">{txn.type === "sale" ? <ArrowDownCircle className="w-5 h-5 text-green-500" /> : <ArrowUpCircle className="w-5 h-5 text-red-500" />}<span className="text-[14px] font-medium">{txn.type === "sale" ? "بيع" : txn.type === "debt" ? "دين" : "أقساط"}</span></div></td>
                          <td className="px-5 py-4 text-[14px] text-foreground">{txn.description}</td>
                          <td className="px-5 py-4 text-[14px] font-medium">{txn.quantity > 0 ? txn.quantity : "—"}</td>
                          <td className="px-5 py-4 text-[14px] text-muted-foreground">{formatDate(txn.date)}</td>
                          <td className={`px-5 py-4 text-[15px] font-semibold ${txn.type === "sale" ? "text-green-600" : "text-red-600"}`}>{txn.amount.toLocaleString()} IQD</td>
                          <td className={`px-5 py-4 text-[15px] font-bold ${runningBalance >= 0 ? "text-foreground" : "text-red-600"}`}>{runningBalance.toLocaleString()} IQD</td>
                        </tr>
                        );
                      })}
                    </tbody>
                  </table>
                  {filteredTxns.length === 0 && <p className="text-center text-muted-foreground py-8 text-[15px]">لا توجد حركات</p>}
                </div>
              </div>
            </div>
          ) : (
            <div className="border-2 border-dashed border-border rounded-2xl flex flex-col items-center justify-center py-24 text-muted-foreground"><Receipt className="w-12 h-12 mb-4 opacity-30" /><p className="text-[16px]">اختر عميلاً لعرض كشف حسابه</p></div>
          )}
        </div>
      </div>
    </div>
  );
}

// ===== SUPPLIER STATEMENT =====
function SupplierStatement() {
  const [search, setSearch] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");

  const { data: suppliers } = trpc.suppliers.list.useQuery();
  const { data: purchasesData } = trpc.supplierPurchases.listBySupplier.useQuery({ supplierId: selectedId! }, { enabled: !!selectedId });
  const { data: paymentsData } = trpc.supplierPayments.list.useQuery(undefined, { enabled: !!selectedId });

  const filteredSuppliers = (suppliers || []).filter((s: any) => !search || s.name.includes(search));
  const selected = selectedId ? (suppliers || []).find((s: any) => s.id === selectedId) : null;

  const supplierPayments = useMemo(() => (paymentsData || []).filter((p: any) => p.supplierId === selectedId), [paymentsData, selectedId]);

  const transactions = useMemo(() => {
    if (!selectedId) return [];
    const txns: any[] = [];
    (purchasesData || []).forEach((p: any) => {
      txns.push({ type: "purchase", date: p.purchaseDate, amount: p.priceIQD || 0, quantity: p.quantity || 1, description: `${p.name}${p.color ? ` — ${p.color}` : ""}${p.imei ? ` — ${p.imei}` : ""}`, direction: "out" });
    });
    supplierPayments.forEach((p: any) => {
      txns.push({ type: "payment", date: p.paymentDate, amount: parseFloat(p.amountOriginal) || 0, quantity: 0, description: `دفعة${p.paymentMethod ? ` (${p.paymentMethod})` : ""}${p.reference ? ` — مرجع: ${p.reference}` : ""}`, direction: "in" });
    });
    return txns
      .filter(t => (!dateFrom || t.date >= dateFrom) && (!dateTo || t.date <= dateTo))
      .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
  }, [purchasesData, supplierPayments, selectedId, dateFrom, dateTo]);

  const totalPurchases = (purchasesData || []).reduce((s: number, p: any) => s + (p.priceIQD || 0), 0);
  const totalQuantity = (purchasesData || []).reduce((s: number, p: any) => s + (p.quantity || 1), 0);
  const totalPaid = supplierPayments.reduce((s: number, p: any) => s + (parseFloat(p.amountOriginal) || 0), 0);
  const balance = totalPurchases - totalPaid;

  const handleExportPDF = () => {
    if (!selected) return;
    generatePDF("كشف حساب", (selected as any).name,
      [{ label: "إجمالي المشتريات", value: `${totalPurchases.toLocaleString()} IQD` },
       { label: "الكمية", value: `${totalQuantity}` },
       { label: "إجمالي المدفوع", value: `${totalPaid.toLocaleString()} IQD`, color: "#16a34a" },
       { label: "الرصيد المتبقي", value: `${balance.toLocaleString()} IQD`, color: balance > 0 ? "#dc2626" : "#16a34a" }],
      ["#", "النوع", "الوصف", "الكمية", "التاريخ", "المبلغ (IQD)", "الرصيد (IQD)"],
      transactions.map((t, i) => {
        const bal = transactions.slice(0, i + 1).reduce((b, x) => x.type === "purchase" ? b + x.amount : b - x.amount, 0);
        return [
        `${i+1}`, t.type === "purchase" ? "مشتريات" : "دفعة",
        t.description, t.quantity > 0 ? `${t.quantity}` : "—", t.date,
        `<span class="${t.type === "payment" ? "credit" : "debit"}">${t.amount.toLocaleString()}</span>`,
        `${bal.toLocaleString()}`
        ];
      })
    );
  };

  const handleExportExcel = () => {
    if (!selected) return;
    generateExcel("كشف حساب", (selected as any).name,
      ["#", "النوع", "الوصف", "الكمية", "التاريخ", "المبلغ (IQD)", "الرصيد (IQD)"],
      transactions.map((t, i) => {
        const bal = transactions.slice(0, i + 1).reduce((b, x) => x.type === "purchase" ? b + x.amount : b - x.amount, 0);
        return [`${i+1}`, t.type === "purchase" ? "مشتريات" : "دفعة", t.description, t.quantity > 0 ? `${t.quantity}` : "—", t.date, `${t.amount}`, `${bal}`];
      })
    );
  };


  return (
    <div className="space-y-6">
      <div className="relative max-w-lg">
        <Search className="absolute right-4 top-1/2 -translate-y-1/2 w-5 h-5 text-muted-foreground" />
        <Input value={search} onChange={e => setSearch(e.target.value)} placeholder="بحث عن مورد..." className="pr-12 h-12 text-[15px] rounded-xl" id="supplier-search" name="supplier-search" />
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="space-y-3 max-h-[600px] overflow-y-auto pr-1">
          {filteredSuppliers.map((s: any) => (
            <div key={s.id} className={`cursor-pointer rounded-2xl border p-5 transition-all hover:shadow-md ${selectedId === s.id ? "ring-2 ring-primary bg-primary/5 border-primary/30" : "border-border bg-card hover:bg-muted/30"}`} onClick={() => setSelectedId(s.id)}>
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <div className="w-11 h-11 rounded-xl bg-emerald-50 flex items-center justify-center"><Building2 className="w-5 h-5 text-emerald-600" /></div>
                  <div>
                    <span className="font-semibold text-[15px] text-foreground">{s.name}</span>
                    {s.phone && <p className="text-sm text-muted-foreground mt-0.5">{s.phone}</p>}
                  </div>
                </div>
                <Badge variant={parseFloat(s.balance || 0) > 0 ? "destructive" : "outline"} className="text-[13px] px-3 py-1">
                  {parseFloat(s.balance || 0).toLocaleString()} IQD
                </Badge>
              </div>
            </div>
          ))}
          {filteredSuppliers.length === 0 && <p className="text-center text-muted-foreground py-12 text-[15px]">لا يوجد موردين</p>}
        </div>

        <div className="lg:col-span-2">
          {selected ? (
            <div className="bg-card border border-border rounded-2xl overflow-hidden">
              <div className="p-6 border-b border-border bg-muted/20">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-4">
                    <div className="w-14 h-14 rounded-2xl bg-emerald-100 flex items-center justify-center"><Building2 className="w-7 h-7 text-emerald-600" /></div>
                    <div><h3 className="text-xl font-bold text-foreground">كشف حساب</h3><p className="text-[15px] text-muted-foreground mt-1">{(selected as any).name}</p></div>
                  </div>
                  <Button variant="outline" onClick={handleExportPDF} className="h-11 px-5 text-[14px] rounded-xl gap-2"><Download className="w-4 h-4" />PDF</Button><Button variant="outline" onClick={handleExportExcel} className="h-11 px-5 text-[14px] rounded-xl gap-2"><Download className="w-4 h-4" />Excel</Button>
                </div>
              </div>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-4 p-6">
                <div className="bg-blue-50 rounded-2xl p-5 text-center"><p className="text-sm text-blue-600 font-medium mb-2">إجمالي المشتريات</p><p className="text-2xl font-bold text-blue-700">{totalPurchases.toLocaleString()}</p><p className="text-sm text-blue-500 mt-1">IQD</p></div>
                <div className="bg-violet-50 rounded-2xl p-5 text-center"><p className="text-sm text-violet-600 font-medium mb-2">الكمية</p><p className="text-2xl font-bold text-violet-700">{totalQuantity}</p><p className="text-sm text-violet-500 mt-1">عنصر</p></div>
                <div className="bg-green-50 rounded-2xl p-5 text-center"><p className="text-sm text-green-600 font-medium mb-2">إجمالي المدفوع</p><p className="text-2xl font-bold text-green-700">{totalPaid.toLocaleString()}</p><p className="text-sm text-green-500 mt-1">IQD</p></div>
                <div className={`${balance > 0 ? "bg-red-50" : "bg-green-50"} rounded-2xl p-5 text-center`}><p className={`text-sm ${balance > 0 ? "text-red-600" : "text-green-600"} font-medium mb-2`}>الرصيد المتبقي</p><p className={`text-2xl font-bold ${balance > 0 ? "text-red-700" : "text-green-700"}`}>{balance.toLocaleString()}</p><p className={`text-sm ${balance > 0 ? "text-red-500" : "text-green-500"} mt-1`}>IQD</p></div>
              </div>
              <div className="px-6"><DateRangeBar from={dateFrom} to={dateTo} onFromChange={setDateFrom} onToChange={setDateTo} onClear={() => { setDateFrom(""); setDateTo(""); }} /></div>
              <div className="px-6 pb-6 mt-4">
                <h4 className="text-[15px] font-semibold text-foreground mb-4">سجل الحركات ({transactions.length})</h4>
                <div className="border border-border rounded-xl overflow-hidden">
                  <table className="w-full">
                    <thead><tr className="bg-muted/50">
                      <th className="text-right px-5 py-3.5 text-[13px] font-semibold text-muted-foreground">#</th>
                      <th className="text-right px-5 py-3.5 text-[13px] font-semibold text-muted-foreground">النوع</th>
                      <th className="text-right px-5 py-3.5 text-[13px] font-semibold text-muted-foreground">الوصف</th>
                      <th className="text-right px-5 py-3.5 text-[13px] font-semibold text-muted-foreground">الكمية</th>
                      <th className="text-right px-5 py-3.5 text-[13px] font-semibold text-muted-foreground">التاريخ</th>
                      <th className="text-right px-5 py-3.5 text-[13px] font-semibold text-muted-foreground">المبلغ</th>
                      <th className="text-right px-5 py-3.5 text-[13px] font-semibold text-muted-foreground">الرصيد</th>
                    </tr></thead>
                    <tbody>
                      {transactions.map((txn, i) => {
                        const runningBalance = transactions.slice(0, i + 1).reduce((bal, t) => t.type === "purchase" ? bal + t.amount : bal - t.amount, 0);
                        return (
                        <tr key={i} className="border-t border-border/50 hover:bg-muted/30 transition-colors">
                          <td className="px-5 py-4 text-[14px] text-muted-foreground">{i + 1}</td>
                          <td className="px-5 py-4"><div className="flex items-center gap-2">{txn.type === "payment" ? <ArrowDownCircle className="w-5 h-5 text-green-500" /> : <ArrowUpCircle className="w-5 h-5 text-red-500" />}<span className="text-[14px] font-medium">{txn.type === "purchase" ? "مشتريات" : "دفعة"}</span></div></td>
                          <td className="px-5 py-4 text-[14px] text-foreground">{txn.description}</td>
                          <td className="px-5 py-4 text-[14px] font-medium">{txn.quantity > 0 ? txn.quantity : "—"}</td>
                          <td className="px-5 py-4 text-[14px] text-muted-foreground">{txn.date}</td>
                          <td className={`px-5 py-4 text-[15px] font-semibold ${txn.type === "payment" ? "text-green-600" : "text-red-600"}`}>{txn.amount.toLocaleString()} IQD</td>
                          <td className={`px-5 py-4 text-[15px] font-bold ${runningBalance >= 0 ? "text-red-600" : "text-green-600"}`}>{runningBalance.toLocaleString()} IQD</td>
                        </tr>
                        );
                      })}
                    </tbody>
                  </table>
                  {transactions.length === 0 && <p className="text-center text-muted-foreground py-8 text-[15px]">لا توجد حركات</p>}
                </div>
              </div>
            </div>
          ) : (
            <div className="border-2 border-dashed border-border rounded-2xl flex flex-col items-center justify-center py-24 text-muted-foreground"><Building2 className="w-12 h-12 mb-4 opacity-30" /><p className="text-[16px]">اختر مورداً لعرض كشف حسابه</p></div>
          )}
        </div>
      </div>
    </div>
  );
}

// ===== DELIVERY STATEMENT =====
function DeliveryStatement() {
  const { data: companies } = trpc.delivery.listCompanies.useQuery();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");

  const selected = selectedId ? (companies || []).find((c: any) => c.id === selectedId) : null;
  const { data: transactions } = trpc.delivery.listTransactions.useQuery({ companyId: selectedId! }, { enabled: !!selectedId });

  const filteredTxns = useMemo(() => {
    return (transactions || []).filter((t: any) => {
      const d = new Date(t.createdAt).toISOString().split("T")[0];
      return (!dateFrom || d >= dateFrom) && (!dateTo || d <= dateTo);
    });
  }, [transactions, dateFrom, dateTo]);

  const totalSettled = filteredTxns.filter((t: any) => t.transactionType === "settlement").reduce((s: number, t: any) => s + (t.amountDinar || 0), 0);

  const handleExportPDF = () => {
    if (!selected) return;
    generatePDF("كشف حساب", selected.name,
      [{ label: "إجمالي التوصيلات", value: `${selected.totalDeliveries || 0}` },
       { label: "الرصيد المعلّق", value: `${(selected.pendingBalanceDinar || 0).toLocaleString()} IQD`, color: "#ea580c" },
       { label: "إجمالي المسوّى", value: `${totalSettled.toLocaleString()} IQD`, color: "#16a34a" }],
      ["#", "النوع", "التاريخ", "المبلغ (IQD)"],
      filteredTxns.map((t: any, i: number) => [
        `${i+1}`, t.transactionType === "settlement" ? "تسوية" : "توصيل",
        new Date(t.createdAt).toLocaleDateString("en-GB"),
        `<span class="${t.transactionType === "settlement" ? "credit" : "debit"}">${t.amountDinar?.toLocaleString() || 0}</span>`
      ])
    );
  };

  const handleExportExcel = () => {
    if (!selected) return;
    generateExcel("كشف حساب", selected.name,
      ["#", "النوع", "التاريخ", "المبلغ (IQD)"],
      filteredTxns.map((t: any, i: number) => [`${i+1}`, t.transactionType === "settlement" ? "تسوية" : "توصيل", new Date(t.createdAt).toLocaleDateString("en-GB"), `${t.amountDinar || 0}`])
    );
  };


  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
      <div className="space-y-3 max-h-[600px] overflow-y-auto pr-1">
        {(companies || []).map((c: any) => (
          <div key={c.id} className={`cursor-pointer rounded-2xl border p-5 transition-all hover:shadow-md ${selectedId === c.id ? "ring-2 ring-primary bg-primary/5 border-primary/30" : "border-border bg-card hover:bg-muted/30"}`} onClick={() => setSelectedId(c.id)}>
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="w-11 h-11 rounded-xl bg-orange-50 flex items-center justify-center"><Truck className="w-5 h-5 text-orange-600" /></div>
                <span className="font-semibold text-[15px] text-foreground">{c.name}</span>
              </div>
              <Badge variant={c.pendingBalanceDinar > 0 ? "destructive" : "outline"} className="text-[13px] px-3 py-1">{c.pendingBalanceDinar?.toLocaleString() || 0} IQD</Badge>
            </div>
          </div>
        ))}
        {(!companies || companies.length === 0) && <p className="text-center text-muted-foreground py-12 text-[15px]">لا توجد شركات توصيل</p>}
      </div>
      <div className="lg:col-span-2">
        {selected ? (
          <div className="bg-card border border-border rounded-2xl overflow-hidden">
            <div className="p-6 border-b border-border bg-muted/20">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-4">
                  <div className="w-14 h-14 rounded-2xl bg-orange-100 flex items-center justify-center"><Truck className="w-7 h-7 text-orange-600" /></div>
                  <div><h3 className="text-xl font-bold text-foreground">كشف حساب</h3><p className="text-[15px] text-muted-foreground mt-1">{selected.name}</p></div>
                </div>
                <Button variant="outline" onClick={handleExportPDF} className="h-11 px-5 text-[14px] rounded-xl gap-2"><Download className="w-4 h-4" />PDF</Button><Button variant="outline" onClick={handleExportExcel} className="h-11 px-5 text-[14px] rounded-xl gap-2"><Download className="w-4 h-4" />Excel</Button>
              </div>
            </div>
            <div className="grid grid-cols-3 gap-4 p-6">
              <div className="bg-muted/50 rounded-2xl p-5 text-center"><p className="text-sm text-muted-foreground font-medium mb-2">التوصيلات</p><p className="text-2xl font-bold">{selected.totalDeliveries || 0}</p></div>
              <div className="bg-orange-50 rounded-2xl p-5 text-center"><p className="text-sm text-orange-600 font-medium mb-2">المعلّق</p><p className="text-2xl font-bold text-orange-700">{(selected.pendingBalanceDinar || 0).toLocaleString()} IQD</p></div>
              <div className="bg-green-50 rounded-2xl p-5 text-center"><p className="text-sm text-green-600 font-medium mb-2">المسوّى</p><p className="text-2xl font-bold text-green-700">{totalSettled.toLocaleString()} IQD</p></div>
            </div>
            <div className="px-6"><DateRangeBar from={dateFrom} to={dateTo} onFromChange={setDateFrom} onToChange={setDateTo} onClear={() => { setDateFrom(""); setDateTo(""); }} /></div>
            <div className="px-6 pb-6 mt-4">
              <h4 className="text-[15px] font-semibold text-foreground mb-4">سجل الحركات ({filteredTxns.length})</h4>
              <div className="border border-border rounded-xl overflow-hidden">
                <table className="w-full"><thead><tr className="bg-muted/50">
                  <th className="text-right px-5 py-3.5 text-[13px] font-semibold text-muted-foreground">#</th>
                  <th className="text-right px-5 py-3.5 text-[13px] font-semibold text-muted-foreground">النوع</th>
                  <th className="text-right px-5 py-3.5 text-[13px] font-semibold text-muted-foreground">التاريخ</th>
                  <th className="text-right px-5 py-3.5 text-[13px] font-semibold text-muted-foreground">المبلغ</th>
                </tr></thead><tbody>
                  {filteredTxns.map((txn: any, i: number) => (
                    <tr key={txn.id} className="border-t border-border/50 hover:bg-muted/30 transition-colors">
                      <td className="px-5 py-4 text-[14px] text-muted-foreground">{i + 1}</td>
                      <td className="px-5 py-4"><div className="flex items-center gap-2">{txn.transactionType === "settlement" ? <ArrowDownCircle className="w-5 h-5 text-green-500" /> : <ArrowUpCircle className="w-5 h-5 text-orange-500" />}<span className="text-[14px] font-medium">{txn.transactionType === "settlement" ? "تسوية" : "توصيل"}</span></div></td>
                      <td className="px-5 py-4 text-[14px] text-muted-foreground">{new Date(txn.createdAt).toLocaleDateString("en-GB")}</td>
                      <td className={`px-5 py-4 text-[15px] font-semibold ${txn.transactionType === "settlement" ? "text-green-600" : "text-orange-600"}`}>{txn.amountDinar?.toLocaleString() || 0} IQD</td>
                    </tr>
                  ))}
                </tbody></table>
                {filteredTxns.length === 0 && <p className="text-center text-muted-foreground py-8 text-[15px]">لا توجد حركات</p>}
              </div>
            </div>
          </div>
        ) : (
          <div className="border-2 border-dashed border-border rounded-2xl flex flex-col items-center justify-center py-24 text-muted-foreground"><Truck className="w-12 h-12 mb-4 opacity-30" /><p className="text-[16px]">اختر شركة توصيل لعرض كشف حسابها</p></div>
        )}
      </div>
    </div>
  );
}

// ===== EMPLOYEE STATEMENT =====
function EmployeeStatement() {
  const { data: employees } = trpc.hr.employees.list.useQuery();
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const selected = selectedId ? (employees || []).find((e: any) => e.id === selectedId) : null;
  const now = new Date();
  const { data: payroll } = trpc.hr.payroll.list.useQuery({ month: now.getMonth() + 1, year: now.getFullYear(), status: "all" }, { enabled: !!selectedId });
  const { data: advances } = trpc.hr.advances.list.useQuery({ status: "all" } as any, { enabled: !!selectedId });
  const { data: rewards } = trpc.hr.rewardsPenalties.list.useQuery(undefined as any, { enabled: !!selectedId });

  const empPayroll = (payroll || []).filter((p: any) => p.employeeId === selectedId);
  const empAdvances = (advances || []).filter((a: any) => a.employeeId === selectedId);
  const empRewards = (rewards || []).filter((r: any) => r.employeeId === selectedId);
  const totalSalaries = empPayroll.reduce((s: number, p: any) => s + (p.netSalary || 0), 0);
  const totalAdvances = empAdvances.reduce((s: number, a: any) => s + (parseFloat(a.amount) || 0), 0);
  const totalRewards = empRewards.filter((r: any) => r.type === "reward").reduce((s: number, r: any) => s + (r.amount || 0), 0);
  const totalPenalties = empRewards.filter((r: any) => r.type === "penalty").reduce((s: number, r: any) => s + (r.amount || 0), 0);

  const handleExportPDF = () => {
    if (!selected) return;
    generatePDF("كشف حساب", selected.name,
      [{ label: "الراتب الأساسي", value: `${(selected.baseSalary || 0).toLocaleString()} IQD` },
       { label: "إجمالي الرواتب", value: `${totalSalaries.toLocaleString()} IQD` },
       { label: "السلف", value: `${totalAdvances.toLocaleString()} IQD`, color: "#ea580c" },
       { label: "مكافآت / خصومات", value: `${totalRewards.toLocaleString()} / ${totalPenalties.toLocaleString()}` }],
      ["الفترة", "الحالة", "المبلغ (IQD)"],
      empPayroll.map((p: any) => [`راتب ${p.month}/${p.year}`, p.status === "paid" ? "مدفوع" : "معلّق", `${(p.netSalary || 0).toLocaleString()}`])
    );
  };

  const handleExportExcel = () => {
    if (!selected) return;
    generateExcel("كشف حساب", selected.name,
      ["الفترة", "الحالة", "المبلغ (IQD)"],
      empPayroll.map((p: any) => [`راتب ${p.month}/${p.year}`, p.status === "paid" ? "مدفوع" : "معلّق", `${(p.netSalary || 0)}`])
    );
  };


  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
      <div className="space-y-3 max-h-[600px] overflow-y-auto pr-1">
        {(employees || []).map((e: any) => (
          <div key={e.id} className={`cursor-pointer rounded-2xl border p-5 transition-all hover:shadow-md ${selectedId === e.id ? "ring-2 ring-primary bg-primary/5 border-primary/30" : "border-border bg-card hover:bg-muted/30"}`} onClick={() => setSelectedId(e.id)}>
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="w-11 h-11 rounded-xl bg-violet-50 flex items-center justify-center"><Users className="w-5 h-5 text-violet-600" /></div>
                <div><span className="font-semibold text-[15px] text-foreground">{e.name}</span><p className="text-sm text-muted-foreground mt-0.5">{e.employmentType === "full_time" ? "دوام كامل" : "دوام جزئي"}</p></div>
              </div>
              <Badge variant="outline" className="text-[13px] px-3 py-1">{(e.baseSalary || 0).toLocaleString()} IQD</Badge>
            </div>
          </div>
        ))}
        {(!employees || employees.length === 0) && <p className="text-center text-muted-foreground py-12 text-[15px]">لا يوجد موظفين</p>}
      </div>
      <div className="lg:col-span-2">
        {selected ? (
          <div className="bg-card border border-border rounded-2xl overflow-hidden">
            <div className="p-6 border-b border-border bg-muted/20">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-4">
                  <div className="w-14 h-14 rounded-2xl bg-violet-100 flex items-center justify-center"><Users className="w-7 h-7 text-violet-600" /></div>
                  <div><h3 className="text-xl font-bold text-foreground">كشف حساب</h3><p className="text-[15px] text-muted-foreground mt-1">{selected.name}</p></div>
                </div>
                <Button variant="outline" onClick={handleExportPDF} className="h-11 px-5 text-[14px] rounded-xl gap-2"><Download className="w-4 h-4" />PDF</Button><Button variant="outline" onClick={handleExportExcel} className="h-11 px-5 text-[14px] rounded-xl gap-2"><Download className="w-4 h-4" />Excel</Button>
              </div>
            </div>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4 p-6">
              <div className="bg-muted/50 rounded-2xl p-5 text-center"><p className="text-sm text-muted-foreground font-medium mb-2">الراتب الأساسي</p><p className="text-xl font-bold">{(selected.baseSalary || 0).toLocaleString()}</p></div>
              <div className="bg-blue-50 rounded-2xl p-5 text-center"><p className="text-sm text-blue-600 font-medium mb-2">إجمالي الرواتب</p><p className="text-xl font-bold text-blue-700">{totalSalaries.toLocaleString()}</p></div>
              <div className="bg-orange-50 rounded-2xl p-5 text-center"><p className="text-sm text-orange-600 font-medium mb-2">السلف</p><p className="text-xl font-bold text-orange-700">{totalAdvances.toLocaleString()}</p></div>
              <div className="bg-violet-50 rounded-2xl p-5 text-center"><p className="text-sm text-violet-600 font-medium mb-2">مكافآت / خصومات</p><p className="text-xl font-bold">{totalRewards.toLocaleString()} / {totalPenalties.toLocaleString()}</p></div>
            </div>
            <div className="px-6 pb-6 space-y-6">
              <div>
                <h4 className="text-[15px] font-semibold mb-4">سجل الرواتب</h4>
                <div className="border border-border rounded-xl overflow-hidden">
                  <table className="w-full"><thead><tr className="bg-muted/50">
                    <th className="text-right px-5 py-3.5 text-[13px] font-semibold text-muted-foreground">الفترة</th>
                    <th className="text-right px-5 py-3.5 text-[13px] font-semibold text-muted-foreground">الحالة</th>
                    <th className="text-right px-5 py-3.5 text-[13px] font-semibold text-muted-foreground">المبلغ</th>
                  </tr></thead><tbody>
                    {empPayroll.map((p: any) => (
                      <tr key={p.id} className="border-t border-border/50 hover:bg-muted/30 transition-colors">
                        <td className="px-5 py-4 text-[14px]">راتب {p.month}/{p.year}</td>
                        <td className="px-5 py-4"><Badge variant={p.status === "paid" ? "default" : "outline"} className="text-[12px]">{p.status === "paid" ? "مدفوع" : "معلّق"}</Badge></td>
                        <td className="px-5 py-4 text-[15px] font-semibold">{(p.netSalary || 0).toLocaleString()} IQD</td>
                      </tr>
                    ))}
                  </tbody></table>
                  {empPayroll.length === 0 && <p className="text-center text-muted-foreground py-6 text-[14px]">لا توجد رواتب مسجلة</p>}
                </div>
              </div>
              {empAdvances.length > 0 && (
                <div>
                  <h4 className="text-[15px] font-semibold mb-4">السلف</h4>
                  <div className="border border-border rounded-xl overflow-hidden">
                    <table className="w-full"><thead><tr className="bg-muted/50">
                      <th className="text-right px-5 py-3.5 text-[13px] font-semibold text-muted-foreground">السبب</th>
                      <th className="text-right px-5 py-3.5 text-[13px] font-semibold text-muted-foreground">التاريخ</th>
                      <th className="text-right px-5 py-3.5 text-[13px] font-semibold text-muted-foreground">المبلغ</th>
                    </tr></thead><tbody>
                      {empAdvances.map((a: any) => (
                        <tr key={a.id} className="border-t border-border/50 hover:bg-muted/30 transition-colors">
                          <td className="px-5 py-4 text-[14px]">{a.reason || "بدون سبب"}</td>
                          <td className="px-5 py-4 text-[14px] text-muted-foreground">{a.advanceDate}</td>
                          <td className="px-5 py-4 text-[15px] font-semibold text-orange-600">{parseFloat(a.amount)?.toLocaleString()} IQD</td>
                        </tr>
                      ))}
                    </tbody></table>
                  </div>
                </div>
              )}
            </div>
          </div>
        ) : (
          <div className="border-2 border-dashed border-border rounded-2xl flex flex-col items-center justify-center py-24 text-muted-foreground"><Users className="w-12 h-12 mb-4 opacity-30" /><p className="text-[16px]">اختر موظفاً لعرض كشف حسابه</p></div>
        )}
      </div>
    </div>
  );
}

// ===== MAIN PAGE =====
export default function AccountStatements() {
  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-3xl font-bold text-foreground tracking-tight">كشوفات الحساب</h1>
        <p className="text-base text-muted-foreground mt-2">عرض كشف حساب تفصيلي لكل عميل أو مورد أو شركة توصيل أو موظف</p>
      </div>

      <Tabs defaultValue="customers" dir="rtl">
        <TabsList className="w-full sm:w-auto h-14 p-1.5 bg-muted/50 rounded-2xl">
          <TabsTrigger value="customers" className="flex-1 sm:flex-none gap-2.5 h-11 px-6 text-[15px] font-semibold rounded-xl"><User className="w-5 h-5" />العملاء</TabsTrigger>
          <TabsTrigger value="suppliers" className="flex-1 sm:flex-none gap-2.5 h-11 px-6 text-[15px] font-semibold rounded-xl"><Building2 className="w-5 h-5" />الموردين</TabsTrigger>
          <TabsTrigger value="delivery" className="flex-1 sm:flex-none gap-2.5 h-11 px-6 text-[15px] font-semibold rounded-xl"><Truck className="w-5 h-5" />التوصيل</TabsTrigger>
          <TabsTrigger value="employees" className="flex-1 sm:flex-none gap-2.5 h-11 px-6 text-[15px] font-semibold rounded-xl"><Users className="w-5 h-5" />الموظفين</TabsTrigger>
        </TabsList>
        <TabsContent value="customers" className="mt-6"><CustomerStatement /></TabsContent>
        <TabsContent value="suppliers" className="mt-6"><SupplierStatement /></TabsContent>
        <TabsContent value="delivery" className="mt-6"><DeliveryStatement /></TabsContent>
        <TabsContent value="employees" className="mt-6"><EmployeeStatement /></TabsContent>
      </Tabs>
    </div>
  );
}
