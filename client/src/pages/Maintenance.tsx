/**
 * Maintenance - Unified page with two tabs:
 * 1. Internal Maintenance (الصيانة الداخلية) - Track items sent from inventory for maintenance
 * 2. Customer Device Reception (استلام أجهزة) - Repair services for external customers (Profit Center)
 */
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Wrench, Smartphone } from "lucide-react";
import InternalMaintenanceTab from "./InternalMaintenanceTab";
import ExternalMaintenanceTab from "./ExternalMaintenanceTab";

export default function Maintenance() {
  return (
    <>
      {/* Page Header */}
      <div className="page-header">
        <h1 className="page-title">الصيانة</h1>
        <p className="page-subtitle">إدارة الصيانة الداخلية واستلام أجهزة الزبائن</p>
      </div>
      <Tabs defaultValue="internal" className="w-full">
        <TabsList className="w-full max-w-md mb-6 bg-secondary/80 p-1 rounded-xl h-12">
          <TabsTrigger 
            value="internal" 
            className="flex-1 rounded-lg data-[state=active]:bg-card data-[state=active]:shadow-sm text-sm font-medium h-10"
          >
            <Wrench className="w-4 h-4 ml-2" />
            الصيانة الداخلية
          </TabsTrigger>
          <TabsTrigger 
            value="external" 
            className="flex-1 rounded-lg data-[state=active]:bg-card data-[state=active]:shadow-sm text-sm font-medium h-10"
          >
            <Smartphone className="w-4 h-4 ml-2" />
            استلام أجهزة الزبائن
          </TabsTrigger>
        </TabsList>
        <TabsContent value="internal">
          <InternalMaintenanceTab />
        </TabsContent>
        <TabsContent value="external">
          <ExternalMaintenanceTab />
        </TabsContent>
      </Tabs>
    </>
  );
}
