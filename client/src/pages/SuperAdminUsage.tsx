/**
 * Super Admin - Usage Statistics
 * Per-store usage metrics and comparison
 */
import { trpc } from "@/lib/trpc";
import { BarChart3, Store, Users, ShoppingBag, Package } from "lucide-react";

export default function SuperAdminUsage() {
  const { data, isLoading } = trpc.superAdmin.getUsageStats.useQuery({});

  if (isLoading) {
    return (
      <>
        <div className="animate-pulse space-y-6">
          <div className="h-8 bg-muted rounded-lg w-48" />
          <div className="space-y-3">
            {Array.from({ length: 5 }).map((_, i) => (
              <div key={i} className="h-20 bg-muted rounded-2xl" />
            ))}
          </div>
        </div>
      </>
    );
  }

  const storeUsage = (data as any)?.stores || [];

  // Sort by total usage (sales + inventory + users)
  const sortedStores = [...storeUsage].sort(
    (a: any, b: any) => (b.sales + b.inventory + b.users) - (a.sales + a.inventory + a.users)
  );

  // Calculate max for progress bars
  const maxSales = Math.max(...sortedStores.map((s: any) => s.sales), 1);
  const maxInventory = Math.max(...sortedStores.map((s: any) => s.inventory), 1);

  return (
    <>
      {/* Header */}
      <div className="mb-8">
        <h1 className="text-foreground text-2xl font-bold">إحصائيات الاستخدام</h1>
        <p className="text-muted-foreground text-sm mt-1">
          مقارنة استخدام المتاجر للنظام
        </p>
      </div>

      {/* Summary Cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-8">
        <div className="bg-card/80 border border-border/50 rounded-2xl p-5 card-interactive">
          <div className="flex items-center gap-3 mb-3">
            <Store className="w-5 h-5 text-primary" />
            <span className="text-muted-foreground text-[12px]">إجمالي المتاجر</span>
          </div>
          <p className="text-foreground text-3xl font-bold">{sortedStores.length}</p>
        </div>
        <div className="bg-card/80 border border-border/50 rounded-2xl p-5 card-interactive">
          <div className="flex items-center gap-3 mb-3">
            <ShoppingBag className="w-5 h-5 text-green-400" />
            <span className="text-muted-foreground text-[12px]">إجمالي المبيعات</span>
          </div>
          <p className="text-foreground text-3xl font-bold">
            {sortedStores.reduce((sum: number, s: any) => sum + s.sales, 0)}
          </p>
        </div>
        <div className="bg-card/80 border border-border/50 rounded-2xl p-5 card-interactive">
          <div className="flex items-center gap-3 mb-3">
            <Package className="w-5 h-5 text-teal-400" />
            <span className="text-muted-foreground text-[12px]">إجمالي المخزون</span>
          </div>
          <p className="text-foreground text-3xl font-bold">
            {sortedStores.reduce((sum: number, s: any) => sum + s.inventory, 0)}
          </p>
        </div>
      </div>

      {/* Store Usage Table */}
      <div className="bg-card/80 backdrop-blur-sm border border-border/50 rounded-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-border/50">
          <h2 className="text-foreground font-semibold text-[14px]">استخدام المتاجر</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead>
              <tr className="border-b border-border/50">
                <th className="text-right text-muted-foreground text-[12px] font-medium px-5 py-3">#</th>
                <th className="text-right text-muted-foreground text-[12px] font-medium px-5 py-3">المتجر</th>
                <th className="text-right text-muted-foreground text-[12px] font-medium px-5 py-3">المبيعات</th>
                <th className="text-right text-muted-foreground text-[12px] font-medium px-5 py-3">المخزون</th>
                <th className="text-center text-muted-foreground text-[12px] font-medium px-5 py-3">المستخدمون</th>
              </tr>
            </thead>
            <tbody>
              {sortedStores.length === 0 ? (
                <tr>
                  <td colSpan={5} className="text-center text-muted-foreground py-12">
                    <BarChart3 className="w-8 h-8 mx-auto mb-2 text-foreground/20" />
                    <p>لا توجد بيانات</p>
                  </td>
                </tr>
              ) : (
                sortedStores.map((store: any, index: number) => (
                  <tr key={store.storeId} className="border-b border-border/50 hover:bg-primary/[0.04] transition-colors">
                    <td className="px-5 py-3">
                      <span className="text-muted-foreground text-[12px]">{index + 1}</span>
                    </td>
                    <td className="px-5 py-3">
                      <div className="flex items-center gap-2">
                        <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-[#00bfff]/20 to-[#0080ff]/20 flex items-center justify-center">
                          <Store className="w-4 h-4 text-primary" />
                        </div>
                        <span className="text-foreground text-[13px] font-medium">{store.storeName}</span>
                      </div>
                    </td>
                    <td className="px-5 py-3">
                      <div className="flex items-center gap-3">
                        <div className="flex-1 max-w-[120px]">
                          <div className="h-2 bg-muted rounded-full overflow-hidden">
                            <div
                              className="h-full bg-gradient-to-l from-green-400 to-green-500 rounded-full transition-all"
                              style={{ width: `${(store.sales / maxSales) * 100}%` }}
                            />
                          </div>
                        </div>
                        <span className="text-foreground/70 text-[12px] font-medium min-w-[40px]">
                          {store.sales}
                        </span>
                      </div>
                    </td>
                    <td className="px-5 py-3">
                      <div className="flex items-center gap-3">
                        <div className="flex-1 max-w-[120px]">
                          <div className="h-2 bg-muted rounded-full overflow-hidden">
                            <div
                              className="h-full bg-gradient-to-l from-emerald-400 to-emerald-500 rounded-full transition-all"
                              style={{ width: `${(store.inventory / maxInventory) * 100}%` }}
                            />
                          </div>
                        </div>
                        <span className="text-foreground/70 text-[12px] font-medium min-w-[40px]">
                          {store.inventory}
                        </span>
                      </div>
                    </td>
                    <td className="px-5 py-3 text-center">
                      <div className="flex items-center justify-center gap-1">
                        <Users className="w-3.5 h-3.5 text-muted-foreground" />
                        <span className="text-foreground/70 text-[12px]">{store.users}</span>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}
