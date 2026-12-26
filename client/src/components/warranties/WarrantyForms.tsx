import { formatDate } from "@/lib/formatDate";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { RequiredServiceSelect } from "@/components/maintenance/ServiceNavigation";
import { useClaimDraft, useWarrantyDraft, type ClaimFormProps, type WarrantyFormProps } from "./useWarrantyForms";
import { WARRANTY_TYPE_LABELS, PROBLEM_CATEGORY_LABELS, type WarrantyType, type ProblemCategory } from "./warrantyModel";

export function CreateClaimForm({ warrantyId, onSubmit, isLoading, errorMessage }: ClaimFormProps) {
  const { text, problemCategoryLabels, problemDescription, setProblemDescription, problemCategory, setProblemCategory, technicianName, setTechnicianName, submitted, handleSubmit } = useClaimDraft({ warrantyId, onSubmit, isLoading });
  return (
    <form onSubmit={handleSubmit} className="space-y-4" aria-busy={isLoading}>
      <fieldset disabled={isLoading} className="space-y-4 min-w-0">
      <div>
        <label htmlFor="warranty-problem-category" className="text-sm font-medium text-foreground mb-1.5 block">{text("تصنيف المشكلة", "Issue category")}</label>
        <RequiredServiceSelect
                id="warranty-problem-category"
                label={text("تصنيف المشكلة", "Issue category")}
                className="min-h-12 text-base"
          options={Object.entries(problemCategoryLabels).map(([key, label]) => ({ value: key, label }))}
          value={problemCategory}
          onValueChange={(v) => setProblemCategory(v as ProblemCategory)}
        />
      </div>
      <div>
        <label htmlFor="warranty-claim-problem" className="text-sm font-medium text-foreground mb-1.5 block">{text("وصف المشكلة", "Issue description")}</label>
        <Textarea
          id="warranty-claim-problem"
          aria-invalid={submitted && !problemDescription.trim()}
          aria-describedby={submitted && !problemDescription.trim() ? "warranty-claim-problem-error" : undefined}
          value={problemDescription}
          onChange={(e) => setProblemDescription(e.target.value)}
          placeholder={text("اشرح المشكلة بالتفصيل...", "Describe the issue in detail...")}
          className="min-h-[100px] rounded-xl"
        />
        {submitted && !problemDescription.trim() && <p id="warranty-claim-problem-error" role="alert" className="text-sm text-[var(--milon-danger)] mt-2">{text("يرجى وصف المشكلة", "Please describe the issue")}</p>}
      </div>
      <div>
        <label htmlFor="warranty-claim-technician" className="text-sm font-medium text-foreground mb-1.5 block">{text("الفني المسؤول (اختياري)", "Assigned technician (optional)")}</label>
        <Input
          id="warranty-claim-technician"
          value={technicianName}
          onChange={(e) => setTechnicianName(e.target.value)}
          placeholder={text("اسم الفني", "Technician name")}
          className="h-12 rounded-xl"
        />
      </div>
      {errorMessage && <p role="alert" className="milon-v8-status--danger rounded-xl p-3 break-words">{errorMessage}</p>}
      <Button type="submit" disabled={isLoading || !(problemCategory in PROBLEM_CATEGORY_LABELS)} className="counter-action-primary min-h-12 w-full">
        {isLoading ? text("جاري التسجيل...", "Registering...") : text("تسجيل المطالبة", "Register claim")}
      </Button>
      </fieldset>
    </form>
  );
}

export function CreateWarrantyForm({ onSubmit, isLoading, errorMessage }: WarrantyFormProps) {
  const { uiCopy, text, warrantyTypeLabels, durationOptions, saleId, customerName, setCustomerName, customerPhone, setCustomerPhone, deviceName, setDeviceName, deviceModel, setDeviceModel, deviceColor, setDeviceColor, deviceImei, setDeviceImei, deviceStorage, setDeviceStorage, warrantyType, setWarrantyType, durationDays, setDurationDays, startDate, setStartDate, conditions, setConditions, exclusions, setExclusions, submitted, saleSearch, saleQuery, setSaleQuery, selectedSale, salesQuery, resultsCurrent, filteredSales, salePagination, linkedIdentity, changeSaleSearch, selectSale, handleSubmit } = useWarrantyDraft({ onSubmit, isLoading });
  return (
    <form onSubmit={handleSubmit} className="space-y-4" aria-busy={isLoading}>
      <fieldset disabled={isLoading} className="space-y-4 min-w-0">
      {/* Sale Search */}
      <div>
        <label htmlFor="warranty-sale-search" className="text-sm font-medium text-foreground mb-1.5 block">{text("الفاتورة المعتمدة *", "Posted invoice *")}</label>
        <Input id="warranty-sale-search"
          value={saleSearch}
          onChange={(e) => changeSaleSearch(e.target.value)}
          maxLength={120}
          placeholder={text("ابحث بالفاتورة، اسم العميل، أو IMEI...", "Search by invoice, customer name or IMEI...")}
          className="h-12 rounded-xl"
        />
        {saleSearch.trim() && (saleSearch.trim() !== saleQuery.search || salesQuery.isFetching) && (
          <p role="status" className="milon-v8-muted">{text("جاري البحث عن الفواتير...", "Searching invoices...")}</p>
        )}
        {saleSearch.trim() === saleQuery.search && saleSearch.trim() && salesQuery.isError && (
          <div role="alert" className="milon-v8-status--danger rounded-xl p-3">
            {text("تعذر البحث عن الفواتير", "Invoice search failed")}
            <Button type="button" variant="outline" disabled={salesQuery.isFetching} onClick={() => salesQuery.refetch()}>{text("إعادة المحاولة", "Retry")}</Button>
          </div>
        )}
        {resultsCurrent && salesQuery.data && filteredSales.length === 0 && <p role="status" className="milon-v8-muted">{text("لا توجد فواتير معتمدة مطابقة", "No matching posted invoices")}</p>}
        {saleSearch && filteredSales.length > 0 && (
          <div className="mt-1 bg-card border border-border rounded-xl max-h-[150px] overflow-y-auto">
            {filteredSales.map((sale: any) => (
              <button
                key={sale.id}
                type="button"
                className="block w-full border-b border-border p-2 text-start text-sm last:border-0 hover:bg-[var(--milon-hover)]"
                onClick={() => selectSale(sale)}
              >
                <span className="font-mono text-xs text-muted-foreground">{sale.invoiceNumber}</span>
                <span className="mx-2">•</span>
                <span>{sale.customerName}</span>
                <span className="mx-2">•</span>
                <span className="text-xs text-muted-foreground">{formatDate(sale.saleDate)}</span>
              </button>
            ))}
          </div>
        )}
        {salePagination && salePagination.totalPages > 1 && (
          <div className="mt-2 flex items-center justify-between gap-2">
            <Button type="button" variant="outline" disabled={!salePagination.hasPrev} onClick={() => setSaleQuery((query) => ({ ...query, page: salePagination.page - 1 }))}>{text("السابق", "Previous")}</Button>
            <span role="status" className="milon-v8-muted">{text("الصفحة", "Page")} {salePagination.page} / {salePagination.totalPages}</span>
            <Button type="button" variant="outline" disabled={!salePagination.hasNext} onClick={() => setSaleQuery((query) => ({ ...query, page: salePagination.page + 1 }))}>{text("التالي", "Next")}</Button>
          </div>
        )}
      </div>

      {saleId && <p className="milon-v8-muted">{text("مرجع البيع المختار", "Selected sale reference")}: <bdi>{selectedSale?.invoiceNumber || saleId}</bdi></p>}
      {submitted && !saleId && <p role="alert" className="text-sm text-[var(--milon-danger)]">{text("اختر فاتورة معتمدة لإصدار الضمان", "Select a posted invoice to issue the warranty")}</p>}
      {linkedIdentity && <p className="milon-v8-muted">{text("اسم العميل وهاتفه من لقطة الفاتورة ولا يمكن تغييرهما هنا.", "Customer name and phone come from the invoice snapshot and cannot be changed here.")}</p>}

      {/* Customer Info */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label htmlFor="warranty-customer-name" className="text-sm font-medium text-foreground mb-1.5 block">{text("اسم العميل *", "Customer name *")}</label>
          <Input id="warranty-customer-name" readOnly={linkedIdentity} aria-invalid={submitted && !customerName.trim()} aria-describedby={submitted && !customerName.trim() ? "warranty-required-error" : undefined} value={customerName} onChange={(e) => { if (!linkedIdentity) setCustomerName(e.target.value); }} className="h-12 rounded-xl" required />
        </div>
        <div>
          <label htmlFor="warranty-customer-phone" className="text-sm font-medium text-foreground mb-1.5 block">{text("رقم الهاتف", "Phone number")}</label>
          <Input id="warranty-customer-phone" readOnly={linkedIdentity} dir="ltr" value={customerPhone} onChange={(e) => { if (!linkedIdentity) setCustomerPhone(e.target.value); }} className="h-12 rounded-xl" />
        </div>
      </div>

      {/* Device Info */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label htmlFor="warranty-device-name" className="text-sm font-medium text-foreground mb-1.5 block">{text("اسم الجهاز *", "Device name *")}</label>
          <Input id="warranty-device-name" aria-invalid={submitted && !deviceName.trim()} aria-describedby={submitted && !deviceName.trim() ? "warranty-required-error" : undefined} value={deviceName} onChange={(e) => setDeviceName(e.target.value)} className="h-12 rounded-xl" required />
        </div>
        <div>
          <label htmlFor="warranty-device-model" className="text-sm font-medium text-foreground mb-1.5 block">{text("الموديل", "Model")}</label>
          <Input id="warranty-device-model" value={deviceModel} onChange={(e) => setDeviceModel(e.target.value)} className="h-12 rounded-xl" />
        </div>
        <div>
          <label htmlFor="warranty-device-imei" className="text-sm font-medium text-foreground mb-1.5 block">IMEI</label>
          <Input id="warranty-device-imei" dir="ltr" value={deviceImei} onChange={(e) => setDeviceImei(e.target.value)} className="h-12 rounded-xl font-mono" />
        </div>
        <div>
          <label htmlFor="warranty-device-color" className="text-sm font-medium text-foreground mb-1.5 block">{text("اللون", "Color")}</label>
          <Input id="warranty-device-color" value={deviceColor} onChange={(e) => setDeviceColor(e.target.value)} className="h-12 rounded-xl" />
        </div>
      </div>

      {/* Warranty Details */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label htmlFor="warranty-type" className="text-sm font-medium text-foreground mb-1.5 block">{text("نوع الضمان", "Warranty type")}</label>
          <RequiredServiceSelect
                id="warranty-type"
                label={text("نوع الضمان", "Warranty type")}
                className="min-h-12 text-base"
            options={Object.entries(warrantyTypeLabels).map(([key, label]) => ({ value: key, label }))}
            value={warrantyType}
            onValueChange={(v) => setWarrantyType(v as WarrantyType)}
          />
        </div>
        <div>
          <label htmlFor="warranty-duration" className="text-sm font-medium text-foreground mb-1.5 block">{text("مدة الضمان", "Warranty duration")}</label>
          <RequiredServiceSelect
                id="warranty-duration"
                label={text("مدة الضمان", "Warranty duration")}
                className="min-h-12 text-base"
            options={durationOptions.map(opt => ({ value: String(opt.value), label: opt.label }))}
            value={String(durationDays)}
            onValueChange={(v) => setDurationDays(Number(v))}
          />
        </div>
        <div>
          <label htmlFor="warranty-start-date" className="text-sm font-medium text-foreground mb-1.5 block">{text("تاريخ البدء", "Start date")}</label>
          <Input id="warranty-start-date" dir="ltr" type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} className="h-12 rounded-xl" />
        </div>
        <div>
          <label htmlFor="warranty-device-storage" className="text-sm font-medium text-foreground mb-1.5 block">{text("التخزين", "Storage")}</label>
          <Input id="warranty-device-storage" dir="ltr" value={deviceStorage} onChange={(e) => setDeviceStorage(e.target.value)} placeholder="128GB" className="h-12 rounded-xl" />
        </div>
      </div>

      {/* Conditions */}
      <div>
        <label htmlFor="warranty-conditions" className="text-sm font-medium text-foreground mb-1.5 block">{text("الشروط", "Conditions")}</label>
        <Textarea id="warranty-conditions" lang="ar" dir="rtl" value={conditions} onChange={(e) => setConditions(e.target.value)} placeholder={uiCopy("ما تشمله الضمان...")} className="min-h-[60px] rounded-xl" />
      </div>
      <div>
        <label htmlFor="warranty-exclusions" className="text-sm font-medium text-foreground mb-1.5 block">{text("الاستثناءات", "Exclusions")}</label>
        <Textarea id="warranty-exclusions" lang="ar" dir="rtl" value={exclusions} onChange={(e) => setExclusions(e.target.value)} className="min-h-[60px] rounded-xl" />
      </div>

      <p className="milon-v8-muted">{text("الشروط والاستثناءات القانونية متاحة بالعربية.", "Legal conditions and exclusions are available in Arabic.")}</p>
      {submitted && (!customerName.trim() || !deviceName.trim()) && <p role="alert" id="warranty-required-error" className="text-sm text-[var(--milon-danger)]">{text("يرجى ملء الحقول المطلوبة", "Please fill in the required fields")}</p>}
      {errorMessage && <p role="alert" className="milon-v8-status--danger rounded-xl p-3 break-words">{errorMessage}</p>}
      <Button type="submit" disabled={isLoading || !saleId || !(warrantyType in WARRANTY_TYPE_LABELS) || !Number.isInteger(durationDays) || durationDays < 1} className="counter-action-primary min-h-12 w-full">
        {isLoading ? text("جاري الإنشاء...", "Creating...") : text("إنشاء الضمان", "Create warranty")}
      </Button>
      </fieldset>
    </form>
  );
}
