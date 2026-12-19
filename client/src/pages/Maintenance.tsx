import React, { lazy, Suspense, useEffect, useState } from "react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Boxes, Smartphone, Wrench } from "lucide-react";
import {
  CounterPage,
  CounterPageHeader,
  CounterPanel,
  CounterToolbar,
} from "@/components/counter/CounterPage";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
import "@/styles/pearl-06-maintenance.css";
import { useSearch } from "wouter";
import ExternalMaintenanceTab from "./ExternalMaintenanceTab";
import { MaintenanceLocalLeaveProvider, useMaintenanceLocalLeave } from "@/components/maintenance/MaintenanceLocalLeaveGuard";

const InternalMaintenanceTab = lazy(() => import("./InternalMaintenanceTab"));
const MaintenanceAnalyticsPanel = lazy(() =>
  import("@/components/maintenance/MaintenanceAnalyticsPanel").then(module => ({
    default: module.MaintenanceAnalyticsPanel,
  }))
);
const MaintenanceEnterprisePanel = lazy(() =>
  import("@/components/maintenance/MaintenanceEnterprisePanel").then(
    module => ({ default: module.MaintenanceEnterprisePanel })
  )
);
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
type Workspace = (typeof workspaces)[number]["value"];

export default function Maintenance() {
  return <MaintenanceLocalLeaveProvider><MaintenanceWorkspace /></MaintenanceLocalLeaveProvider>;
}

function MaintenanceWorkspace() {
  const localLeave = useMaintenanceLocalLeave();
  const { text } = useWorkspaceLanguage();
  const query = useSearch();
  const repairParams = new URLSearchParams(query);
  const repairId = repairParams.get("id");
  const fromClaim = repairParams.get("from") === "warranty-claim";
  const claimId = repairParams.get("claim");
  const loading = (
    <p className="pearl-maintenance-loading milon-v8-state" role="status">
      {text("جاري تحميل القسم…", "Loading workspace…")}
    </p>
  );
  const [workspace, setWorkspace] = useState<Workspace>(() => {
    if (repairId !== null) return "external";
    if (typeof window === "undefined") return "external";
    return window.localStorage.getItem("milon-maintenance-workspace") ===
      "internal"
      ? "internal"
      : "external";
  });
  const [advanced, setAdvanced] = useState<"analytics" | "enterprise" | null>(
    null
  );
  useEffect(() => { if (repairId !== null) setWorkspace("external"); }, [repairId]);
  useEffect(() => {
    window.localStorage.setItem("milon-maintenance-workspace", workspace);
  }, [workspace]);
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
          onValueChange={value => {
            if (repairId === null && value !== workspace && localLeave?.confirm()) setWorkspace(value as Workspace);
          }}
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
        <CounterPanel
          title={text(
            "التقارير والخدمات المتقدمة",
            "Reports & advanced services"
          )}
          className="pearl-maintenance-advanced milon-v8-panel"
        >
          <details
            className="group"
            onToggle={event => {
              if (!event.currentTarget.open) setAdvanced(null);
            }}
          >
            <summary className="min-h-11 cursor-pointer py-2 font-semibold text-[var(--milon-ink)]">
              {text(
                "فتح أدوات التقارير والمؤسسات الاختيارية",
                "Open optional reporting & enterprise tools"
              )}
            </summary>
            <p className="mt-3 text-muted-foreground">
              {text(
                "تشمل هذه الأدوات التقارير والطابور الحالي والمواعيد والعقود؛ وهي اختيارية للاستلام والتسليم اليومي.",
                "These tools include reports, the current queue, appointments and contracts; they are optional for daily reception and delivery."
              )}
            </p>
            <div className="xm-torino-control-group mt-3 flex flex-wrap gap-2">
              {(
                [
                  ["analytics", "تقرير الصيانة", "Maintenance report"],
                  [
                    "enterprise",
                    "خدمة المؤسسات والعقود",
                    "Enterprise services & contracts",
                  ],
                ] as const
              ).map(([value, label, english]) => (
                <button
                  type="button"
                  key={value}
                  aria-pressed={advanced === value}
                  className={`min-h-11 px-4 font-semibold ${advanced === value ? "counter-action-primary" : "counter-action-secondary"}`}
                  onClick={() => setAdvanced(advanced === value ? null : value)}
                >
                  {text(label, english)}
                </button>
              ))}
            </div>
            <Suspense fallback={loading}>
              {advanced === "analytics" ? (
                <div className="mt-4">
                  <MaintenanceAnalyticsPanel />
                </div>
              ) : advanced === "enterprise" ? (
                <div className="mt-4">
                  <MaintenanceEnterprisePanel />
                </div>
              ) : null}
            </Suspense>
          </details>
        </CounterPanel>
      </CounterPage>
    </div>
  );
}
