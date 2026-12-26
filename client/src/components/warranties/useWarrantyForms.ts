import { useState, useEffect } from "react";
import { useDisplayCopy } from "@/lib/displayCopy";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
import { useWorkspaceLeaveGuard } from "@/lib/navigationLeaveGuard";
import { businessDate } from "@shared/businessDate";
import { trpc } from "@/lib/trpc";
import { toast } from "sonner";
import { WARRANTY_TYPE_LABELS, PROBLEM_CATEGORY_LABELS, DURATION_OPTIONS, WARRANTY_TYPE_EN, PROBLEM_CATEGORY_EN, DURATION_EN, type WarrantyType, type ProblemCategory } from "./warrantyModel";

export type WarrantyFormProps = { onSubmit: (data: any) => void; isLoading: boolean; errorMessage?: string };
export type ClaimFormProps = WarrantyFormProps & { warrantyId: string };

export function useClaimDraft({ warrantyId, onSubmit, isLoading }: ClaimFormProps) {
  const { text } = useWorkspaceLanguage();
  const { language } = useWorkspaceLanguage();
  const problemCategoryLabels = language === "ar" ? PROBLEM_CATEGORY_LABELS : PROBLEM_CATEGORY_EN;
  const [problemDescription, setProblemDescription] = useState("");
  const [problemCategory, setProblemCategory] = useState<ProblemCategory>("screen");
  const [technicianName, setTechnicianName] = useState("");
  useWorkspaceLeaveGuard(Boolean(problemDescription.trim() || technicianName.trim()), text("لديك مطالبة غير محفوظة. مغادرة الصفحة؟", "You have an unsaved claim. Leave this page?"));
  const [submitted, setSubmitted] = useState(false);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (isLoading) return;
    setSubmitted(true);
    if (!problemDescription.trim() || !(problemCategory in PROBLEM_CATEGORY_LABELS)) {
      toast.error(text("يرجى وصف المشكلة", "Please describe the issue"));
      return;
    }
    onSubmit({
      warrantyId,
      problemDescription,
      problemCategory,
      technicianName: technicianName || undefined,
    });
  };

  return { text, problemCategoryLabels, problemDescription, setProblemDescription, problemCategory, setProblemCategory, technicianName, setTechnicianName, submitted, handleSubmit };
}

export function useWarrantyDraft({ onSubmit, isLoading }: WarrantyFormProps) {
  const uiCopy = useDisplayCopy();
  const { text } = useWorkspaceLanguage();
  const { language } = useWorkspaceLanguage();
  const warrantyTypeLabels = language === "ar" ? WARRANTY_TYPE_LABELS : WARRANTY_TYPE_EN;
  const durationOptions = DURATION_OPTIONS.map((option, index) => ({ ...option, label: text(option.label, DURATION_EN[index]) }));
  const [saleId, setSaleId] = useState("");
  const [customerName, setCustomerName] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [deviceName, setDeviceName] = useState("");
  const [deviceModel, setDeviceModel] = useState("");
  const [deviceColor, setDeviceColor] = useState("");
  const [deviceImei, setDeviceImei] = useState("");
  const [deviceStorage, setDeviceStorage] = useState("");
  const [warrantyType, setWarrantyType] = useState<WarrantyType>("comprehensive");
  const [durationDays, setDurationDays] = useState(30);
  const [startDate, setStartDate] = useState(businessDate());
  const [conditions, setConditions] = useState("");
  const [exclusions, setExclusions] = useState("لا تشمل: السقوط، الماء، الكسر، فتح الجهاز من جهة غير معتمدة");
  const [submitted, setSubmitted] = useState(false);

  // Search the complete posted invoice register, not only its latest page.
  useWorkspaceLeaveGuard(Boolean(customerName.trim() || deviceName.trim()), text("لديك ضمان غير محفوظ. مغادرة الصفحة؟", "You have an unsaved warranty. Leave this page?"));
  const [saleSearch, setSaleSearch] = useState("");
  const [saleQuery, setSaleQuery] = useState({ search: "", page: 1 });
  const [selectedSale, setSelectedSale] = useState<any>(null);
  useEffect(() => {
    const timer = setTimeout(() => setSaleQuery({ search: saleSearch.trim(), page: 1 }), 200);
    return () => clearTimeout(timer);
  }, [saleSearch]);
  const salesQuery = trpc.sales.list.useQuery({
    search: saleQuery.search, page: saleQuery.page, limit: 10, status: "posted",
  }, { enabled: Boolean(saleQuery.search) });
  const resultsCurrent = Boolean(saleSearch.trim()) && saleSearch.trim() === saleQuery.search &&
    !salesQuery.isFetching && !salesQuery.isError && !salesQuery.isPlaceholderData;
  const filteredSales = resultsCurrent ? salesQuery.data?.items || [] : [];
  const salePagination = resultsCurrent ? salesQuery.data?.pagination : undefined;
  const linkedIdentity = Boolean(selectedSale?.customerProfileId);

  const changeSaleSearch = (value: string) => {
    setSaleSearch(value);
    // A changed search must never silently submit the previously selected invoice.
    setSaleId("");
    setSelectedSale(null);
    setCustomerName("");
    setCustomerPhone("");
    setDeviceName("");
    setDeviceModel("");
    setDeviceColor("");
    setDeviceImei("");
    setDeviceStorage("");
    setStartDate(businessDate());
    setDurationDays(30);
  };

  const selectSale = (sale: any) => {
    if (!resultsCurrent || !filteredSales.some((item) => item.id === sale.id) || sale.status !== "posted") return;
    setSaleId(sale.id);
    setSelectedSale(sale);
    setCustomerName(sale.customerName || "");
    setCustomerPhone(sale.customerPhone || "");
    setStartDate(sale.saleDate || businessDate());
    // Auto-fill from first phone item
    const phoneItem = sale.items?.find((i: any) => i.productType === "phone") || sale.items?.[0];
    if (phoneItem) {
      setDeviceName(phoneItem.name || "");
      setDeviceModel(phoneItem.model || "");
      setDeviceColor(phoneItem.color || "");
      setDeviceImei(phoneItem.imei || "");
      setDeviceStorage(phoneItem.storage || "");
    }
    // Auto-fill warranty days from sale
    if (sale.warrantyDays && sale.warrantyDays > 0) {
      setDurationDays(sale.warrantyDays);
    }
    setSaleSearch("");
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (isLoading) return;
    setSubmitted(true);
    if (!saleId || selectedSale?.id !== saleId) {
      toast.error(text("اختر فاتورة معتمدة لإصدار الضمان", "Select a posted invoice to issue the warranty"));
      return;
    }
    if (!customerName.trim() || !deviceName.trim() || !(warrantyType in WARRANTY_TYPE_LABELS) || !Number.isInteger(durationDays) || durationDays < 1) {
      toast.error(text("يرجى ملء الحقول المطلوبة", "Please fill in the required fields"));
      return;
    }
    onSubmit({
      saleId,
      customerName,
      customerPhone: customerPhone || undefined,
      deviceName,
      deviceModel: deviceModel || undefined,
      deviceColor: deviceColor || undefined,
      deviceImei: deviceImei || undefined,
      deviceStorage: deviceStorage || undefined,
      warrantyType,
      startDate,
      durationDays,
      conditions: conditions || undefined,
      exclusions: exclusions || undefined,
    });
  };

  return { uiCopy, text, warrantyTypeLabels, durationOptions, saleId, customerName, setCustomerName, customerPhone, setCustomerPhone, deviceName, setDeviceName, deviceModel, setDeviceModel, deviceColor, setDeviceColor, deviceImei, setDeviceImei, deviceStorage, setDeviceStorage, warrantyType, setWarrantyType, durationDays, setDurationDays, startDate, setStartDate, conditions, setConditions, exclusions, setExclusions, submitted, saleSearch, saleQuery, setSaleQuery, selectedSale, salesQuery, resultsCurrent, filteredSales, salePagination, linkedIdentity, changeSaleSearch, selectSale, handleSubmit };
}
