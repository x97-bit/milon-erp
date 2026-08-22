import { formatDate } from "@/lib/formatDate";
import { useState, useMemo } from "react";
import { trpc } from "@/lib/trpc";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Search, BookOpen, ArrowDownCircle, ArrowUpCircle, Hash } from "lucide-react";

const TYPE_LABELS: Record<string, string> = {
  sale: "بيع",
  expense: "مصروف",
  supplier_payment: "دفعة مورد",
  debt_collection: "تحصيل دين",
  installment_collection: "تحصيل قسط",
  deposit: "إيداع",
  withdrawal: "سحب",
  cash_register_open: "فتح قاصة",
  cash_register_close: "إغلاق قاصة",
  purchase: "شراء",
  return: "مرتجع",
  exchange: "استبدال",
  maintenance: "صيانة",
  salary: "راتب",
};

export default function Journal() {
  const [search, setSearch] = useState("");
  const [typeFilter, setTypeFilter] = useState("all");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");

  const { data: entries, isLoading } = trpc.cashRegister.journal.useQuery({
    search: search || undefined,
    entryType: typeFilter !== "all" ? typeFilter : undefined,
    dateFrom: dateFrom || undefined,
    dateTo: dateTo || undefined,
    limit: 100,
  });

  const totals = useMemo(() => {
    if (!entries || !Array.isArray(entries)) return { debitIQD: 0, creditIQD: 0 };
    return {
      debitIQD: entries.reduce((s: number, e: any) => s + (e.debitAmountIQD || 0), 0),
      creditIQD: entries.reduce((s: number, e: any) => s + (e.creditAmountIQD || 0), 0),
    };
  }, [entries]);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold flex items-center gap-2"><BookOpen className="w-6 h-6" /> دفتر اليومية</h1>
        <p className="text-muted-foreground text-sm">سجل تلقائي لجميع العمليات المالية مع ترقيم تسلسلي</p>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap gap-3">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
          <Input value={search} onChange={e => setSearch(e.target.value)} placeholder="بحث في الوصف أو الطرف..." className="pr-10" id="journal-search" name="journal-search" />
        </div>
        <Select value={typeFilter} onValueChange={setTypeFilter}>
          <SelectTrigger className="w-[160px]"><SelectValue placeholder="نوع العملية" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">الكل</SelectItem>
            <SelectItem value="sale">بيع</SelectItem>
            <SelectItem value="expense">مصروف</SelectItem>
            <SelectItem value="supplier_payment">دفعة مورد</SelectItem>
            <SelectItem value="debt_collection">تحصيل دين</SelectItem>
            <SelectItem value="installment_collection">تحصيل قسط</SelectItem>
            <SelectItem value="deposit">إيداع</SelectItem>
            <SelectItem value="withdrawal">سحب</SelectItem>
          </SelectContent>
        </Select>
        <Input type="date" value={dateFrom} onChange={e => setDateFrom(e.target.value)} className="w-[150px]" id="journal-from" name="journal-from" />
        <Input type="date" value={dateTo} onChange={e => setDateTo(e.target.value)} className="w-[150px]" id="journal-to" name="journal-to" />
      </div>

      {/* Summary */}
      <div className="grid grid-cols-3 gap-4">
        <Card><CardContent className="pt-6 text-center"><p className="text-xs text-muted-foreground">إجمالي المدين</p><p className="text-lg font-bold text-primary">{totals.debitIQD.toLocaleString()} IQD</p></CardContent></Card>
        <Card><CardContent className="pt-6 text-center"><p className="text-xs text-muted-foreground">إجمالي الدائن</p><p className="text-lg font-bold text-red-600">{totals.creditIQD.toLocaleString()} IQD</p></CardContent></Card>
        <Card><CardContent className="pt-6 text-center"><p className="text-xs text-muted-foreground">عدد القيود</p><p className="text-lg font-bold">{entries?.length || 0}</p></CardContent></Card>
      </div>

      {/* Entries */}
      <Card>
        <CardHeader><CardTitle className="text-base">القيود</CardTitle></CardHeader>
        <CardContent>
          {isLoading ? (
            <div className="text-center py-8 text-muted-foreground">جاري التحميل...</div>
          ) : !entries || entries.length === 0 ? (
            <div className="text-center py-8 text-muted-foreground">لا توجد قيود مسجلة</div>
          ) : (
            <div className="space-y-2">
            {entries.map((entry: any) => (
                <div key={entry.id} className="flex items-center justify-between p-3 rounded-lg bg-muted/30 hover:bg-muted/50 transition-colors border-b last:border-0">
                  <div className="flex items-center gap-3">
                    <div className="w-8 h-8 rounded-full bg-muted flex items-center justify-center">
                      <Hash className="w-3.5 h-3.5 text-muted-foreground" />
                    </div>
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="text-xs text-muted-foreground font-mono">#{entry.sequenceNumber}</span>
                        <Badge variant="outline" className="text-xs">{TYPE_LABELS[entry.entryType] || entry.entryType}</Badge>
                      </div>
                      <p className="text-sm mt-0.5">{entry.description}</p>
                      <div className="flex items-center gap-2 mt-0.5">
                        <span className="text-xs text-muted-foreground">{formatDate(entry.entryDate)}</span>
                        {entry.relatedParty && <span className="text-xs text-muted-foreground">— {entry.relatedParty}</span>}
                      </div>
                    </div>
                  </div>
                  <div className="text-left space-y-0.5">
                    {(entry.debitAmountIQD || 0) > 0 && (
                      <div className="flex items-center gap-1 text-primary">
                        <ArrowDownCircle className="w-3 h-3" />
                        <span className="text-sm font-medium">{entry.debitAmountIQD?.toLocaleString()} IQD</span>
                      </div>
                    )}
                    {(entry.creditAmountIQD || 0) > 0 && (
                      <div className="flex items-center gap-1 text-red-600">
                        <ArrowUpCircle className="w-3 h-3" />
                        <span className="text-sm font-medium">{entry.creditAmountIQD?.toLocaleString()} IQD</span>
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
