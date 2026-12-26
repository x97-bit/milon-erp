import { Spinner } from "@/components/ui/spinner";
import { useDisplayCopy, useDisplayLocale } from "@/lib/displayCopy";
/*
 * Data Migration Page
 * Transfers data from localStorage to database
 */

import { useState, useEffect, useRef } from "react";
import { Button } from "@/components/ui/button";
import { trpc } from "@/lib/trpc";
import { toast } from "sonner";
import { Database, Upload, CheckCircle, AlertCircle } from "lucide-react";
import { Link } from "wouter";
import { businessDate } from "@shared/businessDate";
import { CounterPage, CounterPageHeader, CounterPanel, CounterToolbar } from "@/components/counter/CounterPage";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";

interface LocalStorageData {
  sales: any[];
  inventory: any[];
  suppliers: any[];
}

export default function MigrateData() {
  const uiCopy = useDisplayCopy();
  const displayLocale = useDisplayLocale();
  const { text, language, isRtl } = useWorkspaceLanguage();
  const [userId, setUserId] = useState<string | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [localData, setLocalData] = useState<LocalStorageData | null>(null);
  const [migrating, setMigrating] = useState(false);
  const [scanError, setScanError] = useState(false);
  const [scannedAt, setScannedAt] = useState<Date | null>(null);
  const [migrationResult, setMigrationResult] = useState<"success" | "partial" | null>(null);
  // A failed group may have saved earlier records. Do not offer a blind replay.
  const migrationStarted = useRef(false);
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
    if (migrationStarted.current) return;
    try {
      const salesRaw = localStorage.getItem("milon-sales");
      const inventoryRaw = localStorage.getItem("milon-inventory");
      const suppliersRaw = localStorage.getItem("milon-suppliers");

      const sales = salesRaw === null ? [] : JSON.parse(salesRaw);
      const inventory = inventoryRaw === null ? [] : JSON.parse(inventoryRaw);
      const suppliers = suppliersRaw === null ? [] : JSON.parse(suppliersRaw);

      // Validate the entire scan before committing anything used by render.
      if (![sales, inventory, suppliers].every(Array.isArray)) {
        throw new Error("Local migration groups must be arrays");
      }
      setLocalData({ sales, inventory, suppliers });
      setScanError(false);
      setScannedAt(new Date());
      toast.success(text(
        uiCopy`تم العثور على ${sales.length} مبيعات، ${inventory.length} عناصر مخزون، ${suppliers.length} موردين`,
        `Found ${sales.length} sales, ${inventory.length} inventory items and ${suppliers.length} suppliers`,
      ));
    } catch (error) {
      setScanError(true);
      toast.error(text("فشل في قراءة البيانات من المتصفح", "Could not read data from this browser"));
      console.error(error);
    }
  };

  // Migrate all data
  const migrateData = async () => {
    if (migrationStarted.current || scanError) return;
    if (!localData || !userId) {
      toast.error(text("يجب تسجيل الدخول أولاً", "Please sign in first"));
      return;
    }
    if (!localData.suppliers.length && !localData.inventory.length && !localData.sales.length) return;

    migrationStarted.current = true;
    setMigrating(true);
    let hadErrors = false;
    const migratedInventory = new Map<string, string>();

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
        hadErrors = true;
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
          const created = await createInventoryMutation.mutateAsync({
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
          if (created?.id && item.imei) migratedInventory.set(item.imei, created.id);
        }
        setMigrationStatus(prev => ({ ...prev, inventory: "done" }));
      } catch (error) {
        hadErrors = true;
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
        // Persist the operation identity BEFORE sending, not after a response.
        // Do not overwrite a source snapshot changed by another tab meanwhile.
        const current = JSON.parse(localStorage.getItem("milon-sales") || "[]");
        if (JSON.stringify(current) !== JSON.stringify(localData.sales)) throw new Error("Sales source changed; rescan before transferring");
        for (const sale of localData.sales) sale.requestId ||= crypto.randomUUID();
        localStorage.setItem("milon-sales", JSON.stringify(localData.sales));
        for (const sale of localData.sales) {
          const scope = `${sessionStorage.getItem("currentStoreId") || ""}:${userId}`;
          if (sale.xmMigration) {
            if (sale.xmMigration.scope !== scope) throw new Error("Saved sale belongs to another signed-in scope; manual review required");
            const receipt = await utils.client.sales.receiptStatus.query(sale.xmMigration.payload);
            if (receipt.state === "committed") continue;
            // A known saved payload keeps its exact identity, even if stock changed.
            await createSaleMutation.mutateAsync(sale.xmMigration.payload);
            continue;
          }
          // Handle both single-item and multi-item sales
          const sourceItems = sale.items && sale.items.length > 0 ? sale.items : [{ model: sale.item || "", color: sale.color || "", imei: sale.imei || "", storage: "", priceDinar: sale.priceDinar || 0, priceUSD: sale.priceUSD || 0 }];
          const items = await Promise.all(sourceItems.map(async (item: any) => {
            const inventoryId = item.inventoryId || migratedInventory.get(item.imei) || (item.imei ? (await utils.client.inventory.findAvailableExact.query({ code: item.imei }))?.id : undefined);
            if (!inventoryId) throw new Error("Sale item has no matching available inventory; manual review required");
            return {
                inventoryId,
                productType: item.productType || "phone",
                name: item.name || item.model || "Phone",
                quantity: item.quantity || 1,
                model: item.model,
                color: item.color,
                imei: item.imei,
                storage: item.storage,
                priceDinar: item.priceDinar || 0,
                priceUSD: item.priceUSD || 0,
              };
          }));

          const payload = {
            requestId: sale.requestId,
            ...(sale.customerProfileId ? { customerProfileId: sale.customerProfileId } : {}),
            ...(sale.guest !== undefined ? { guest: sale.guest } : {}),
            sellerName: sale.sellerName,
            customerName: sale.customerName,
            customerPhone: sale.customerPhone,
            saleDate: sale.saleDate || businessDate(),
            warrantyPeriod: sale.warrantyPeriod || "20days",
            warrantyNotes: sale.warrantyNotes,
            items,
          };
          sale.xmMigration = { scope, payload };
          localStorage.setItem("milon-sales", JSON.stringify(localData.sales));
          await createSaleMutation.mutateAsync(payload);
        }
        setMigrationStatus(prev => ({ ...prev, sales: "done" }));
      } catch (error) {
        hadErrors = true;
        console.error("Sales migration error:", error);
        setMigrationStatus(prev => ({ ...prev, sales: "error" }));
      }
    } else {
      setMigrationStatus(prev => ({ ...prev, sales: "done" }));
    }

    setMigrationResult(hadErrors ? "partial" : "success");
    setMigrating(false);
    utils.sales.list.invalidate();
    utils.inventory.list.invalidate();
    utils.suppliers.list.invalidate();
    if (hadErrors) {
      toast.error(text("انتهت محاولة النقل مع أخطاء. راجع حالة المجموعات.", "Transfer attempt ended with errors. Review the group statuses."));
    } else {
      toast.success(text("تم نقل البيانات بنجاح!", "Data transferred successfully!"));
    }
  };

  const getStatusIcon = (status: string) => {
    switch (status) {
      case "done":
        return <CheckCircle className="h-5 w-5 shrink-0 text-[var(--milon-success)]" aria-hidden="true" />;
      case "migrating":
        return <Spinner className="h-5 w-5 shrink-0" aria-hidden="true" />;
      case "error":
        return <AlertCircle className="h-5 w-5 shrink-0 text-[var(--milon-danger)]" aria-hidden="true" />;
      default:
        return <div className="h-4 w-4 shrink-0 rounded-full border-2 border-[var(--milon-line)]" aria-hidden="true" />;
    }
  };

  const getStatusLabel = (status: string, count: number) => {
    if (count === 0) return text("لا توجد سجلات", "No records");
    switch (status) {
      case "done":
        return text("مكتمل", "Completed");
      case "migrating":
        return text("قيد النقل", "Transferring");
      case "error":
        return text("تعذر إكمال المجموعة", "Group could not be completed");
      default:
        return text("بانتظار البدء", "Waiting to start");
    }
  };

  const groups = [
    { key: "suppliers", label: text("الموردون", "Suppliers"), count: localData?.suppliers.length ?? 0, status: migrationStatus.suppliers },
    { key: "inventory", label: text("المخزون", "Inventory"), count: localData?.inventory.length ?? 0, status: migrationStatus.inventory },
    { key: "sales", label: text("المبيعات", "Sales"), count: localData?.sales.length ?? 0, status: migrationStatus.sales },
  ];
  const hasLocalRecords = groups.some(group => group.count > 0);
  const currentGroup = groups.find(group => group.status === "migrating");
  const announcement = migrating
    ? currentGroup
      ? text(uiCopy`جارٍ نقل ${currentGroup.label}`, `Transferring ${currentGroup.label}`)
      : text("جارٍ بدء النقل", "Starting transfer")
    : migrationResult === "success"
      ? text("اكتمل نقل جميع المجموعات غير الفارغة", "All non-empty groups were transferred")
      : migrationResult === "partial"
        ? text("انتهت محاولة النقل مع أخطاء. قد تكون بعض السجلات قد حُفظت.", "Transfer attempt ended with errors. Some records may have been saved.")
        : localData && !hasLocalRecords
          ? text("لا توجد بيانات محلية قابلة للنقل", "No local data is available to transfer")
          : scannedAt
            ? text("اكتمل الفحص المحلي. لم يبدأ النقل بعد.", "Local scan completed. Transfer has not started.")
            : "";

  if (authLoading) {
    return (
      <div data-milon-page="MigrateData" lang={displayLocale ?? language} dir={isRtl ? "rtl" : "ltr"}>
        <CounterPage page="migrate-data" className="milon-v8-page py-1">
          <CounterPanel className="milon-v8-panel mx-auto max-w-2xl">
            <div role="status" aria-live="polite" className="milon-v8-state flex min-h-44 flex-col items-center justify-center gap-3 text-center">
              <Spinner className="h-8 w-8" aria-hidden="true" />
              <p className="text-base font-bold text-[var(--counter-text)]">{text("جارِ التحقق من صلاحية الوصول", "Checking access")}</p>
            </div>
          </CounterPanel>
        </CounterPage>
      </div>
    );
  }

  if (!userId) {
    return (
      <div data-milon-page="MigrateData" lang={displayLocale ?? language} dir={isRtl ? "rtl" : "ltr"}>
        <CounterPage page="migrate-data" className="milon-v8-page py-1">
          <CounterPanel className="milon-v8-panel mx-auto max-w-2xl border-[var(--counter-danger)]" title={text("الوصول إلى ترحيل البيانات", "Data migration access")}>
            <div className="milon-v8-state flex min-h-52 flex-col items-center justify-center gap-4 text-center">
              <AlertCircle className="h-11 w-11 text-[var(--milon-danger)]" aria-hidden="true" />
              <div className="space-y-1">
                <p className="text-lg font-extrabold text-[var(--counter-text)]">{text("يجب تسجيل الدخول", "Sign-in required")}</p>
                <p className="text-base leading-7 text-[var(--counter-muted)]">{text("يرجى تسجيل الدخول للوصول إلى صفحة ترحيل البيانات.", "Please sign in to access data migration.")}</p>
              </div>
              <Button asChild className="counter-action-primary min-h-12 px-6">
                <Link href="/login">{text("تسجيل الدخول", "Sign in")}</Link>
              </Button>
            </div>
          </CounterPanel>
        </CounterPage>
      </div>
    );
  }

  return (
    <div data-milon-page="MigrateData" lang={displayLocale ?? language} dir={isRtl ? "rtl" : "ltr"}>
    <CounterPage page="migrate-data" className="milon-v8-page mx-auto max-w-4xl py-1">
      <CounterPageHeader
        className="milon-v8-title"
        eyebrow={text("أدوات الإدارة", "Administration tools")}
        title={text("ترحيل البيانات", "Data migration")}
        subtitle={text("نقل البيانات المخزنة في المتصفح إلى قاعدة البيانات وفق تسلسل الموردين ثم المخزون ثم المبيعات.", "Transfer browser-stored data to the database: suppliers, then inventory, then sales.")}
        icon={Database}
      />

      <p className="sr-only" role="status" aria-live="polite" aria-atomic="true">{announcement}</p>

      <CounterPanel className="milon-v8-panel" title={text("الخطوة 1 — فحص البيانات المحلية", "Step 1 — Scan local data")}>
        <div className="space-y-4">
          <p className="text-base leading-7 text-[var(--counter-muted)]">{text("افحص البيانات المخزنة في هذا المتصفح قبل بدء الترحيل. لا يتم إرسال أي بيانات في هذه الخطوة.", "Scan data stored in this browser before transferring it. This step does not send any data.")}</p>
          <CounterToolbar label={text("إجراءات فحص البيانات المحلية", "Local scan actions")} className="milon-v8-toolbar justify-between gap-3">
            <span className="min-w-0 text-base font-bold text-[var(--counter-muted)]">{text("مصدر البيانات: التخزين المحلي للمتصفح", "Source: this browser's local storage")}</span>
            <Button onClick={loadLocalData} disabled={migrating || migrationResult !== null} className="counter-action-secondary min-h-12 w-full sm:w-auto">
              <Upload className="ms-2 h-4 w-4" aria-hidden="true" />
              {text("فحص البيانات المحلية", "Scan local data")}
            </Button>
          </CounterToolbar>

          {scanError && (
            <p role="alert" className="milon-v8-state milon-v8-status--danger text-base leading-7">
              {text("تعذر قراءة البيانات المحلية. يجب أن تكون المبيعات والمخزون والموردون مصفوفات JSON صالحة. أصلح البيانات المحلية ثم أعد الفحص؛ الأعداد السابقة إن ظهرت ليست فحصاً جديداً. لم تُرسل أو تُحذف أي بيانات أثناء الفحص.", "Could not read local data. Sales, inventory and suppliers must be valid JSON arrays. Correct the local data, then scan again; any previous counts are not a new scan. No data was sent or deleted during the scan.")}
            </p>
          )}
          {scannedAt && (
            <p className="text-base leading-7 text-[var(--counter-muted)]">
              {text("لقطة آخر فحص ناجح:", "Last successful scan:")} <bdi className="counter-num milon-v8-number">{scannedAt.toLocaleTimeString(displayLocale === "ckb" ? "ckb-IQ-u-ca-gregory-nu-latn" : language === "ar" ? "ar-IQ" : "en-US")}</bdi>
            </p>
          )}
          {localData && (
            <dl className="counter-summary grid grid-cols-1 gap-px p-0 sm:grid-cols-3" aria-label={text("ملخص البيانات المحلية", "Local data summary")}>
              {groups.map(group => (
                <div key={group.key} className="min-w-0 bg-[var(--counter-panel)] px-4 py-3 text-center">
                  <dt className="text-base font-bold text-[var(--counter-muted)]">{group.label}</dt>
                  <dd className="counter-num milon-v8-number mt-1 break-words text-2xl font-extrabold text-[var(--milon-ink)]"><bdi>{group.count}</bdi></dd>
                </div>
              ))}
            </dl>
          )}
          {localData && !hasLocalRecords && !scanError && (
            <p className="milon-v8-state milon-v8-status--neutral text-base leading-7">{text("لا توجد بيانات محلية قابلة للنقل في هذا المتصفح. يمكنك إعادة الفحص.", "No local data is available to transfer in this browser. You can scan again.")}</p>
          )}
        </div>
      </CounterPanel>

      {localData && (
        <CounterPanel className="milon-v8-panel" title={text("الخطوة 2 — نقل البيانات إلى قاعدة البيانات", "Step 2 — Transfer data to the database")}>
          <div className="space-y-4">
            <p className="text-base leading-7 text-[var(--counter-muted)]">{text("سيتم النقل بالتسلسل الظاهر أدناه. راقب حالة كل مجموعة قبل المتابعة إلى الصفحة الرئيسية.", "Transfer follows the order below. Review each group's status before returning to the home page.")}</p>
            <ol aria-busy={migrating} aria-label={text("حالات ترحيل البيانات", "Data transfer stages")} className="grid gap-px rounded-xl border border-[var(--counter-line)] bg-[var(--counter-grid)]">
              {groups.map(group => (
                <li key={group.key} className="flex min-w-0 flex-col items-start justify-between gap-3 bg-[var(--counter-panel)] px-4 py-3 first:rounded-t-xl last:rounded-b-xl sm:flex-row sm:items-center">
                  <span className="min-w-0 break-words text-base font-bold text-[var(--counter-text)]">{group.label} <bdi className="counter-num milon-v8-number text-[var(--counter-muted)]">({group.count})</bdi></span>
                  <span className={`counter-status max-w-full flex-wrap whitespace-normal border border-[var(--counter-line)] bg-[var(--counter-bar)] text-base ${group.count === 0 ? "milon-v8-status--neutral" : group.status === "error" ? "milon-v8-status--danger" : group.status === "done" ? "milon-v8-status--success" : "milon-v8-status--neutral"}`}>
                    {getStatusIcon(group.count === 0 ? "pending" : group.status)}
                    {getStatusLabel(group.status, group.count)}
                  </span>
                </li>
              ))}
            </ol>

            <Button
              onClick={migrateData}
              className="counter-action-primary min-h-12 w-full whitespace-normal"
              aria-describedby="migrate-attempt-guidance"
              disabled={migrating || migrationResult !== null || !hasLocalRecords || scanError}
            >
              {migrating ? (
                <>
                  <Spinner className="ms-2 h-4 w-4" aria-hidden="true" />
                  {text("جارٍ النقل…", "Transferring…")}
                </>
              ) : migrationResult === "success" ? (
                <>
                  <CheckCircle className="ms-2 h-4 w-4" aria-hidden="true" />
                  {text("تم النقل بنجاح", "Transfer completed")}
                </>
              ) : migrationResult === "partial" ? (
                <>
                  <AlertCircle className="ms-2 h-4 w-4" aria-hidden="true" />
                  {text("انتهت المحاولة مع أخطاء", "Attempt ended with errors")}
                </>
              ) : (
                <>
                  <Database className="ms-2 h-4 w-4" aria-hidden="true" />
                  {text("بدء النقل", "Start transfer")}
                </>
              )}
            </Button>
            <p id="migrate-attempt-guidance" className="text-base leading-7 text-[var(--counter-muted)]">
              {migrationResult !== null
                ? text("لقطة هذه المحاولة محفوظة للعرض. الفحص والنقل مقفلان لمنع إعادة إرسال سجلات قد حُفظت؛ راجع السجلات في وجهاتها قبل أي محاولة جديدة.", "This attempt's snapshot is retained. Scanning and transfer are locked to avoid resending records that may have been saved; review the destination records before any new attempt.")
                : migrating
                  ? text("الفحص مقفل أثناء النقل للحفاظ على لقطة هذه المحاولة.", "Scanning is locked while transferring to preserve this attempt's snapshot.")
                  : !hasLocalRecords
                    ? text("بدء النقل غير متاح لأن الفحص لم يجد سجلات.", "Transfer is unavailable because the scan found no records.")
                    : scanError
                      ? text("أعد الفحص بنجاح لتمكين النقل.", "Complete a successful scan to enable transfer.")
                      : text("لن يُعاد إرسال أي مجموعة تلقائياً عند حدوث خطأ.", "No group will be resent automatically after an error.")}
            </p>
          </div>
        </CounterPanel>
      )}

      {migrationResult === "partial" && (
        <CounterPanel className="milon-v8-panel border-[var(--milon-danger)]" title={text("نتيجة المحاولة — تحتاج مراجعة", "Attempt result — review required")}>
          <div className="milon-v8-state space-y-3">
            <p className="text-base font-bold leading-7 text-[var(--milon-danger)]">{text("تعذر إكمال مجموعة واحدة أو أكثر. قد تكون بعض سجلات المجموعة المتعثرة قد حُفظت قبل الخطأ.", "One or more groups could not be completed. Some records in an affected group may have been saved before the error.")}</p>
            <p className="text-base leading-7 text-[var(--counter-muted)]">{text("لم تُعَد أي مجموعة تلقائياً. راجع حالة كل مجموعة والسجلات المحفوظة قبل إعادة المحاولة؛ لا يؤكد هذا الملخص عدد العناصر المحفوظة في مجموعة متعثرة.", "No group was retried automatically. Review each group's status and saved records before retrying; this summary does not confirm how many records were saved in an affected group.")}</p>
            <Button asChild className="counter-action-secondary min-h-12 w-full sm:w-auto"><Link href="/dashboard">{text("العودة للصفحة الرئيسية", "Return to home")}</Link></Button>
          </div>
        </CounterPanel>
      )}

      {migrationResult === "success" && migrationStatus.sales === "done" && migrationStatus.inventory === "done" && migrationStatus.suppliers === "done" && (
        <CounterPanel className="milon-v8-panel border-[var(--counter-success)]" title={text("اكتمل الترحيل", "Transfer completed")}>
          <div className="flex flex-col items-center justify-center gap-3 py-2 text-center">
            <CheckCircle className="h-11 w-11 text-[var(--milon-success)]" aria-hidden="true" />
            <div className="space-y-1">
              <h3 className="text-lg font-extrabold text-[var(--milon-success)]">{text("تم نقل البيانات بنجاح!", "Data transferred successfully!")}</h3>
              {language === "en" && <p className="text-base leading-7 text-[var(--counter-muted)]">The following notice is available in Arabic.</p>}
              <p lang="ar" dir="rtl" className="text-base leading-7 text-[var(--counter-muted)]">{uiCopy("جميع بياناتك الآن محفوظة بشكل آمن في قاعدة البيانات.")}</p>
            </div>
            <Button asChild className="counter-action-primary min-h-12 px-6">
              <Link href="/dashboard">{text("العودة للصفحة الرئيسية", "Return to home")}</Link>
            </Button>
          </div>
        </CounterPanel>
      )}
    </CounterPage>
    </div>
  );
}
