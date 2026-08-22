import { formatDate } from "@/lib/formatDate";
/**
 * Supplier Account Statement - كشف حساب مفصل لكل مورد
 * Shows complete timeline of purchases and payments with running balance
 */

import { useState, useMemo } from "react";
import { motion } from "framer-motion";
import { TableSkeleton } from "@/components/TableSkeleton";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { trpc } from "@/lib/trpc";
import {
  ArrowLeft,
  FileText,
  DollarSign,
  Banknote,
  TrendingDown,
  TrendingUp,
  CreditCard,
  Package,
  Calendar,
  Filter,
  Download,
} from "lucide-react";
import { Link } from "wouter";
import { toast } from "sonner";
import { SupplierCombobox } from "@/components/SupplierCombobox";

export default function SupplierAccountStatement() {
  const [selectedSupplierId, setSelectedSupplierId] = useState<string>("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");

  const { data: suppliers = [] } = trpc.suppliers.list.useQuery();

  const { data: statementData, isLoading } = trpc.supplierPayments.accountStatement.useQuery(
    { supplierId: selectedSupplierId, dateFrom: dateFrom || undefined, dateTo: dateTo || undefined },
    { enabled: !!selectedSupplierId }
  );

  const selectedSupplier = suppliers.find((s: any) => s.id === selectedSupplierId);

  const exportToCSV = () => {
    if (!statementData?.timeline) return;
    const headers = ["التاريخ", "النوع", "الوصف", "المبلغ (USD)", "المبلغ (IQD)", "الرصيد (USD)", "الرصيد (IQD)"];
    const rows = statementData.timeline.map((entry: any) => [
      entry.date,
      entry.type === "purchase" ? "شراء" : "دفعة",
      entry.description,
      entry.amountUSD || 0,
      entry.amountIQD || 0,
      entry.runningBalanceUSD || 0,
      entry.runningBalanceIQD || 0,
    ]);
    const csvContent = "\uFEFF" + [headers, ...rows].map(row => row.join(",")).join("\n");
    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `كشف-حساب-${selectedSupplier?.name || "مورد"}-${new Date().toISOString().split("T")[0]}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    toast.success("تم تصدير كشف الحساب بنجاح");
  };

  return (
    <>
      <div>
        {/* Header */}
        <div className="page-header flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div className="flex items-center gap-3">
            <Link href="/purchases">
              <Button variant="ghost" size="icon" className="rounded-xl">
                <ArrowLeft className="w-5 h-5" />
              </Button>
            </Link>
            <div>
              <h1 className="page-title">كشف حساب المورد</h1>
              <p className="page-subtitle">عرض مفصل لجميع المعاملات والمدفوعات</p>
            </div>
          </div>
          {statementData && (
            <Button onClick={exportToCSV} variant="outline" className="flex-shrink-0">
              <Download className="w-4 h-4 ml-1.5" />
              تصدير CSV
            </Button>
          )}
        </div>

        {/* Filters */}
        <Card className="mb-6">
          <CardContent className="p-4">
            <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
              <div>
                <Label className="text-xs text-muted-foreground mb-1 block">اختر المورد *</Label>
                <SupplierCombobox
                  suppliers={suppliers || []}
                  value={selectedSupplierId}
                  onValueChange={setSelectedSupplierId}
                  placeholder="اختر مورد..."
                />
              </div>
              <div>
                <Label className="text-xs text-muted-foreground mb-1 block">من تاريخ</Label>
                <Input
                  type="date"
                  value={dateFrom}
                  onChange={(e) => setDateFrom(e.target.value)}
                  className="h-10"
                />
              </div>
              <div>
                <Label className="text-xs text-muted-foreground mb-1 block">إلى تاريخ</Label>
                <Input
                  type="date"
                  value={dateTo}
                  onChange={(e) => setDateTo(e.target.value)}
                  className="h-10"
                />
              </div>
              <div className="flex items-end">
                <Button
                  variant="outline"
                  onClick={() => { setDateFrom(""); setDateTo(""); }}
                  className="h-10 w-full"
                >
                  <Filter className="w-4 h-4 ml-1.5" />
                  مسح الفلتر
                </Button>
              </div>
            </div>
          </CardContent>
        </Card>

        {/* No supplier selected */}
        {!selectedSupplierId && (
          <div className="text-center py-16 text-muted-foreground">
            <FileText className="w-16 h-16 mx-auto mb-4 opacity-30" />
            <p className="text-lg font-medium">اختر مورد لعرض كشف الحساب</p>
            <p className="text-sm mt-1">سيتم عرض جميع المعاملات والمدفوعات</p>
          </div>
        )}

        {/* Loading */}
        {selectedSupplierId && isLoading && (
          <TableSkeleton rows={5} columns={4} showStats={3} />
        )}

        {/* Statement Data */}
        {statementData && !isLoading && (
          <div className="space-y-6">
            {/* Summary Cards */}
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
              <Card>
                <CardContent className="p-4">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-xl bg-blue-100 flex items-center justify-center">
                      <Package className="w-5 h-5 text-blue-600" />
                    </div>
                    <div>
                      <p className="text-xs text-muted-foreground">عدد المشتريات</p>
                      <p className="text-xl font-bold">{statementData.summary.purchaseCount}</p>
                    </div>
                  </div>
                </CardContent>
              </Card>
              <Card>
                <CardContent className="p-4">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-xl bg-red-100 flex items-center justify-center">
                      <TrendingDown className="w-5 h-5 text-red-600" />
                    </div>
                    <div>
                      <p className="text-xs text-muted-foreground">إجمالي المشتريات</p>
                      {statementData.summary.totalPurchasesUSD > 0 && (
                        <p className="text-sm font-bold text-red-600">${statementData.summary.totalPurchasesUSD.toLocaleString()}</p>
                      )}
                      {statementData.summary.totalPurchasesIQD > 0 && (
                        <p className="text-sm font-bold text-red-600">{statementData.summary.totalPurchasesIQD.toLocaleString()} IQD</p>
                      )}
                    </div>
                  </div>
                </CardContent>
              </Card>
              <Card>
                <CardContent className="p-4">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-xl bg-green-100 flex items-center justify-center">
                      <TrendingUp className="w-5 h-5 text-green-600" />
                    </div>
                    <div>
                      <p className="text-xs text-muted-foreground">إجمالي المدفوع</p>
                      {statementData.summary.totalPaidUSD > 0 && (
                        <p className="text-sm font-bold text-green-600">${statementData.summary.totalPaidUSD.toLocaleString()}</p>
                      )}
                      {statementData.summary.totalPaidIQD > 0 && (
                        <p className="text-sm font-bold text-green-600">{statementData.summary.totalPaidIQD.toLocaleString()} IQD</p>
                      )}
                      {statementData.summary.totalPaidUSD === 0 && statementData.summary.totalPaidIQD === 0 && (
                        <p className="text-sm font-bold text-green-600">0</p>
                      )}
                    </div>
                  </div>
                </CardContent>
              </Card>
              <Card className="border-amber-200 bg-amber-50/50">
                <CardContent className="p-4">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-xl bg-amber-100 flex items-center justify-center">
                      <CreditCard className="w-5 h-5 text-amber-600" />
                    </div>
                    <div>
                      <p className="text-xs text-muted-foreground">الرصيد المتبقي (الدين)</p>
                      {statementData.summary.remainingBalanceUSD > 0 && (
                        <p className="text-sm font-bold text-amber-700">${statementData.summary.remainingBalanceUSD.toLocaleString()}</p>
                      )}
                      {statementData.summary.remainingBalanceIQD > 0 && (
                        <p className="text-sm font-bold text-amber-700">{statementData.summary.remainingBalanceIQD.toLocaleString()} IQD</p>
                      )}
                      {statementData.summary.remainingBalanceUSD <= 0 && statementData.summary.remainingBalanceIQD <= 0 && (
                        <p className="text-sm font-bold text-green-600">لا يوجد دين</p>
                      )}
                    </div>
                  </div>
                </CardContent>
              </Card>
            </div>

            {/* Timeline Table */}
            <Card>
              <CardHeader>
                <CardTitle className="text-lg flex items-center gap-2">
                  <Calendar className="w-5 h-5 text-primary" />
                  سجل المعاملات
                  <span className="text-sm font-normal text-muted-foreground">
                    ({statementData.timeline.length} معاملة)
                  </span>
                </CardTitle>
              </CardHeader>
              <CardContent className="p-0">
                {statementData.timeline.length === 0 ? (
                  <div className="text-center py-12 text-muted-foreground">
                    <FileText className="w-12 h-12 mx-auto mb-3 opacity-30" />
                    <p>لا توجد معاملات في الفترة المحددة</p>
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead className="w-[100px]">التاريخ</TableHead>
                          <TableHead className="w-[80px]">النوع</TableHead>
                          <TableHead>الوصف</TableHead>
                          <TableHead className="text-right">المبلغ</TableHead>
                          <TableHead className="text-right">الرصيد الجاري (USD)</TableHead>
                          <TableHead className="text-right">الرصيد الجاري (IQD)</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {statementData.timeline.map((entry: any, index: number) => (
                          <TableRow key={entry.id + "-" + index} className={entry.type === "payment" ? "bg-green-50/50" : ""}>
                            <TableCell className="text-sm font-mono">{formatDate(entry.date)}</TableCell>
                            <TableCell>
                              {entry.type === "purchase" ? (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs bg-red-100 text-red-700">
                                  <Package className="w-3 h-3" />
                                  شراء
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs bg-green-100 text-green-700">
                                  <CreditCard className="w-3 h-3" />
                                  دفعة
                                </span>
                              )}
                            </TableCell>
                            <TableCell className="text-sm max-w-[250px] truncate">{entry.description}</TableCell>
                            <TableCell className={`text-right font-medium ${entry.type === "purchase" ? "text-red-600" : "text-green-600"}`}>
                              {entry.type === "purchase" ? "+" : "-"}
                              {entry.currency === "USD" ? "$" : ""}
                              {(entry.amountUSD || entry.amountIQD || 0).toLocaleString()}
                              {entry.currency === "IQD" ? " IQD" : ""}
                            </TableCell>
                            <TableCell className="text-right font-mono text-sm">
                              {entry.runningBalanceUSD > 0 ? (
                                <span className="text-red-600">${entry.runningBalanceUSD.toLocaleString()}</span>
                              ) : entry.runningBalanceUSD < 0 ? (
                                <span className="text-green-600">-${Math.abs(entry.runningBalanceUSD).toLocaleString()}</span>
                              ) : (
                                <span className="text-muted-foreground">$0</span>
                              )}
                            </TableCell>
                            <TableCell className="text-right font-mono text-sm">
                              {entry.runningBalanceIQD > 0 ? (
                                <span className="text-red-600">{entry.runningBalanceIQD.toLocaleString()} IQD</span>
                              ) : entry.runningBalanceIQD < 0 ? (
                                <span className="text-green-600">-{Math.abs(entry.runningBalanceIQD).toLocaleString()} IQD</span>
                              ) : (
                                <span className="text-muted-foreground">0 IQD</span>
                              )}
                            </TableCell>
                          </TableRow>
                        ))}
                        {/* Final Balance Row */}
                        <TableRow className="bg-muted/50 font-bold border-t-2">
                          <TableCell colSpan={3} className="text-right">الرصيد النهائي:</TableCell>
                          <TableCell></TableCell>
                          <TableCell className="text-right">
                            <span className={statementData.summary.remainingBalanceUSD > 0 ? "text-red-600" : "text-green-600"}>
                              ${statementData.summary.remainingBalanceUSD.toLocaleString()}
                            </span>
                          </TableCell>
                          <TableCell className="text-right">
                            <span className={statementData.summary.remainingBalanceIQD > 0 ? "text-red-600" : "text-green-600"}>
                              {statementData.summary.remainingBalanceIQD.toLocaleString()} IQD
                            </span>
                          </TableCell>
                        </TableRow>
                      </TableBody>
                    </Table>
                  </div>
                )}
              </CardContent>
            </Card>
          </div>
        )}
      </div>
    </>
  );
}
