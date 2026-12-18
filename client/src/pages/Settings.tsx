import { useDisplayCopy } from "@/lib/displayCopy";
/* Invoice settings presentation; routes, validation and persistence payloads stay unchanged. */
import { useState, useRef, useEffect, type FormEvent } from "react";
import { ImageCropModal } from "@/components/ImageCropModal";
import {
  Building2,
  Phone,
  Mail,
  MapPin,
  Image,
  Save,
  RotateCcw,
  Languages,
  Hash,
  Loader2,
  Lock,
  Eye,
  EyeOff,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  useBusinessSettings,
  type BusinessSettings,
} from "@/hooks/useBusinessSettings";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { isSystemLogoUrl } from "@shared/brand";
import { imageUploadMessage, uploadImage } from "@/lib/uploadImage";
import { NotificationPreferences } from "@/components/NotificationPreferences";
import { StoreStaffPermissionsPanel } from "@/components/StoreStaffPermissionsPanel";
import { MIN_PASSWORD_LENGTH } from "@shared/passwordPolicy";
import { useWorkspaceLeaveGuard } from "@/lib/navigationLeaveGuard";
import {
  CounterPage,
  CounterPageHeader,
  CounterPanel,
  CounterToolbar,
} from "@/components/counter/CounterPage";

export default function Settings() {
  const uiCopy = useDisplayCopy();
  const { text, isRtl } = useWorkspaceLanguage();
  const { settings, saveSettings, isLoaded, isSaving, isError: invoiceReadError, isFetching: invoiceFetching, refetch: retryInvoiceRead } = useBusinessSettings();
  const [formData, setFormData] = useState<BusinessSettings>(settings);
  const [logoPreview, setLogoPreview] = useState<string>(settings.logoUrl);
  const [hasChanges, setHasChanges] = useState(false);
  const [notificationDirty, setNotificationDirty] = useState(false);
  const [isUploadingLogo, setIsUploadingLogo] = useState(false);
  const [isInvoicePending, setIsInvoicePending] = useState(false);
  const [invoiceError, setInvoiceError] = useState("");
  const [showResetDialog, setShowResetDialog] = useState(false);
  const [cropImageSrc, setCropImageSrc] = useState<string | null>(null);
  const [showCropModal, setShowCropModal] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const resetTriggerRef = useRef<HTMLButtonElement>(null);
  const invoiceRequestRef = useRef(false);
  const [passwordData, setPasswordData] = useState({
    currentPassword: "",
    newPassword: "",
    confirmPassword: "",
  });
  const [passwordError, setPasswordError] = useState("");
  const [passwordErrorField, setPasswordErrorField] = useState<keyof typeof passwordData | null>(null);
  const currentPasswordRef = useRef<HTMLInputElement>(null);
  const newPasswordRef = useRef<HTMLInputElement>(null);
  const confirmPasswordRef = useRef<HTMLInputElement>(null);
  const [showCurrentPassword, setShowCurrentPassword] = useState(false);
  const [showNewPassword, setShowNewPassword] = useState(false);
  const isStoreOwner = sessionStorage.getItem("authRole") === "store_admin";
  const invoiceBusy = isSaving || isUploadingLogo || isInvoicePending;
  const invoiceDisabled = !isLoaded || invoiceBusy;
  const fieldClass =
    "h-12 rounded-xl border-[var(--milon-line)] bg-[var(--milon-surface)] text-base text-[var(--milon-ink)] shadow-none";
  const labelClass = "text-base font-bold text-[var(--milon-ink)]";
  useWorkspaceLeaveGuard(
    hasChanges || notificationDirty || showCropModal || Object.values(passwordData).some(Boolean),
    text("لديك تعديلات غير محفوظة في الإعدادات. هل تريد مغادرة الصفحة وإسقاطها؟", "You have unsaved settings changes. Leave this page and discard them?")
  );

  const reportPasswordError = (message: string, field: keyof typeof passwordData | null = null) => {
    setPasswordError(message);
    setPasswordErrorField(field);
    const refs = { currentPassword: currentPasswordRef, newPassword: newPasswordRef, confirmPassword: confirmPasswordRef };
    if (field) refs[field].current?.focus();
    toast.error(message);
  };
  const changePasswordMutation = trpc.users.changePassword.useMutation({
    onSuccess: data => {
      if (data.success) {
        toast.success(
          text("تم تغيير كلمة المرور بنجاح", "Password changed successfully")
        );
        setPasswordError("");
        setPasswordErrorField(null);
        setPasswordData({
          currentPassword: "",
          newPassword: "",
          confirmPassword: "",
        });
      } else
        reportPasswordError(
          data.message ||
            text("فشل تغيير كلمة المرور", "Could not change password")
        );
    },
    onError: () =>
      reportPasswordError(
        text(
          "حدث خطأ أثناء تغيير كلمة المرور",
          "An error occurred while changing the password"
        )
      ),
  });
  const handleChangePassword = (event: FormEvent) => {
    event.preventDefault();
    if (changePasswordMutation.isPending) return;
    setPasswordError("");
    setPasswordErrorField(null);
    if (
      !passwordData.currentPassword ||
      !passwordData.newPassword ||
      !passwordData.confirmPassword
    ) {
      reportPasswordError(
        text("يرجى ملء جميع الحقول", "Please fill in all fields"),
        !passwordData.currentPassword ? "currentPassword" : !passwordData.newPassword ? "newPassword" : "confirmPassword"
      );
      return;
    }
    if (passwordData.newPassword !== passwordData.confirmPassword) {
      reportPasswordError(
        text(
          "كلمة المرور الجديدة غير متطابقة",
          "The new passwords do not match"
        ),
        "confirmPassword"
      );
      return;
    }
    if (passwordData.newPassword.length < MIN_PASSWORD_LENGTH) {
      reportPasswordError(
        text(
          uiCopy`كلمة المرور يجب أن تكون ${MIN_PASSWORD_LENGTH} أحرف على الأقل`,
          `Password must be at least ${MIN_PASSWORD_LENGTH} characters`
        ),
        "newPassword"
      );
      return;
    }
    changePasswordMutation.mutate({
      currentPassword: passwordData.currentPassword,
      newPassword: passwordData.newPassword,
    });
  };

  useEffect(() => {
    // A background reading must not replace an unsaved invoice draft.
    if (
      isLoaded &&
      !hasChanges &&
      !invoiceRequestRef.current &&
      !isUploadingLogo
    ) {
      setFormData(settings);
      setLogoPreview(settings.logoUrl);
    }
  }, [isLoaded, settings]);

  const handleChange = (field: keyof BusinessSettings, value: string) => {
    setFormData(prev => ({ ...prev, [field]: value }));
    setHasChanges(true);
  };
  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      toast.error(
        text("يرجى اختيار ملف صورة فقط", "Please select an image file")
      );
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      setCropImageSrc(reader.result as string);
      setShowCropModal(true);
    };
    reader.readAsDataURL(file);
    if (fileInputRef.current) fileInputRef.current.value = "";
  };
  const handleCropComplete = async (croppedBlob: Blob) => {
    setIsUploadingLogo(true);
    setInvoiceError("");
    try {
      const ext = croppedBlob.type === "image/jpeg" ? "jpg" : "png";
      const { url } = await uploadImage(
        croppedBlob,
        `store-logo-${Date.now()}.${ext}`
      );
      setLogoPreview(url);
      const updatedFormData = { ...formData, logoUrl: url };
      setFormData(updatedFormData);
      const success = await saveSettings(updatedFormData);
      if (success) {
        toast.success(
          text(
            "تم رفع وحفظ الشعار وبيانات الفاتورة بنجاح",
            "Logo and invoice details uploaded and saved"
          )
        );
        setHasChanges(false);
      } else {
        const message = text(
          "تم رفع الشعار لكن فشل الحفظ. بقيت المسودة؛ اضغط حفظ بيانات الفاتورة.",
          "Logo uploaded, but saving failed. Your draft is retained; select Save invoice details."
        );
        toast.error(message);
        setInvoiceError(message);
        setHasChanges(true);
      }
      setShowCropModal(false);
      setCropImageSrc(null);
    } catch (error) {
      console.error("Logo upload error:", error);
      const message = imageUploadMessage(error);
      toast.error(message);
      setInvoiceError(message);
    } finally {
      setIsUploadingLogo(false);
    }
  };
  const handleCropCancel = () => {
    setShowCropModal(false);
    setCropImageSrc(null);
  };
  const handleRemoveLogo = () => {
    setLogoPreview("");
    setFormData(prev => ({ ...prev, logoUrl: "" }));
    setHasChanges(true);
    if (fileInputRef.current) fileInputRef.current.value = "";
  };
  const handleSave = async () => {
    if (invoiceRequestRef.current || invoiceDisabled) return;
    invoiceRequestRef.current = true;
    setIsInvoicePending(true);
    setInvoiceError("");
    try {
      const success = await saveSettings(formData);
      if (success) {
        toast.success(
          text("تم حفظ بيانات الفاتورة بنجاح", "Invoice details saved")
        );
        setHasChanges(false);
      } else {
        const message = text(
          "تعذّر حفظ بيانات الفاتورة. بقيت المسودة دون تغيير.",
          "Could not save invoice details. Your draft is unchanged."
        );
        setInvoiceError(message);
        toast.error(message);
      }
    } finally {
      invoiceRequestRef.current = false;
      setIsInvoicePending(false);
    }
  };
  const handleReset = async () => {
    if (invoiceRequestRef.current || invoiceDisabled) return;
    // Same defaults and saveSettings payload mapping as the existing reset hook,
    // but use its boolean save result so rejection cannot clear the draft.
    const defaults: BusinessSettings = {
      storeNameArabic: "",
      storeNameEnglish: "",
      businessName: "",
      tagline: "Track your phone sales",
      address: "",
      phone: "",
      email: "",
      website: "",
      logoUrl: "",
      storeNumber: "",
    };
    invoiceRequestRef.current = true;
    setIsInvoicePending(true);
    setInvoiceError("");
    try {
      const success = await saveSettings(defaults);
      if (success) {
        setFormData(defaults);
        setLogoPreview("");
        setHasChanges(false);
        setShowResetDialog(false);
        toast.success(
          text("تم إعادة تعيين بيانات الفاتورة", "Invoice details reset")
        );
      } else {
        const message = text(
          "تعذّرت إعادة التعيين. بيانات الفاتورة ومسودتك لم تتغير.",
          "Reset failed. Your invoice details and draft are unchanged."
        );
        setInvoiceError(message);
        toast.error(message);
      }
    } finally {
      invoiceRequestRef.current = false;
      setIsInvoicePending(false);
    }
  };

  return (
    <div data-milon-page="Settings" dir={isRtl ? "rtl" : "ltr"}>
      <CounterPage
        page="settings"
        className="counter-settings-page milon-v8-page"
      >
        <CounterPageHeader
          eyebrow={text("إدارة المتجر", "Store management")}
          title={text("الإعدادات", "Settings")}
          subtitle={
            isStoreOwner
              ? text(
                  "بيانات المتجر، الحسابات والصلاحيات",
                  "Store details, accounts and permissions"
                )
              : text(
                  "تخصيص بيانات الفاتورة والمتجر",
                  "Customize store and invoice details"
                )
          }
          icon={Building2}
          actions={
            <>
              <Button
                ref={resetTriggerRef}
                variant="outline"
                onClick={() => {
                  setInvoiceError("");
                  setShowResetDialog(true);
                }}
                disabled={invoiceDisabled}
                className="counter-action-secondary min-h-12"
              >
                <RotateCcw className="w-4 h-4 me-2" aria-hidden="true" />
                {text("إعادة تعيين بيانات الفاتورة", "Reset invoice details")}
              </Button>
              <Button
                onClick={handleSave}
                disabled={!hasChanges || invoiceDisabled}
                className="counter-action-primary min-h-12"
              >
                <Save className="w-4 h-4 me-2" aria-hidden="true" />
                {invoiceBusy
                  ? text("جارٍ الحفظ...", "Saving...")
                  : text("حفظ بيانات الفاتورة", "Save invoice details")}
              </Button>
            </>
          }
        />
        <div className="milon-v8-state mb-4" role="status" aria-live="polite">
          {invoiceReadError
            ? isLoaded
              ? text("تعذّر تحديث بيانات الفاتورة. المعروض آخر قراءة ناجحة؛ مسودتك لم تتغير.", "Could not refresh invoice details. Showing the last successful read; your draft is unchanged.")
              : text("تعذّر تحميل بيانات الفاتورة. التحرير والحفظ وإعادة التعيين مقفلة حتى تنجح القراءة.", "Could not load invoice details. Editing, saving and resetting are locked until the read succeeds.")
            : !isLoaded
            ? text(
                "جارٍ تحميل بيانات الفاتورة...",
                "Loading invoice details..."
              )
            : invoiceBusy
              ? text(
                  "جارٍ حفظ بيانات الفاتورة؛ يرجى الانتظار.",
                  "Saving invoice details; please wait."
                )
              : hasChanges
                ? text(
                    "بيانات الفاتورة: مسودة غير محفوظة. الإشعارات والصلاحيات تُحفظ بإجراءات مستقلة.",
                    "Invoice details: unsaved draft. Notifications and permissions have separate save actions."
                  )
                : text(
                    "حفظ بيانات الفاتورة لا يشمل الإشعارات أو صلاحيات الموظفين.",
                    "Saving invoice details does not save notifications or staff permissions."
                  )}
        </div>
        {invoiceReadError && (
          <Button variant="outline" className="mb-4 min-h-12" disabled={invoiceFetching} onClick={() => void retryInvoiceRead()}>
            {invoiceFetching ? text("جارٍ إعادة قراءة الفاتورة...", "Reloading invoice details...") : text("إعادة تحميل بيانات الفاتورة", "Reload invoice details")}
          </Button>
        )}
        {invoiceError && (
          <p
            role="alert"
            className="milon-v8-state milon-v8-status--danger mb-4"
          >
            {invoiceError}
          </p>
        )}
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
          {isStoreOwner && (
            <div className="xl:col-span-12 min-w-0">
              <StoreStaffPermissionsPanel />
            </div>
          )}
          <CounterPanel
            title={text("اسم المتجر في الفاتورة", "Store name on invoices")}
            className="xl:col-span-7 milon-v8-panel"
          >
            <CounterToolbar
              label={text("شرح اسم المتجر", "About store names")}
              className="mb-4 text-base milon-v8-muted"
            >
              <Languages className="w-5 h-5 shrink-0" aria-hidden="true" />
              <span>
                {text(
                  "سيظهر الاسمان في رأس الفاتورة ويُحدَّثان عند حفظ بيانات الفاتورة.",
                  "Both names appear in the invoice header and update when invoice details are saved."
                )}
              </span>
            </CounterToolbar>
            <fieldset
              disabled={invoiceDisabled}
              className="grid grid-cols-1 md:grid-cols-2 gap-4"
              aria-label={text("اسم المتجر", "Store names")}
            >
              <div className="space-y-2">
                <Label htmlFor="storeNameArabic" className={labelClass}>
                  {text("اسم المتجر (عربي)", "Store name (Arabic)")}
                </Label>
                <Input
                  id="storeNameArabic"
                  value={formData.storeNameArabic}
                  onChange={e =>
                    handleChange("storeNameArabic", e.target.value)
                  }
                  placeholder={text("اسم متجرك بالعربية", "Your store name in Arabic")}
                  dir="rtl"
                  className={fieldClass}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="storeNameEnglish" className={labelClass}>
                  {text("اسم المتجر (إنجليزي)", "Store name (English)")}
                </Label>
                <Input
                  id="storeNameEnglish"
                  value={formData.storeNameEnglish}
                  onChange={e =>
                    handleChange("storeNameEnglish", e.target.value)
                  }
                  placeholder="Your store name"
                  dir="ltr"
                  className={fieldClass}
                />
              </div>
            </fieldset>
          </CounterPanel>
          <CounterPanel
            title={text("شعار المتجر", "Store logo")}
            className="xl:col-span-5 milon-v8-panel"
          >
            <div className="flex flex-col sm:flex-row sm:items-center gap-4">
              <div className="w-28 h-28 shrink-0 border border-dashed border-[var(--milon-line)] rounded-xl bg-[var(--milon-surface)] flex items-center justify-center overflow-hidden">
                {logoPreview && !isSystemLogoUrl(logoPreview) ? (
                  <img
                    src={logoPreview}
                    alt={text("شعار المتجر", "Store logo")}
                    className="w-full h-full object-contain p-2"
                  />
                ) : (
                  <div className="text-center px-3">
                    <Image
                      className="w-7 h-7 milon-v8-muted mx-auto mb-2"
                      aria-hidden="true"
                    />
                    <span className="text-base milon-v8-muted">
                      {text("لا يوجد شعار", "No logo")}
                    </span>
                  </div>
                )}
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-base font-bold">
                  {text("صورة الفاتورة", "Invoice image")}
                </p>
                <p className="mt-1 text-base milon-v8-muted">
                  {text(
                    "يُفضل: صورة مربعة، PNG أو JPG • يتم الضغط تلقائياً",
                    "Recommended: square PNG or JPG • automatically compressed"
                  )}
                </p>
                <p
                  id="logo-save-help"
                  className="mt-2 text-base milon-v8-muted"
                >
                  {text(
                    "تأكيد الشعار يرفع الصورة ويحفظ بيانات الفاتورة الحالية أيضاً، بما فيها مسودتك. إزالة الشعار تعديل يحتاج حفظاً.",
                    "Confirming the logo uploads the image and also saves the current invoice details, including your draft. Removing the logo requires saving."
                  )}
                </p>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  onChange={handleFileSelect}
                  className="hidden"
                  id="logo-upload"
                  aria-label={text("اختيار شعار المتجر", "Choose store logo")}
                />
                <div className="flex flex-wrap gap-2 mt-4">
                  <Button
                    variant="outline"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={invoiceDisabled}
                    aria-describedby="logo-save-help"
                    className="counter-action-secondary min-h-12"
                  >
                    {isUploadingLogo ? (
                      <Loader2
                        className="w-4 h-4 me-2 animate-spin motion-reduce:animate-none"
                        aria-hidden="true"
                      />
                    ) : (
                      <Image className="w-4 h-4 me-2" aria-hidden="true" />
                    )}
                    {isUploadingLogo
                      ? text("جارٍ الرفع...", "Uploading...")
                      : text("رفع شعار", "Upload logo")}
                  </Button>
                  {logoPreview && !isSystemLogoUrl(logoPreview) && (
                    <Button
                      variant="outline"
                      onClick={handleRemoveLogo}
                      disabled={invoiceDisabled}
                      className="min-h-12 rounded-xl border-[var(--milon-danger)] text-[var(--milon-danger)]"
                    >
                      {text("إزالة", "Remove")}
                    </Button>
                  )}
                </div>
              </div>
            </div>
          </CounterPanel>
          <CounterPanel
            title={text("معلومات الاتصال", "Contact details")}
            className="xl:col-span-7 milon-v8-panel"
          >
            <CounterToolbar
              label={text("شرح معلومات الاتصال", "About contact details")}
              className="mb-4 text-base milon-v8-muted"
            >
              <Phone className="w-5 h-5 shrink-0" aria-hidden="true" />
              <span>
                {text(
                  "تظهر هذه المعلومات في الفاتورة عند إدخالها.",
                  "These details appear on invoices when provided."
                )}
              </span>
            </CounterToolbar>
            <fieldset
              disabled={invoiceDisabled}
              className="grid grid-cols-1 md:grid-cols-2 gap-4"
              aria-label={text("معلومات الاتصال", "Contact details")}
            >
              <div className="space-y-2">
                <Label htmlFor="phone" className={labelClass}>
                  {text("رقم الهاتف", "Phone number")}
                </Label>
                <div className="relative">
                  <Phone
                    className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 milon-v8-muted"
                    aria-hidden="true"
                  />
                  <Input
                    id="phone"
                    value={formData.phone}
                    onChange={e => handleChange("phone", e.target.value)}
                    placeholder="07xxxxxxxxx"
                    dir="ltr"
                    className={`${fieldClass} pl-10`}
                  />
                </div>
              </div>
              <div className="space-y-2">
                <Label htmlFor="email" className={labelClass}>
                  {text("البريد الإلكتروني", "Email address")}
                </Label>
                <div className="relative">
                  <Mail
                    className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 milon-v8-muted"
                    aria-hidden="true"
                  />
                  <Input
                    id="email"
                    type="email"
                    value={formData.email}
                    onChange={e => handleChange("email", e.target.value)}
                    placeholder="example@email.com"
                    dir="ltr"
                    className={`${fieldClass} pl-10`}
                  />
                </div>
              </div>
              <div className="space-y-2">
                <Label htmlFor="address" className={labelClass}>
                  {text("العنوان", "Address")}
                </Label>
                <div className="relative">
                  <MapPin
                    className="absolute start-3 top-1/2 -translate-y-1/2 w-4 h-4 milon-v8-muted"
                    aria-hidden="true"
                  />
                  <Input
                    id="address"
                    value={formData.address}
                    onChange={e => handleChange("address", e.target.value)}
                    placeholder={text("عنوان المتجر", "Store address")}
                    className={`${fieldClass} ps-10`}
                  />
                </div>
              </div>
              <div className="space-y-2">
                <Label htmlFor="storeNumber" className={labelClass}>
                  {text("رقم المحل", "Store number")}
                </Label>
                <div className="relative">
                  <Hash
                    className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 milon-v8-muted"
                    aria-hidden="true"
                  />
                  <Input
                    id="storeNumber"
                    value={formData.storeNumber}
                    onChange={e => handleChange("storeNumber", e.target.value)}
                    placeholder={text("مثال: 123", "Example: 123")}
                    dir="ltr"
                    className={`${fieldClass} pl-10`}
                  />
                </div>
              </div>
            </fieldset>
          </CounterPanel>
          <CounterPanel
            title={text("معاينة رأس الفاتورة", "Invoice header preview")}
            className="xl:col-span-5 milon-v8-panel"
          >
            <div className="min-h-56 border border-[var(--milon-line)] bg-[var(--milon-surface)] rounded-xl flex flex-col sm:flex-row items-center justify-center gap-4 p-4 text-center">
              {logoPreview && !isSystemLogoUrl(logoPreview) && (
                <img
                  src={logoPreview}
                  alt={text("شعار المتجر", "Store logo")}
                  className="w-20 h-20 shrink-0 object-contain p-2"
                />
              )}
              <div className="min-w-0 max-w-full [overflow-wrap:anywhere]">
                <p
                  className="text-xl font-extrabold leading-relaxed"
                  lang="ar"
                  dir="rtl"
                >
                  {formData.storeNameArabic}
                </p>
                <p
                  className="text-base font-bold milon-v8-muted"
                  lang="en"
                  dir="ltr"
                >
                  {formData.storeNameEnglish}
                </p>
                {formData.phone && (
                  <p className="mt-3 text-base milon-v8-muted">
                    <Phone className="inline w-4 h-4 me-2" aria-hidden="true" />
                    <bdi dir="ltr">{formData.phone}</bdi>
                  </p>
                )}
              </div>
            </div>
          </CounterPanel>
          <CounterPanel
            title={text("حماية الحساب", "Account security")}
            className="xl:col-span-5 milon-v8-panel"
          >
            <CounterToolbar
              label={text(
                "إرشادات تغيير كلمة المرور",
                "Password change instructions"
              )}
              className="mb-4 text-base milon-v8-muted"
            >
              <Lock className="w-5 h-5 shrink-0" aria-hidden="true" />
              <span id="password-help">
                {text(
                  uiCopy`حدّث كلمة مرور حسابك. الحد الأدنى: ${MIN_PASSWORD_LENGTH} أحرف.`,
                  `Update your account password. Minimum: ${MIN_PASSWORD_LENGTH} characters.`
                )}
              </span>
            </CounterToolbar>
            {passwordError && (
              <p
                id="password-error"
                role="alert"
                className="milon-v8-state milon-v8-status--danger mb-4"
              >
                {passwordError}
              </p>
            )}
            <form onSubmit={handleChangePassword} noValidate aria-label={text("تغيير كلمة المرور", "Change password")}>
            <fieldset
              disabled={changePasswordMutation.isPending}
              className="grid gap-4"
              aria-label={text("تغيير كلمة المرور", "Change password")}
              aria-busy={changePasswordMutation.isPending}
            >
              <div className="space-y-2">
                <Label htmlFor="current-password" className={labelClass}>
                  {text("كلمة المرور الحالية", "Current password")}
                </Label>
                <div className="relative">
                  <Input
                    id="current-password"
                    ref={currentPasswordRef}
                    required
                    aria-invalid={passwordErrorField === "currentPassword"}
                    autoComplete="current-password"
                    type={showCurrentPassword ? "text" : "password"}
                    value={passwordData.currentPassword}
                    onChange={e =>
                      setPasswordData({
                        ...passwordData,
                        currentPassword: e.target.value,
                      })
                    }
                    placeholder={text(
                      "أدخل كلمة المرور الحالية",
                      "Enter current password"
                    )}
                    className={`${fieldClass} pr-12`}
                    dir="ltr"
                    aria-describedby={
                      passwordError
                        ? "password-help password-error"
                        : "password-help"
                    }
                  />
                  <button
                    type="button"
                    onClick={() => setShowCurrentPassword(!showCurrentPassword)}
                    aria-label={
                      showCurrentPassword
                        ? text(
                            "إخفاء كلمة المرور الحالية",
                            "Hide current password"
                          )
                        : text(
                            "إظهار كلمة المرور الحالية",
                            "Show current password"
                          )
                    }
                    aria-pressed={showCurrentPassword}
                    className="absolute right-0 top-0 grid h-12 w-12 place-items-center rounded-xl milon-v8-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--milon-focus)]"
                  >
                    {showCurrentPassword ? (
                      <EyeOff className="w-5 h-5" aria-hidden="true" />
                    ) : (
                      <Eye className="w-5 h-5" aria-hidden="true" />
                    )}
                  </button>
                </div>
              </div>
              <div className="space-y-2">
                <Label htmlFor="new-password" className={labelClass}>
                  {text("كلمة المرور الجديدة", "New password")}
                </Label>
                <div className="relative">
                  <Input
                    id="new-password"
                    ref={newPasswordRef}
                    required
                    aria-invalid={passwordErrorField === "newPassword"}
                    autoComplete="new-password"
                    type={showNewPassword ? "text" : "password"}
                    value={passwordData.newPassword}
                    onChange={e =>
                      setPasswordData({
                        ...passwordData,
                        newPassword: e.target.value,
                      })
                    }
                    placeholder={text(
                      uiCopy`أدخل كلمة المرور الجديدة (${MIN_PASSWORD_LENGTH} أحرف على الأقل)`,
                      `Enter new password (at least ${MIN_PASSWORD_LENGTH} characters)`
                    )}
                    className={`${fieldClass} pr-12`}
                    dir="ltr"
                    aria-describedby={
                      passwordError
                        ? "password-help password-error"
                        : "password-help"
                    }
                  />
                  <button
                    type="button"
                    onClick={() => setShowNewPassword(!showNewPassword)}
                    aria-label={
                      showNewPassword
                        ? text("إخفاء كلمة المرور الجديدة", "Hide new password")
                        : text("إظهار كلمة المرور الجديدة", "Show new password")
                    }
                    aria-pressed={showNewPassword}
                    className="absolute right-0 top-0 grid h-12 w-12 place-items-center rounded-xl milon-v8-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--milon-focus)]"
                  >
                    {showNewPassword ? (
                      <EyeOff className="w-5 h-5" aria-hidden="true" />
                    ) : (
                      <Eye className="w-5 h-5" aria-hidden="true" />
                    )}
                  </button>
                </div>
              </div>
              <div className="space-y-2">
                <Label htmlFor="confirm-password" className={labelClass}>
                  {text("تأكيد كلمة المرور الجديدة", "Confirm new password")}
                </Label>
                <Input
                  id="confirm-password"
                  ref={confirmPasswordRef}
                  required
                  aria-invalid={passwordErrorField === "confirmPassword"}
                  autoComplete="new-password"
                  type="password"
                  value={passwordData.confirmPassword}
                  onChange={e =>
                    setPasswordData({
                      ...passwordData,
                      confirmPassword: e.target.value,
                    })
                  }
                  placeholder={text(
                    "أعد إدخال كلمة المرور الجديدة",
                    "Re-enter new password"
                  )}
                  className={fieldClass}
                  dir="ltr"
                  aria-describedby={
                    passwordError
                      ? "password-help password-error"
                      : "password-help"
                  }
                />
              </div>
              <Button
                type="submit"
                disabled={changePasswordMutation.isPending}
                className="counter-action-primary w-full min-h-12"
              >
                {changePasswordMutation.isPending ? (
                  <Loader2
                    className="w-4 h-4 me-2 animate-spin motion-reduce:animate-none"
                    aria-hidden="true"
                  />
                ) : (
                  <Lock className="w-4 h-4 me-2" aria-hidden="true" />
                )}
                {changePasswordMutation.isPending
                  ? text("جارٍ التغيير...", "Changing...")
                  : text("تغيير كلمة المرور", "Change password")}
              </Button>
            </fieldset>
            </form>
          </CounterPanel>
          <CounterPanel
            title={text("إعدادات الإشعارات", "Notification preferences")}
            className="xl:col-span-7 milon-v8-panel"
          >
            <NotificationPreferences onDirtyChange={setNotificationDirty} />
          </CounterPanel>
        </div>
      </CounterPage>
      <Dialog
        open={showResetDialog}
        onOpenChange={open => {
          if (!invoiceBusy) setShowResetDialog(open);
        }}
      >
        <DialogContent
          showCloseButton={false}
          dir={isRtl ? "rtl" : "ltr"}
          onEscapeKeyDown={e => {
            if (invoiceBusy) e.preventDefault();
          }}
          onInteractOutside={e => {
            if (invoiceBusy) e.preventDefault();
          }}
          onCloseAutoFocus={e => {
            e.preventDefault();
            resetTriggerRef.current?.focus();
          }}
        >
          <DialogHeader>
            <DialogTitle>
              {text("إعادة تعيين بيانات الفاتورة؟", "Reset invoice details?")}
            </DialogTitle>
            <DialogDescription>
              {text(
                "سيُحفظ اسم المتجر والشعار الافتراضيان وتُمسح معلومات الاتصال ورقم المحل، بدلاً من بيانات الفاتورة الحالية ومسودتها. لا تتغير كلمة المرور أو الإشعارات أو صلاحيات الموظفين.",
                "The default store names and logo will be saved, and contact details and store number cleared, replacing the current invoice details and draft. Password, notifications and staff permissions are not changed."
              )}
            </DialogDescription>
          </DialogHeader>
          {invoiceError && (
            <p role="alert" className="milon-v8-state milon-v8-status--danger">
              {invoiceError}
            </p>
          )}
          <DialogFooter className="milon-v8-dialog-footer">
            <Button
              variant="outline"
              onClick={() => setShowResetDialog(false)}
              disabled={invoiceBusy}
              className="min-h-12"
            >
              {text("إلغاء", "Cancel")}
            </Button>
            <Button
              onClick={handleReset}
              disabled={invoiceDisabled}
              className="counter-action-primary min-h-12"
            >
              {invoiceBusy
                ? text("جارٍ إعادة التعيين...", "Resetting...")
                : text("تأكيد إعادة تعيين الفاتورة", "Confirm invoice reset")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {showCropModal && cropImageSrc && (
        <ImageCropModal
          imageSrc={cropImageSrc}
          onCropComplete={handleCropComplete}
          onCancel={handleCropCancel}
          isUploading={isUploadingLogo}
        />
      )}
    </div>
  );
}
