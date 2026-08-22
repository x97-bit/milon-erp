/*
 * Data Migration Page
 * Transfers data from localStorage to database
 */

import { useState, useEffect } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { trpc } from "@/lib/trpc";
import { toast } from "sonner";
import { Database, Upload, CheckCircle, AlertCircle, Loader2 } from "lucide-react";
import { Link } from "wouter";
interface LocalStorageData {
  sales: any[];
  inventory: any[];
  suppliers: any[];
}

export default function MigrateData() {
  const [userId, setUserId] = useState<string | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [localData, setLocalData] = useState<LocalStorageData | null>(null);
  const [migrating, setMigrating] = useState(false);
  const [migrationStatus, setMigrationStatus] = useState<{
    sales: "pending" | "migrating" | "done" | "error";
    inventory: "pending" | "migrating" | "done" | "error";
    suppliers: "pending" | "migrating" | "done" | "error";
  }>({
    sales: "pending",
    inventory: "pending",
    suppliers: "pending",
  });

  // Check authentication on mount
  useEffect(() => {
    const isAuthenticated = sessionStorage.getItem("isAuthenticated") === "true";
    const openId = sessionStorage.getItem("authOpenId");
    if (isAuthenticated && openId) {
      setUserId(openId);
    }
    setAuthLoading(false);
  }, []);

  const utils = trpc.useUtils();
  
  const createSaleMutation = trpc.sales.create.useMutation();
  const createSupplierMutation = trpc.suppliers.create.useMutation();
  const createInventoryMutation = trpc.inventory.create.useMutation();

  // Load data from localStorage
  const loadLocalData = () => {
    try {
      const salesRaw = localStorage.getItem("milon-sales");
      const inventoryRaw = localStorage.getItem("milon-inventory");
      const suppliersRaw = localStorage.getItem("milon-suppliers");

      const sales = salesRaw ? JSON.parse(salesRaw) : [];
      const inventory = inventoryRaw ? JSON.parse(inventoryRaw) : [];
      const suppliers = suppliersRaw ? JSON.parse(suppliersRaw) : [];

      setLocalData({ sales, inventory, suppliers });
      toast.success(`تم العثور على ${sales.length} مبيعات، ${inventory.length} عناصر مخزون، ${suppliers.length} موردين`);
    } catch (error) {
      toast.error("فشل في قراءة البيانات من المتصفح");
      console.error(error);
    }
  };

  // Migrate all data
  const migrateData = async () => {
    if (!localData || !userId) {
      toast.error("يجب تسجيل الدخول أولاً");
      return;
    }
    
    setMigrating(true);

    // Migrate suppliers first
    if (localData.suppliers.length > 0) {
      setMigrationStatus(prev => ({ ...prev, suppliers: "migrating" }));
      try {
        for (const supplier of localData.suppliers) {
          await createSupplierMutation.mutateAsync({
            name: supplier.name,
            phone: supplier.phone,
            email: supplier.email,
            address: supplier.address,
            notes: supplier.notes,
          });
        }
        setMigrationStatus(prev => ({ ...prev, suppliers: "done" }));
      } catch (error) {
        console.error("Supplier migration error:", error);
        setMigrationStatus(prev => ({ ...prev, suppliers: "error" }));
      }
    } else {
      setMigrationStatus(prev => ({ ...prev, suppliers: "done" }));
    }

    // Migrate inventory
    if (localData.inventory.length > 0) {
      setMigrationStatus(prev => ({ ...prev, inventory: "migrating" }));
      try {
        for (const item of localData.inventory) {
          await createInventoryMutation.mutateAsync({
            name: item.model || "Phone",
            productType: "phone",
            model: item.model,
            color: item.color,
            imei: item.imei,
            storage: item.storage,
            purchasePriceDinar: item.purchasePriceDinar || 0,
            purchasePriceUSD: item.purchasePriceUSD || 0,
            notes: item.notes,
          });
        }
        setMigrationStatus(prev => ({ ...prev, inventory: "done" }));
      } catch (error) {
        console.error("Inventory migration error:", error);
        setMigrationStatus(prev => ({ ...prev, inventory: "error" }));
      }
    } else {
      setMigrationStatus(prev => ({ ...prev, inventory: "done" }));
    }

    // Migrate sales
    if (localData.sales.length > 0) {
      setMigrationStatus(prev => ({ ...prev, sales: "migrating" }));
      try {
        for (const sale of localData.sales) {
          // Handle both single-item and multi-item sales
          const items = sale.items && sale.items.length > 0 
            ? sale.items.map((item: any) => ({
                model: item.model,
                color: item.color,
                imei: item.imei,
                storage: item.storage,
                priceDinar: item.priceDinar || 0,
                priceUSD: item.priceUSD || 0,
              }))
            : [{
                model: sale.item || "",
                color: sale.color || "",
                imei: sale.imei || "",
                storage: "",
                priceDinar: sale.priceDinar || 0,
                priceUSD: sale.priceUSD || 0,
              }];

          await createSaleMutation.mutateAsync({
            sellerName: sale.sellerName,
            customerName: sale.customerName,
            customerPhone: sale.customerPhone,
            saleDate: sale.saleDate || new Date().toISOString().split("T")[0],
            warrantyPeriod: sale.warrantyPeriod || "20days",
            warrantyNotes: sale.warrantyNotes,
            items,
          });
        }
        setMigrationStatus(prev => ({ ...prev, sales: "done" }));
      } catch (error) {
        console.error("Sales migration error:", error);
        setMigrationStatus(prev => ({ ...prev, sales: "error" }));
      }
    } else {
      setMigrationStatus(prev => ({ ...prev, sales: "done" }));
    }

    setMigrating(false);
    utils.sales.list.invalidate();
    utils.inventory.list.invalidate();
    utils.suppliers.list.invalidate();
    toast.success("تم نقل البيانات بنجاح!");
  };

  const getStatusIcon = (status: string) => {
    switch (status) {
      case "done":
        return <CheckCircle className="w-5 h-5 text-green-500" />;
      case "migrating":
        return <Loader2 className="w-5 h-5 text-blue-500 animate-spin" />;
      case "error":
        return <AlertCircle className="w-5 h-5 text-red-500" />;
      default:
        return <div className="w-5 h-5 rounded-full border-2 border-gray-300" />;
    }
  };

  if (authLoading) {
    return (
      <div className="min-h-screen bg-gradient-to-b from-[#f5f5f7] to-white flex items-center justify-center">
        <Loader2 className="w-8 h-8 animate-spin text-blue-500" />
      </div>
    );
  }

  if (!userId) {
    return (
      <div className="min-h-screen bg-gradient-to-b from-[#f5f5f7] to-white p-8">
        <div className="max-w-2xl mx-auto text-center">
          <AlertCircle className="w-16 h-16 mx-auto text-red-500 mb-4" />
          <h1 className="text-2xl font-bold text-foreground mb-2">يجب تسجيل الدخول</h1>
          <p className="text-muted-foreground mb-4">يرجى تسجيل الدخول للوصول إلى هذه الصفحة</p>
          <Link href="/login">
            <Button>تسجيل الدخول</Button>
          </Link>
        </div>
      </div>
    );
  }

  return (
    <>
      <div className="max-w-2xl mx-auto">
        <div className="text-center mb-8">
          <Database className="w-16 h-16 mx-auto text-blue-500 mb-4" />
          <h1 className="text-3xl font-bold text-foreground mb-2">نقل البيانات</h1>
          <p className="text-muted-foreground">نقل البيانات من المتصفح إلى قاعدة البيانات</p>
        </div>

        <Card className="mb-6">
          <CardHeader>
            <CardTitle>الخطوة 1: فحص البيانات</CardTitle>
            <CardDescription>اضغط لفحص البيانات المخزنة في متصفحك</CardDescription>
          </CardHeader>
          <CardContent>
            <Button onClick={loadLocalData} className="w-full" variant="outline">
              <Upload className="w-4 h-4 mr-2" />
              فحص البيانات المحلية
            </Button>
            
            {localData && (
              <div className="mt-4 p-4 bg-secondary/50 rounded-lg">
                <div className="grid grid-cols-3 gap-4 text-center">
                  <div>
                    <div className="text-2xl font-bold text-blue-600">{localData.sales.length}</div>
                    <div className="text-sm text-muted-foreground">مبيعات</div>
                  </div>
                  <div>
                    <div className="text-2xl font-bold text-green-600">{localData.inventory.length}</div>
                    <div className="text-sm text-muted-foreground">مخزون</div>
                  </div>
                  <div>
                    <div className="text-2xl font-bold text-purple-600">{localData.suppliers.length}</div>
                    <div className="text-sm text-muted-foreground">موردين</div>
                  </div>
                </div>
              </div>
            )}
          </CardContent>
        </Card>

        {localData && (
          <Card className="mb-6">
            <CardHeader>
              <CardTitle>الخطوة 2: نقل البيانات</CardTitle>
              <CardDescription>سيتم نقل جميع البيانات إلى قاعدة البيانات</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="space-y-3 mb-4">
                <div className="flex items-center justify-between p-3 bg-secondary/50 rounded-lg">
                  <span>الموردين ({localData.suppliers.length})</span>
                  {getStatusIcon(migrationStatus.suppliers)}
                </div>
                <div className="flex items-center justify-between p-3 bg-secondary/50 rounded-lg">
                  <span>المخزون ({localData.inventory.length})</span>
                  {getStatusIcon(migrationStatus.inventory)}
                </div>
                <div className="flex items-center justify-between p-3 bg-secondary/50 rounded-lg">
                  <span>المبيعات ({localData.sales.length})</span>
                  {getStatusIcon(migrationStatus.sales)}
                </div>
              </div>
              
              <Button 
                onClick={migrateData} 
                className="w-full" 
                disabled={migrating || (migrationStatus.sales === "done" && migrationStatus.inventory === "done" && migrationStatus.suppliers === "done")}
              >
                {migrating ? (
                  <>
                    <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                    جاري النقل...
                  </>
                ) : migrationStatus.sales === "done" ? (
                  <>
                    <CheckCircle className="w-4 h-4 mr-2" />
                    تم النقل بنجاح
                  </>
                ) : (
                  <>
                    <Database className="w-4 h-4 mr-2" />
                    بدء النقل
                  </>
                )}
              </Button>
            </CardContent>
          </Card>
        )}

        {migrationStatus.sales === "done" && migrationStatus.inventory === "done" && migrationStatus.suppliers === "done" && (
          <Card className="border-green-200 bg-green-50">
            <CardContent className="pt-6">
              <div className="text-center">
                <CheckCircle className="w-12 h-12 mx-auto text-green-500 mb-4" />
                <h3 className="text-lg font-semibold text-green-800 mb-2">تم نقل البيانات بنجاح!</h3>
                <p className="text-green-600 mb-4">جميع بياناتك الآن محفوظة بشكل آمن في قاعدة البيانات</p>
                <Link href="/dashboard">
                  <Button>العودة للصفحة الرئيسية</Button>
                </Link>
              </div>
            </CardContent>
          </Card>
        )}
      </div>
    </>
  );
}
