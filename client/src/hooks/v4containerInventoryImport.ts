import { useRef, useState } from "react";
import type * as React from "react";
import { useDisplayCopy } from "@/lib/displayCopy";
import { toast } from "sonner";
import type { Supplier } from "@/types/inventory";
import type { useInventoryStore } from "@/hooks/useInventoryStore";
import { addWorksheetFromRows, createExcelWorkbook, downloadExcelWorkbook, worksheetToObjectRows } from "@/utils/excelWorkbook";

type Input = { canManageInventory: boolean; suppliers: Supplier[]; addItems: ReturnType<typeof useInventoryStore>["addItems"] };
/** Parsing never writes inventory; confirmation submits one authoritative transactional batch. */
export function useV4containerInventoryImport({ canManageInventory, suppliers, addItems }: Input) {
  const uiCopy = useDisplayCopy();
  const [showImportModal, setShowImportModal] = useState(false);
  const [importData, setImportData] = useState<any[]>([]);
  const [importError, setImportError] = useState<string | null>(null);
  const [isImporting, setIsImporting] = useState(false);
  const inFlight = useRef(false);
  // Excel Import/Export Functions
  const handleExcelImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!canManageInventory) return;
    const file = e.target.files?.[0];
    if (!file) return;

    setImportError(null);
    setImportData([]);

    try {
      const workbook = await createExcelWorkbook();
      await workbook.xlsx.load(await file.arrayBuffer());
      const worksheet = workbook.worksheets[0];
      if (!worksheet) throw new Error("INVENTORY_IMPORT_SHEET_MISSING");
      const jsonData = worksheetToObjectRows(worksheet);

      const transformedData = jsonData.map((row, index) => {
        const model = row["Model"] || row["model"] || row["الموديل"] || "";
        const color = row["Color"] || row["color"] || row["اللون"] || "";
        const imei = String(
          row["IMEI"] || row["imei"] || row["الرقم التسلسلي"] || ""
        );
        const storage = row["Storage"] || row["storage"] || row["السعة"] || "";
        const supplierName =
          row["Supplier"] || row["supplier"] || row["المورد"] || "";
        const notes = row["Notes"] || row["notes"] || row["ملاحظات"] || "";

        return {
          rowNumber: index + 2,
          model,
          color,
          imei,
          storage,
          supplierName,
          notes,
          isValid: Boolean(model && color && imei),
          error: !model
            ? "Model required"
            : !color
              ? "Color required"
              : !imei
                ? "IMEI required"
                : null,
        };
      });

      setImportData(transformedData);
      setShowImportModal(true);
    } catch (err) {
      setImportError("Failed to parse Excel file. Please check the format.");
      toast.error(uiCopy("فشل في قراءة ملف Excel"));
    }

    e.target.value = "";
  };

  const submitImport = async () => {
    if (!canManageInventory) return;
    const validItems = importData.filter(item => item.isValid);
    if (validItems.length === 0) {
      toast.error(uiCopy("لا توجد عناصر صالحة للاستيراد"));
      return;
    }

    setIsImporting(true);
    setImportError(null);
    try {
      // One awaited, transactional server batch avoids silent partial imports.
      await addItems(
        validItems.map(item => {
          const supplier = item.supplierName
            ? suppliers.find(
                s => s.name.toLowerCase() === item.supplierName.toLowerCase()
              )
            : undefined;
          return {
            name: item.model || "Phone",
            productType: "phone" as const,
            model: item.model,
            color: item.color,
            imei: item.imei,
            storage: item.storage,
            supplierId: supplier?.id,
            supplierName: item.supplierName,
            notes: item.notes,
          };
        })
      );
      setShowImportModal(false);
      setImportData([]);
      toast.success(uiCopy`تم استيراد ${validItems.length} عنصر بنجاح`);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "تعذر استيراد عناصر المخزون";
      setImportError(message);
      toast.error(message);
    } finally {
      setIsImporting(false);
    }
  };

  const downloadTemplate = async () => {
    const workbook = await createExcelWorkbook();
    addWorksheetFromRows(
      workbook,
      "Inventory",
      [
        ["Model", "Color", "IMEI", "Storage", "Supplier", "Notes"],
        [
          "iPhone 13 Pro Max 256GB",
          "Gold",
          "352396471872693",
          "256GB",
          "اسم المورد",
          "ملاحظات اختيارية",
        ],
      ],
      [28, 16, 22, 14, 22, 28]
    );
    await downloadExcelWorkbook(workbook, "inventory_template.xlsx");
    toast.success(uiCopy("تم تحميل القالب"));
  };

  const handleConfirmImport = async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    try { await submitImport(); } finally { inFlight.current = false; }
  };
  return { showImportModal, setShowImportModal, importData, importError, isImporting, handleExcelImport, handleConfirmImport, downloadTemplate };
}
