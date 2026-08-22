/*
 * DESIGN: Xstate - Modern Elegant Theme
 * Trash/Recycle Bin Page - Matching other pages design
 */

import { useState } from "react";
import { motion } from "framer-motion";
import {
  Trash2,
  RotateCcw,
  AlertTriangle,
  Package,
  Wrench,
  ShoppingBag,
  Clock,
  Search,
  Filter,
  X,
  RefreshCw,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { toast } from "sonner";
import { TableSkeleton } from "@/components/TableSkeleton";
import { trpc } from "@/lib/trpc";

interface TrashItem {
  id: string;
  userId: string;
  storeId: string;
  itemType: string;
  originalId: string;
  itemData: any;
  relatedData: any;
  deletedAt: Date | string;
  deletedBy: string;
  expiresAt: Date | string;
}

export default function Trash() {
  const [searchQuery, setSearchQuery] = useState("");
  const [filterType, setFilterType] = useState<string>("all");
  const [isRestoring, setIsRestoring] = useState<string | null>(null);
  const [isDeleting, setIsDeleting] = useState<string | null>(null);

  const utils = trpc.useUtils();

  // Fetch trash items using tRPC
  const { data: trashItems = [], isLoading } = trpc.trash.list.useQuery(undefined, {
    retry: 1,
  });

  // Fetch stats
  const { data: stats = { total: 0, inventory: 0, purchases: 0, maintenance: 0 } } = trpc.trash.stats.useQuery(undefined, {
    retry: 1,
  });

  // Restore mutation
  const restoreMutation = trpc.trash.restore.useMutation({
    onSuccess: (data) => {
      if (data.success) {
        toast.success("تم استعادة العنصر بنجاح");
        utils.trash.list.invalidate();
        utils.trash.stats.invalidate();
      } else {
        toast.error(data.message || "فشل في استعادة العنصر");
      }
    },
    onError: () => {
      toast.error("حدث خطأ أثناء الاستعادة");
    },
    onSettled: () => {
      setIsRestoring(null);
    },
  });

  // Permanent delete mutation
  const permanentDeleteMutation = trpc.trash.permanentDelete.useMutation({
    onSuccess: (data) => {
      if (data.success) {
        toast.success("تم حذف العنصر نهائياً");
        utils.trash.list.invalidate();
        utils.trash.stats.invalidate();
      } else {
        toast.error("فشل في حذف العنصر");
      }
    },
    onError: () => {
      toast.error("حدث خطأ أثناء الحذف");
    },
    onSettled: () => {
      setIsDeleting(null);
    },
  });

  // Empty all mutation
  const emptyAllMutation = trpc.trash.emptyAll.useMutation({
    onSuccess: (data) => {
      if (data.success) {
        toast.success("تم إفراغ سلة المحذوفات");
        utils.trash.list.invalidate();
        utils.trash.stats.invalidate();
      } else {
        toast.error("فشل في إفراغ السلة");
      }
    },
    onError: () => {
      toast.error("حدث خطأ أثناء الإفراغ");
    },
  });

  // Handle restore
  const handleRestore = (trashId: string) => {
    setIsRestoring(trashId);
    restoreMutation.mutate({ trashId, userId: "" });
  };

  // Handle permanent delete
  const handlePermanentDelete = (trashId: string) => {
    setIsDeleting(trashId);
    permanentDeleteMutation.mutate(trashId);
  };

  // Handle empty all
  const handleEmptyAll = () => {
    emptyAllMutation.mutate(undefined as any);
  };

  // Filter items
  const filteredItems = (Array.isArray(trashItems) ? trashItems : []).filter((item: any) => {
    if (filterType !== "all" && item.itemType !== filterType) {
      return false;
    }

    if (searchQuery) {
      const searchLower = searchQuery.toLowerCase();
      const itemData = item.itemData;
      const searchableText = [
        itemData?.model,
        itemData?.color,
        itemData?.imei,
        itemData?.name,
        itemData?.description,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return searchableText.includes(searchLower);
    }

    return true;
  });

  // Get item type label and icon
  const getItemTypeInfo = (type: string) => {
    switch (type) {
      case "inventory":
        return { label: "مخزون", icon: Package, color: "bg-primary" };
      case "supplier_purchase":
        return { label: "مشتريات", icon: ShoppingBag, color: "bg-green-600" };
      case "maintenance":
        return { label: "صيانة", icon: Wrench, color: "bg-orange-600" };
      default:
        return { label: type, icon: Package, color: "bg-gray-600" };
    }
  };

  // Get item display name
  const getItemDisplayName = (item: any) => {
    const data = item.itemData;
    if (data?.model) {
      return `${data.model} - ${data.color || ""}`;
    }
    if (data?.name) {
      return data.name;
    }
    if (data?.description) {
      return data.description.substring(0, 50);
    }
    return item.originalId;
  };

  // Get item details
  const getItemDetails = (item: any) => {
    const data = item.itemData;
    const details: string[] = [];
    if (data?.imei) details.push(`IMEI: ${data.imei}`);
    if (data?.priceUSD) details.push(`$${data.priceUSD}`);
    if (data?.priceDinar) details.push(`${Number(data.priceDinar).toLocaleString()} IQD`);
    return details.join(" | ");
  };

  // Format date
  const formatDate = (dateString: string | Date) => {
    const date = new Date(dateString);
    return date.toLocaleDateString('ar-IQ', { 
      year: 'numeric', 
      month: '2-digit', 
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit'
    });
  };

  // Calculate days remaining
  const getDaysRemaining = (expiresAt: string | Date) => {
    const now = new Date();
    const expires = new Date(expiresAt);
    const diffTime = expires.getTime() - now.getTime();
    const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
    return diffDays > 0 ? `${diffDays} يوم` : "منتهي";
  };

  return (
    <>
      {/* Page Header */}
      <div className="page-header flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="page-title">سلة المحذوفات</h1>
          <p className="page-subtitle">استعادة العناصر المحذوفة خلال 30 يوم</p>
        </div>
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => { utils.trash.list.invalidate(); utils.trash.stats.invalidate(); }}
          >
            <RefreshCw className="w-4 h-4" />
          </Button>
          {filteredItems.length > 0 && (
            <AlertDialog>
              <AlertDialogTrigger asChild>
                <Button
                  variant="outline"
                  size="sm"
                  className="border-red-300 text-red-600 hover:bg-red-500/10"
                >
                  <Trash2 className="w-4 h-4 ml-2" />
                  إفراغ السلة
                </Button>
              </AlertDialogTrigger>
              <AlertDialogContent className="bg-card border-border" dir="rtl">
                <AlertDialogHeader>
                  <AlertDialogTitle className="text-foreground">تأكيد إفراغ السلة</AlertDialogTitle>
                  <AlertDialogDescription className="text-muted-foreground">
                    هل أنت متأكد من حذف جميع العناصر نهائياً؟ لا يمكن التراجع عن هذا الإجراء.
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter className="gap-2">
                  <AlertDialogCancel>إلغاء</AlertDialogCancel>
                  <AlertDialogAction onClick={handleEmptyAll} className="bg-red-600 hover:bg-red-700 text-white">
                    حذف الكل
                  </AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          )}
        </div>
      </div>

      {/* Stats Cards */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-6">
        <div className="stats-card">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-muted flex items-center justify-center flex-shrink-0">
              <Trash2 className="w-5 h-5 text-muted-foreground" />
            </div>
            <div className="min-w-0">
              <p className="text-xs text-muted-foreground font-medium">الإجمالي</p>
              <p className="text-xl font-bold text-foreground">{stats.total}</p>
            </div>
          </div>
        </div>

        <div className="stats-card">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-primary/10 flex items-center justify-center flex-shrink-0">
              <Package className="w-5 h-5 text-primary" />
            </div>
            <div className="min-w-0">
              <p className="text-xs text-muted-foreground font-medium">المخزون</p>
              <p className="text-xl font-bold text-foreground">{stats.inventory}</p>
            </div>
          </div>
        </div>

        <div className="stats-card">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-green-500/10 flex items-center justify-center flex-shrink-0">
              <ShoppingBag className="w-5 h-5 text-green-600" />
            </div>
            <div className="min-w-0">
              <p className="text-xs text-muted-foreground font-medium">المشتريات</p>
              <p className="text-xl font-bold text-foreground">{stats.purchases}</p>
            </div>
          </div>
        </div>

        <div className="stats-card">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-amber-500/10 flex items-center justify-center flex-shrink-0">
              <Wrench className="w-5 h-5 text-amber-600" />
            </div>
            <div className="min-w-0">
              <p className="text-xs text-muted-foreground font-medium">الصيانة</p>
              <p className="text-xl font-bold text-foreground">{stats.maintenance}</p>
            </div>
          </div>
        </div>
      </div>

      {/* Filters */}
      <div className="mb-6">
        <div className="flex flex-col md:flex-row gap-4">
          <div className="relative flex-1 max-w-md">
            <Search className="absolute right-4 top-1/2 -translate-y-1/2 w-5 h-5 text-muted-foreground" strokeWidth={1.75} />
            <Input
              placeholder="بحث في المحذوفات..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="h-11 pr-12 pl-4 bg-secondary border-border rounded-xl text-sm text-foreground placeholder:text-muted-foreground focus:border-primary focus:ring-blue-500/20 transition-all"
              dir="rtl"
            />
          </div>
          <Select value={filterType} onValueChange={setFilterType}>
            <SelectTrigger className="w-full md:w-48 h-11 bg-secondary border-border rounded-xl text-foreground">
              <Filter className="w-4 h-4 ml-2" />
              <SelectValue placeholder="نوع العنصر" />
            </SelectTrigger>
            <SelectContent className="bg-card border-border">
              <SelectItem value="all">الكل</SelectItem>
              <SelectItem value="inventory">المخزون</SelectItem>
              <SelectItem value="supplier_purchase">المشتريات</SelectItem>
              <SelectItem value="maintenance">الصيانة</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>

      {/* Trash Items Table */}
      <div className="modern-card overflow-hidden">
        <div className="p-5 border-b border-border">
          <h2 className="text-lg font-semibold text-foreground">العناصر المحذوفة</h2>
          <p className="text-sm text-muted-foreground mt-1">يتم حذف العناصر تلقائياً بعد 30 يوم من تاريخ الحذف</p>
        </div>

        {isLoading ? (
          <TableSkeleton rows={5} columns={5} />
        ) : filteredItems.length === 0 ? (
          <div className="text-center py-16">
            <div className="w-16 h-16 bg-muted rounded-2xl flex items-center justify-center mx-auto mb-4">
              <Trash2 className="w-8 h-8 text-muted-foreground" strokeWidth={1.5} />
            </div>
            <p className="text-lg font-medium text-foreground">سلة المحذوفات فارغة</p>
            <p className="text-sm text-muted-foreground mt-1">لا توجد عناصر محذوفة</p>
          </div>
        ) : (
          <div className="overflow-x-auto table-container">
            <Table className="modern-table">
              <TableHeader>
                <TableRow>
                  <TableHead className="text-right">النوع</TableHead>
                  <TableHead className="text-right">العنصر</TableHead>
                  <TableHead className="hidden md:table-cell text-right">التفاصيل</TableHead>
                  <TableHead className="hidden sm:table-cell text-right">تاريخ الحذف</TableHead>
                  <TableHead className="hidden sm:table-cell text-right">ينتهي خلال</TableHead>
                  <TableHead className="text-center">الإجراءات</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filteredItems.map((item: any) => {
                  const typeInfo = getItemTypeInfo(item.itemType);
                  const TypeIcon = typeInfo.icon;
                  
                  return (
                    <TableRow key={item.id}>
                      <TableCell>
                        <Badge variant="secondary" className={`${typeInfo.color} text-white`}>
                          <TypeIcon className="w-3 h-3 ml-1" />
                          {typeInfo.label}
                        </Badge>
                      </TableCell>
                      <TableCell className="font-medium text-foreground">
                        {getItemDisplayName(item)}
                      </TableCell>
                      <TableCell className="hidden md:table-cell text-muted-foreground text-sm">
                        {getItemDetails(item)}
                      </TableCell>
                      <TableCell className="hidden sm:table-cell text-muted-foreground text-sm">
                        {formatDate(item.deletedAt)}
                      </TableCell>
                      <TableCell className="hidden sm:table-cell">
                        <div className="flex items-center gap-1 text-amber-600 text-sm">
                          <Clock className="w-3 h-3" />
                          {getDaysRemaining(item.expiresAt)}
                        </div>
                      </TableCell>
                      <TableCell>
                        <div className="flex items-center justify-center gap-2">
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => handleRestore(item.id)}
                            disabled={isRestoring === item.id}
                            className="text-green-600 border-green-300 hover:bg-green-500/10"
                          >
                            {isRestoring === item.id ? (
                              <RefreshCw className="w-4 h-4 ml-1 animate-spin" />
                            ) : (
                              <RotateCcw className="w-4 h-4 ml-1" />
                            )}
                            استعادة
                          </Button>

                          <AlertDialog>
                            <AlertDialogTrigger asChild>
                              <Button
                                size="sm"
                                variant="outline"
                                disabled={isDeleting === item.id}
                                className="text-red-600 border-red-300 hover:bg-red-500/10"
                              >
                                <X className="w-4 h-4 ml-1" />
                                حذف نهائي
                              </Button>
                            </AlertDialogTrigger>
                            <AlertDialogContent className="bg-card border-border" dir="rtl">
                              <AlertDialogHeader>
                                <AlertDialogTitle className="flex items-center gap-2 text-foreground">
                                  <AlertTriangle className="w-5 h-5 text-red-500" />
                                  تأكيد الحذف النهائي
                                </AlertDialogTitle>
                                <AlertDialogDescription className="text-muted-foreground">
                                  هل أنت متأكد من حذف هذا العنصر نهائياً؟ لا يمكن التراجع عن هذا الإجراء.
                                </AlertDialogDescription>
                              </AlertDialogHeader>
                              <AlertDialogFooter className="gap-2">
                                <AlertDialogCancel>
                                  إلغاء
                                </AlertDialogCancel>
                                <AlertDialogAction
                                  onClick={() => handlePermanentDelete(item.id)}
                                  className="bg-red-600 hover:bg-red-700 text-white"
                                >
                                  حذف نهائي
                                </AlertDialogAction>
                              </AlertDialogFooter>
                            </AlertDialogContent>
                          </AlertDialog>
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        )}
      </div>
    </>
  );
}
