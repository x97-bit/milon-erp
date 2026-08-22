/**
 * Inventory Movements Log - Track all inventory in/out movements
 */

import { useState, useMemo } from "react";
import { motion } from "framer-motion";
import { PageSkeleton } from "@/components/TableSkeleton";
import { trpc } from "@/lib/trpc";
import {
  ArrowLeft,
  ArrowDownCircle,
  ArrowUpCircle,
  RefreshCw,
  Filter,
  Package,
  Calendar,
  Search,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Link } from "wouter";

// Movement type labels
const MOVEMENT_TYPE_LABELS: Record<string, { label: string; color: string; icon: any }> = {
  in: { label: "دخول", color: "text-green-600 bg-green-50 border-green-200", icon: ArrowDownCircle },
  out: { label: "خروج", color: "text-red-600 bg-red-50 border-red-200", icon: ArrowUpCircle },
  adjustment: { label: "تعديل", color: "text-blue-600 bg-blue-50 border-primary/20", icon: RefreshCw },
  maintenance_in: { label: "دخول صيانة", color: "text-amber-600 bg-amber-50 border-orange-200", icon: ArrowDownCircle },
  maintenance_out: { label: "خروج صيانة", color: "text-purple-600 bg-purple-50 border-purple-200", icon: ArrowUpCircle },
};

export default function InventoryMovements() {
  const [typeFilter, setTypeFilter] = useState<string>("all");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [searchQuery, setSearchQuery] = useState("");

  const { data: movements = [], isLoading } = trpc.inventoryMovements.list.useQuery(
    {
      limit: 100,
      movementType: typeFilter !== "all" ? typeFilter : undefined,
      dateFrom: dateFrom || undefined,
      dateTo: dateTo || undefined,
    },
    
  );

  const { data: stats } = trpc.inventoryMovements.stats.useQuery(undefined);

  // Filter by search
  const filteredMovements = useMemo(() => {
    if (!searchQuery) return movements;
    const q = searchQuery.toLowerCase();
    return movements.filter(
      (m: any) =>
        m.productName?.toLowerCase().includes(q) ||
        m.imei?.toLowerCase().includes(q) ||
        m.source?.toLowerCase().includes(q) ||
        m.destination?.toLowerCase().includes(q) ||
        m.performedBy?.toLowerCase().includes(q) ||
        m.notes?.toLowerCase().includes(q)
    );
  }, [movements, searchQuery]);

  if (isLoading) {
    return (
      <>
        <PageSkeleton stats={2} rows={10} columns={6} />
      </>
    );
  }

  return (
    <>
      {/* Page Header */}
      <div className="page-header flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div className="flex items-center gap-3">
          <Link href="/inventory">
            <Button variant="ghost" size="icon" className="rounded-xl">
              <ArrowLeft className="w-5 h-5" />
            </Button>
          </Link>
          <div>
            <h1 className="page-title">سجل حركات المخزون</h1>
            <p className="page-subtitle">تتبع جميع حركات الدخول والخروج</p>
          </div>
        </div>
      </div>

      {/* Stats Cards */}
      <div className="grid grid-cols-2 gap-4 mb-6">
        <div className="bg-primary text-white border-0 rounded-2xl p-4 hover:shadow-lg hover:scale-[1.02] transition-all">
          <div className="flex items-center gap-3 mb-3">
            <div className="w-10 h-10 rounded-xl bg-white/20 flex items-center justify-center">
              <ArrowDownCircle className="w-5 h-5" strokeWidth={1.75} />
            </div>
            <p className="text-sm opacity-90 font-medium">دخول (آخر 7 أيام)</p>
          </div>
          <div className="bg-white/10 rounded-lg p-2.5">
            <p className="text-2xl font-bold">{stats?.weeklyIn || 0}</p>
          </div>
        </div>
        <div className="bg-gradient-to-br from-amber-700 to-amber-900 text-white border-0 rounded-2xl p-4 hover:shadow-lg hover:scale-[1.02] transition-all">
          <div className="flex items-center gap-3 mb-3">
            <div className="w-10 h-10 rounded-xl bg-white/20 flex items-center justify-center">
              <ArrowUpCircle className="w-5 h-5" strokeWidth={1.75} />
            </div>
            <p className="text-sm opacity-90 font-medium">خروج (آخر 7 أيام)</p>
          </div>
          <div className="bg-white/10 rounded-lg p-2.5">
            <p className="text-2xl font-bold">{stats?.weeklyOut || 0}</p>
          </div>
        </div>
      </div>

      {/* Filters */}
      <div className="bg-white rounded-xl border border-gray-100 p-4 mb-4 shadow-sm">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex-1 min-w-[200px]">
            <div className="relative">
              <Search className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
              <Input
                type="text"
                placeholder="بحث بالمنتج، IMEI، الملاحظات..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="pr-10 h-10 rounded-lg"
              />
            </div>
          </div>
          <Select value={typeFilter} onValueChange={setTypeFilter}>
            <SelectTrigger className="w-[140px] h-10 rounded-lg">
              <SelectValue placeholder="نوع الحركة" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">الكل</SelectItem>
              <SelectItem value="in">دخول</SelectItem>
              <SelectItem value="out">خروج</SelectItem>
              <SelectItem value="adjustment">تعديل</SelectItem>
              <SelectItem value="maintenance_in">دخول صيانة</SelectItem>
              <SelectItem value="maintenance_out">خروج صيانة</SelectItem>
            </SelectContent>
          </Select>
          <div className="flex items-center gap-2">
            <Input
              type="date"
              value={dateFrom}
              onChange={(e) => setDateFrom(e.target.value)}
              className="h-10 w-[140px] rounded-lg text-sm"
              placeholder="من"
            />
            <span className="text-gray-400 text-sm">إلى</span>
            <Input
              type="date"
              value={dateTo}
              onChange={(e) => setDateTo(e.target.value)}
              className="h-10 w-[140px] rounded-lg text-sm"
              placeholder="إلى"
            />
          </div>
          {(typeFilter !== "all" || dateFrom || dateTo || searchQuery) && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setTypeFilter("all");
                setDateFrom("");
                setDateTo("");
                setSearchQuery("");
              }}
              className="text-gray-500 hover:text-gray-700"
            >
              مسح الفلاتر
            </Button>
          )}
        </div>
      </div>

      {/* Movements Table */}
      <div className="bg-white rounded-xl border border-gray-100 shadow-sm overflow-hidden">
        {filteredMovements.length === 0 ? (
          <div className="p-12 text-center">
            <Package className="w-12 h-12 text-gray-300 mx-auto mb-3" />
            <p className="text-gray-500 font-medium">لا توجد حركات مسجلة</p>
            <p className="text-gray-400 text-sm mt-1">ستظهر الحركات هنا عند إضافة أو بيع منتجات</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-gray-100 bg-gray-50/50">
                  <th className="text-right py-3 px-4 font-medium text-gray-600">التاريخ</th>
                  <th className="text-right py-3 px-4 font-medium text-gray-600">النوع</th>
                  <th className="text-right py-3 px-4 font-medium text-gray-600">المنتج</th>
                  <th className="text-center py-3 px-4 font-medium text-gray-600">الكمية</th>
                  <th className="text-right py-3 px-4 font-medium text-gray-600">المصدر</th>
                  <th className="text-right py-3 px-4 font-medium text-gray-600">الوجهة</th>
                  <th className="text-right py-3 px-4 font-medium text-gray-600">بواسطة</th>
                  <th className="text-right py-3 px-4 font-medium text-gray-600">ملاحظات</th>
                </tr>
              </thead>
              <tbody>
                {filteredMovements.map((movement: any) => {
                  const typeInfo = MOVEMENT_TYPE_LABELS[movement.movementType] || {
                    label: movement.movementType,
                    color: "text-gray-600 bg-gray-50 border-gray-200",
                    icon: Package,
                  };
                  const TypeIcon = typeInfo.icon;
                  return (
                    <tr
                      key={movement.id}
                      className="border-b border-gray-50 hover:bg-gray-50/50 transition-colors"
                    >
                      <td className="py-3 px-4 text-gray-600 whitespace-nowrap">
                        <div className="flex items-center gap-1.5">
                          <Calendar className="w-3.5 h-3.5 text-gray-400" />
                          {movement.movementDate}
                        </div>
                      </td>
                      <td className="py-3 px-4">
                        <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium border ${typeInfo.color}`}>
                          <TypeIcon className="w-3.5 h-3.5" />
                          {typeInfo.label}
                        </span>
                      </td>
                      <td className="py-3 px-4">
                        <div>
                          <span className="font-medium text-gray-900">{movement.productName}</span>
                          {movement.imei && (
                            <span className="block text-xs text-gray-400 mt-0.5">IMEI: {movement.imei}</span>
                          )}
                        </div>
                      </td>
                      <td className="text-center py-3 px-4">
                        <span className={`font-bold ${movement.quantity > 0 ? "text-green-600" : "text-red-600"}`}>
                          {movement.quantity > 0 ? `+${movement.quantity}` : movement.quantity}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-gray-600 text-xs">{movement.source || "-"}</td>
                      <td className="py-3 px-4 text-gray-600 text-xs">{movement.destination || "-"}</td>
                      <td className="py-3 px-4 text-gray-600 text-xs">{movement.performedBy || "-"}</td>
                      <td className="py-3 px-4 text-gray-500 text-xs max-w-[150px] truncate">{movement.notes || "-"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </>
  );
}
