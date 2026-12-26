import { useV6GMaintenanceWorkflow } from "./v6GMaintenanceWorkflow";
import { V6GMaintenanceAdvanced } from "./v6GMaintenanceAdvanced";
import React, { lazy, Suspense } from "react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Boxes, Smartphone, Wrench } from "lucide-react";
import {
  CounterPage,
  CounterPageHeader,
  CounterToolbar,
} from "@/components/counter/CounterPage";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
import "@/styles/pearl-06-maintenance.css";
import ExternalMaintenanceTab from "./ExternalMaintenanceTab";
import { MaintenanceLocalLeaveProvider } from "@/components/maintenance/MaintenanceLocalLeaveGuard";

const InternalMaintenanceTab = lazy(() => import("./InternalMaintenanceTab"));
const workspaces = [
  {
    value: "external",
    label: "أجهزة الزبائن",
    english: "Customer devices",
    icon: Smartphone,
  },
  {
    value: "internal",
    label: "أجهزة مخزون المتجر",
    english: "Store stock devices",
    icon: Boxes,
  },
] as const;

export default function Maintenance() {
  return <MaintenanceLocalLeaveProvider><MaintenanceWorkspace /></MaintenanceLocalLeaveProvider>;
}

function MaintenanceWorkspace() {
  const { text } = useWorkspaceLanguage();
  const { repairId, fromClaim, claimId, workspace, advanced, setAdvanced, toggleAdvanced, selectWorkspace } = useV6GMaintenanceWorkflow();
  const loading = (
    <p className="pearl-maintenance-loading milon-v8-state" role="status">
      {text("جاري تحميل القسم…", "Loading workspace…")}
    </p>
  );
  return (
    <div data-milon-page="Maintenance" className="milon-v8-page min-w-0">
      <CounterPage page="maintenance" className="pearl-maintenance pb-8">
        <CounterPageHeader
          icon={Wrench}
          eyebrow={text("تشغيل وخدمة الزبائن", "Operations & customer service")}
          title={text("الصيانة", "Maintenance")}
          subtitle={
            workspace === "internal"
              ? text(
                  "تابع إصلاح أجهزة مخزون المتجر، ثم أعدها إلى المخزون وفق إجراءات الصيانة الحالية.",
                  "Follow repairs for store stock devices, then return them to inventory through the existing maintenance workflow."
                )
              : text(
                  "استلم الجهاز، حدّد العطل والمبلغ، وتابع تسليمه من نفس المكان.",
                  "Receive a device, record the issue and charge, and follow its delivery here."
                )
          }
          actions={
            <ol
              aria-label={text(
                "دليل خطوات الصيانة، وليس حالة طلب",
                "Maintenance workflow guide, not a repair status"
              )}
              className="pearl-maintenance-stages"
            >
              {(workspace === "internal"
                ? [
                    ["استقبال", "Received"],
                    ["إصلاح", "Repair"],
                    ["إرجاع للمخزون", "Return to stock"],
                  ]
                : [
                    ["استلام", "Received"],
                    ["قيد العمل", "In progress"],
                    ["جاهز", "Ready"],
                    ["تسليم", "Delivered"],
                  ]
              ).map(([arabic, english], index) => (
                <li key={english}>
                  <span className="counter-num" aria-hidden="true">
                    0{index + 1}
                  </span>
                  {text(arabic, english)}
                </li>
              ))}
            </ol>
          }
        />
        <Tabs
          activationMode="manual"
          value={repairId !== null ? "external" : workspace}
          onValueChange={selectWorkspace}
        >
          <CounterToolbar
            label={text(
              "أقسام الصيانة اليومية",
              "Daily maintenance workspaces"
            )}
            className="pearl-maintenance-tabs milon-v8-toolbar"
          >
            <TabsList
              aria-label={text(
                "أقسام الصيانة اليومية",
                "Daily maintenance workspaces"
              )}
              className="h-auto w-full flex-wrap justify-start gap-1 bg-transparent p-0"
            >
              {workspaces.map(item => (
                <TabsTrigger
                  key={item.value}
                  value={item.value}
                  disabled={(repairId !== null) && item.value === "internal"}
                  className="min-h-12 px-3 py-2 sm:px-5"
                >
                  <item.icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                  {text(item.label, item.english)}
                </TabsTrigger>
              ))}
            </TabsList>
          </CounterToolbar>
          <TabsContent value="external" className="mt-6">
            <ExternalMaintenanceTab repairId={repairId} fromClaim={fromClaim} claimId={claimId} />
          </TabsContent>
          <TabsContent value="internal" className="mt-6">
            <Suspense fallback={loading}>
              <InternalMaintenanceTab />
            </Suspense>
          </TabsContent>
        </Tabs>
        <V6GMaintenanceAdvanced {...{ text, loading, advanced, toggleAdvanced }} closeAdvanced={() => setAdvanced(null)} />
      </CounterPage>
    </div>
  );
}
