/*
 * DESIGN: Milon - Apple-Inspired Elegant Theme
 * Settings page for customizing business info on invoices
 */

import { useState, useRef, useEffect } from "react";
import { ImageCropModal } from "@/components/ImageCropModal";
import { motion } from "framer-motion";
import {
  Building2,
  Phone,
  Mail,
  Globe,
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
import { useBusinessSettings, BusinessSettings } from "@/hooks/useBusinessSettings";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { NotificationPreferences } from "@/components/NotificationPreferences";

export default function Settings() {
  const { settings, saveSettings, resetSettings, isLoaded, isSaving } = useBusinessSettings();
  const [formData, setFormData] = useState<BusinessSettings>(settings);
  const [logoPreview, setLogoPreview] = useState<string>(settings.logoUrl);
  const [hasChanges, setHasChanges] = useState(false);
  const [isUploadingLogo, setIsUploadingLogo] = useState(false);
  const [cropImageSrc, setCropImageSrc] = useState<string | null>(null);
  const [showCropModal, setShowCropModal] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Password change state
  const [passwordData, setPasswordData] = useState({
    currentPassword: "",
    newPassword: "",
    confirmPassword: "",
  });
  const [showCurrentPassword, setShowCurrentPassword] = useState(false);
  const [showNewPassword, setShowNewPassword] = useState(false);

  const changePasswordMutation = trpc.users.changePassword.useMutation({
    onSuccess: (data) => {
      if (data.success) {
        toast.success("تم تغيير كلمة المرور بنجاح");
        setPasswordData({ currentPassword: "", newPassword: "", confirmPassword: "" });
      } else {
        toast.error(data.message || "فشل تغيير كلمة المرور");
      }
    },
    onError: () => {
      toast.error("حدث خطأ أثناء تغيير كلمة المرور");
    },
  });

  const handleChangePassword = () => {
    if (!passwordData.currentPassword || !passwordData.newPassword || !passwordData.confirmPassword) {
      toast.error("يرجى ملء جميع الحقول");
      return;
    }
    if (passwordData.newPassword !== passwordData.confirmPassword) {
      toast.error("كلمة المرور الجديدة غير متطابقة");
      return;
    }
    if (passwordData.newPassword.length < 4) {
      toast.error("كلمة المرور يجب أن تكون 4 أحرف على الأقل");
      return;
    }
    changePasswordMutation.mutate({
      currentPassword: passwordData.currentPassword,
      newPassword: passwordData.newPassword,
    });
  };

  // Update form when settings load
  useEffect(() => {
    if (isLoaded) {
      setFormData(settings);
      setLogoPreview(settings.logoUrl);
    }
  }, [isLoaded, settings]);

  const handleChange = (field: keyof BusinessSettings, value: string) => {
    setFormData((prev) => ({ ...prev, [field]: value }));
    setHasChanges(true);
  };

  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    // Validate file type
    if (!file.type.startsWith("image/")) {
      toast.error("يرجى اختيار ملف صورة فقط");
      return;
    }

    // No file size limit - the crop modal will auto-compress to under 2MB

    // Read file and open crop modal
    const reader = new FileReader();
    reader.onload = () => {
      setCropImageSrc(reader.result as string);
      setShowCropModal(true);
    };
    reader.readAsDataURL(file);

    // Reset input so same file can be re-selected
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  };

  const handleCropComplete = async (croppedBlob: Blob) => {
    setIsUploadingLogo(true);
    try {
      // Convert blob to base64
      const base64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
          const result = reader.result as string;
          const base64Data = result.split(",")[1];
          resolve(base64Data);
        };
        reader.onerror = reject;
        reader.readAsDataURL(croppedBlob);
      });

      // Determine file extension based on blob type
      const isJpeg = croppedBlob.type === "image/jpeg";
      const ext = isJpeg ? "jpg" : "png";
      const mime = isJpeg ? "image/jpeg" : "image/png";

      // Upload to server (S3 storage)
      const response = await fetch("/api/upload-image", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          base64,
          filename: `store-logo-${Date.now()}.${ext}`,
          contentType: mime,
        }),
      });

      if (!response.ok) {
        throw new Error("Upload failed");
      }

      const { url } = await response.json();
      
      // Update preview and form data with the S3 URL
      setLogoPreview(url);
      const updatedFormData = { ...formData, logoUrl: url };
      setFormData(updatedFormData);
      setShowCropModal(false);
      setCropImageSrc(null);
      
      // Auto-save to database immediately after upload
      const success = await saveSettings(updatedFormData);
      if (success) {
        toast.success("تم رفع وحفظ الشعار بنجاح");
        setHasChanges(false);
      } else {
        toast.error("تم رفع الشعار لكن فشل الحفظ، اضغط حفظ التغييرات");
        setHasChanges(true);
      }
    } catch (error) {
      console.error("Logo upload error:", error);
      toast.error("فشل رفع الشعار، يرجى المحاولة مرة أخرى");
    } finally {
      setIsUploadingLogo(false);
    }
  };

  const handleCropCancel = () => {
    setShowCropModal(false);
    setCropImageSrc(null);
  };

  const handleRemoveLogo = () => {
    setLogoPreview("/manus-storage/logo_option_2_7b12dd74.png");
    setFormData((prev) => ({ ...prev, logoUrl: "/manus-storage/logo_option_2_7b12dd74.png" }));
    setHasChanges(true);
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  };

  const handleSave = async () => {
    const success = await saveSettings(formData);
    if (success) {
      toast.success("تم حفظ الإعدادات بنجاح");
      setHasChanges(false);
    } else {
      toast.error("فشل في حفظ الإعدادات");
    }
  };

  const handleReset = async () => {
    await resetSettings();
    setFormData({
      storeNameArabic: "متجر ميلون",
      storeNameEnglish: "Milon Store",
      businessName: "Milon",
      tagline: "Track your phone sales",
      address: "",
      phone: "",
      email: "",
      website: "",
      logoUrl: "/manus-storage/logo_option_2_7b12dd74.png",
      storeNumber: "",
    });
    setLogoPreview("/manus-storage/logo_option_2_7b12dd74.png");
    setHasChanges(false);
    toast.success("تم إعادة تعيين الإعدادات");
  };

  return (
    <>
    <>
      {/* Page Header */}
      <div className="page-header flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="page-title">الإعدادات</h1>
          <p className="page-subtitle">تخصيص بيانات الفاتورة والمتجر</p>
        </div>
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            onClick={handleReset}
            size="sm"
            disabled={isSaving}
          >
            <RotateCcw className="w-4 h-4 ml-1.5" />
            إعادة تعيين
          </Button>
          <Button
            onClick={handleSave}
            disabled={!hasChanges || isSaving}
            className="btn-primary"
          >
            <Save className="w-4 h-4 ml-1.5" />
            {isSaving ? "جاري الحفظ..." : "حفظ التغييرات"}
          </Button>
        </div>
      </div>

      <div>
        <div className="max-w-3xl mx-auto">
          {/* Store Names Section - Arabic & English */}
          <div className="unified-card p-5 mb-4">
            <div className="flex items-center gap-3 mb-5">
              <div className="w-10 h-10 bg-sky-400/10 rounded-xl flex items-center justify-center">
                <Languages className="w-5 h-5 text-sky-400" strokeWidth={1.75} />
              </div>
              <div>
                <h2 className="text-[15px] font-semibold text-foreground">اسم المتجر في الفاتورة</h2>
                <p className="text-[13px] text-muted-foreground">سيظهر الاسمان في رأس الفاتورة</p>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <Label htmlFor="storeNameArabic" className="text-[13px] font-medium text-foreground">
                  اسم المتجر (عربي) 🇮🇶
                </Label>
                <Input
                  id="storeNameArabic"
                  value={formData.storeNameArabic}
                  onChange={(e) => handleChange("storeNameArabic", e.target.value)}
                  placeholder="مثال: متجر ميلون"
                  dir="rtl"
                  className="h-11 bg-background border-0 rounded-xl text-[15px] text-foreground placeholder:text-muted-foreground focus:bg-secondary focus:ring-2 focus:ring-primary/30 transition-all"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="storeNameEnglish" className="text-[13px] font-medium text-foreground">
                  اسم المتجر (إنجليزي) 🇬🇧
                </Label>
                <Input
                  id="storeNameEnglish"
                  value={formData.storeNameEnglish}
                  onChange={(e) => handleChange("storeNameEnglish", e.target.value)}
                  placeholder="Example: Milon Store"
                  dir="ltr"
                  className="h-11 bg-background border-0 rounded-xl text-[15px] text-foreground placeholder:text-muted-foreground focus:bg-secondary focus:ring-2 focus:ring-primary/30 transition-all"
                />
              </div>
            </div>
          </div>

          {/* Business Logo Section */}
          <div className="unified-card p-5 mb-4">
            <div className="flex items-center gap-3 mb-5">
              <div className="w-10 h-10 bg-primary/50/10 rounded-xl flex items-center justify-center">
                <Image className="w-5 h-5 text-purple-500" strokeWidth={1.75} />
              </div>
              <div>
                <h2 className="text-[15px] font-semibold text-foreground">شعار المتجر</h2>
                <p className="text-[13px] text-muted-foreground">سيظهر الشعار في الفاتورة</p>
              </div>
            </div>

            <div className="flex items-center gap-6">
              <div className="w-28 h-28 bg-background rounded-2xl border-2 border-dashed border-border flex items-center justify-center overflow-hidden">
                {logoPreview ? (
                  <img
                    src={logoPreview}
                    alt="شعار المتجر"
                    className="w-full h-full object-contain"
                  />
                ) : (
                  <div className="text-center">
                    <Image className="w-7 h-7 text-muted-foreground mx-auto mb-1.5" strokeWidth={1.5} />
                    <span className="text-[11px] text-muted-foreground">لا يوجد شعار</span>
                  </div>
                )}
              </div>
              <div className="flex-1">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  onChange={handleFileSelect}
                  className="hidden"
                  id="logo-upload"
                />
                <div className="flex gap-3">
                  <Button
                    variant="ghost"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={isUploadingLogo}
                    className="h-10 px-4 text-[15px] font-medium text-primary bg-primary/8 hover:bg-primary/15 rounded-xl transition-colors"
                  >
                    {isUploadingLogo ? (
                      <>
                        <Loader2 className="w-4 h-4 ml-2 animate-spin" />
                        جاري الرفع...
                      </>
                    ) : (
                      "رفع شعار"
                    )}
                  </Button>
                  {logoPreview && logoPreview !== "/manus-storage/logo_option_2_7b12dd74.png" && (
                    <Button
                      variant="ghost"
                      onClick={handleRemoveLogo}
                      className="h-10 px-4 text-[15px] font-medium text-destructive hover:bg-destructive/10 rounded-xl transition-colors"
                    >
                      إزالة
                    </Button>
                  )}
                </div>
                <p className="text-[12px] text-muted-foreground mt-2">
                  يُفضل: صورة مربعة، PNG أو JPG • يتم الضغط تلقائياً
                </p>
              </div>
            </div>
          </div>

          {/* Contact Details Section */}
          <div className="unified-card p-5 mb-4">
            <div className="flex items-center gap-3 mb-5">
              <div className="w-10 h-10 bg-primary/10 rounded-xl flex items-center justify-center">
                <Phone className="w-5 h-5 text-primary" strokeWidth={1.75} />
              </div>
              <div>
                <h2 className="text-[15px] font-semibold text-foreground">معلومات الاتصال</h2>
                <p className="text-[13px] text-muted-foreground">ستظهر في الفاتورة</p>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <Label htmlFor="phone" className="text-[13px] font-medium text-foreground">
                  رقم الهاتف
                </Label>
                <div className="relative">
                  <Phone className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                  <Input
                    id="phone"
                    value={formData.phone}
                    onChange={(e) => handleChange("phone", e.target.value)}
                    placeholder="07xxxxxxxxx"
                    dir="ltr"
                    className="h-11 pr-10 bg-background border-0 rounded-xl text-[15px] text-foreground placeholder:text-muted-foreground focus:bg-secondary focus:ring-2 focus:ring-primary/30 transition-all"
                  />
                </div>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="email" className="text-[13px] font-medium text-foreground">
                  البريد الإلكتروني
                </Label>
                <div className="relative">
                  <Mail className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                  <Input
                    id="email"
                    type="email"
                    value={formData.email}
                    onChange={(e) => handleChange("email", e.target.value)}
                    placeholder="example@email.com"
                    dir="ltr"
                    className="h-11 pr-10 bg-background border-0 rounded-xl text-[15px] text-foreground placeholder:text-muted-foreground focus:bg-secondary focus:ring-2 focus:ring-primary/30 transition-all"
                  />
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mt-4">
              <div className="space-y-1.5">
                <Label htmlFor="address" className="text-[13px] font-medium text-foreground">
                  العنوان
                </Label>
                <div className="relative">
                  <MapPin className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                  <Input
                    id="address"
                    value={formData.address}
                    onChange={(e) => handleChange("address", e.target.value)}
                    placeholder="عنوان المتجر"
                    className="h-11 pr-10 bg-background border-0 rounded-xl text-[15px] text-foreground placeholder:text-muted-foreground focus:bg-secondary focus:ring-2 focus:ring-primary/30 transition-all"
                  />
                </div>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="storeNumber" className="text-[13px] font-medium text-foreground">
                  رقم المحل
                </Label>
                <div className="relative">
                  <Hash className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                  <Input
                    id="storeNumber"
                    value={formData.storeNumber}
                    onChange={(e) => handleChange("storeNumber", e.target.value)}
                    placeholder="مثال: 123"
                    dir="ltr"
                    className="h-11 pr-10 bg-background border-0 rounded-xl text-[15px] text-foreground placeholder:text-muted-foreground focus:bg-secondary focus:ring-2 focus:ring-primary/30 transition-all"
                  />
                </div>
              </div>
            </div>
          </div>

          {/* Preview Section */}
          <div className="unified-card p-5 mb-4 bg-gradient-to-br from-card to-secondary"
          >
            <div className="flex items-center gap-3 mb-5">
              <div className="w-10 h-10 bg-accent rounded-xl flex items-center justify-center">
                <Building2 className="w-5 h-5 text-white" strokeWidth={1.75} />
              </div>
              <div>
                <h2 className="text-[15px] font-semibold text-foreground">معاينة رأس الفاتورة</h2>
                <p className="text-[13px] text-muted-foreground">هكذا سيظهر اسم متجرك في الفاتورة</p>
              </div>
            </div>

            <div className="flex items-center justify-center gap-6 py-4">
              {/* Logo Preview */}
              {logoPreview && (
                <img
                  src={logoPreview}
                  alt="شعار المتجر"
                  className="w-20 h-20 rounded-xl bg-accent p-2 object-contain"
                />
              )}
              
              {/* Names Preview */}
              <div className="text-center">
                <p className="text-2xl font-bold text-foreground mb-1">
                  {formData.storeNameArabic || "متجر ميلون"}
                </p>
                <p className="text-lg font-semibold text-foreground/80 tracking-wider uppercase">
                  {formData.storeNameEnglish || "Milon Store"}
                </p>
                {formData.phone && (
                  <p className="text-sm text-muted-foreground mt-2 direction-ltr">
                    📞 {formData.phone}
                  </p>
                )}
              </div>
            </div>
          </div>

          {/* Password Change Section */}
          <div className="unified-card p-5 mb-4">
            <div className="flex items-center gap-3 mb-5">
              <div className="w-10 h-10 bg-amber-400/10 rounded-xl flex items-center justify-center">
                <Lock className="w-5 h-5 text-amber-400" strokeWidth={1.75} />
              </div>
              <div>
                <h3 className="text-sm font-semibold text-foreground">تغيير كلمة المرور</h3>
                <p className="text-xs text-muted-foreground">تحديث كلمة مرور حسابك</p>
              </div>
            </div>

            <div className="grid gap-4">
              <div className="space-y-2">
                <Label className="text-muted-foreground text-xs">كلمة المرور الحالية</Label>
                <div className="relative">
                  <Input
                    type={showCurrentPassword ? "text" : "password"}
                    value={passwordData.currentPassword}
                    onChange={(e) => setPasswordData({ ...passwordData, currentPassword: e.target.value })}
                    placeholder="أدخل كلمة المرور الحالية"
                    className="bg-muted border-border text-foreground placeholder:text-muted-foreground rounded-xl pr-10"
                    dir="ltr"
                  />
                  <button
                    type="button"
                    onClick={() => setShowCurrentPassword(!showCurrentPassword)}
                    className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground transition-colors"
                  >
                    {showCurrentPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div className="space-y-2">
                <Label className="text-muted-foreground text-xs">كلمة المرور الجديدة</Label>
                <div className="relative">
                  <Input
                    type={showNewPassword ? "text" : "password"}
                    value={passwordData.newPassword}
                    onChange={(e) => setPasswordData({ ...passwordData, newPassword: e.target.value })}
                    placeholder="أدخل كلمة المرور الجديدة (4 أحرف على الأقل)"
                    className="bg-muted border-border text-foreground placeholder:text-muted-foreground rounded-xl pr-10"
                    dir="ltr"
                  />
                  <button
                    type="button"
                    onClick={() => setShowNewPassword(!showNewPassword)}
                    className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground transition-colors"
                  >
                    {showNewPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div className="space-y-2">
                <Label className="text-muted-foreground text-xs">تأكيد كلمة المرور الجديدة</Label>
                <Input
                  type="password"
                  value={passwordData.confirmPassword}
                  onChange={(e) => setPasswordData({ ...passwordData, confirmPassword: e.target.value })}
                  placeholder="أعد إدخال كلمة المرور الجديدة"
                  className="bg-muted border-border text-foreground placeholder:text-muted-foreground rounded-xl"
                  dir="ltr"
                />
              </div>

              <Button
                onClick={handleChangePassword}
                disabled={changePasswordMutation.isPending || !passwordData.currentPassword || !passwordData.newPassword || !passwordData.confirmPassword}
                className="w-full bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-600 hover:to-orange-600 text-white rounded-xl"
              >
                {changePasswordMutation.isPending ? (
                  <><Loader2 className="w-4 h-4 ml-2 animate-spin" />جاري التغيير...</>
                ) : (
                  <><Lock className="w-4 h-4 ml-2" />تغيير كلمة المرور</>
                )}
              </Button>
            </div>
          </div>

        </div>

        {/* Notification Preferences Section */}
        <div className="bg-white/80 dark:bg-gray-800/80 backdrop-blur-xl rounded-2xl p-6 shadow-[0_2px_20px_rgba(0,0,0,0.04)] border border-gray-200/50 dark:border-gray-700/50">
          <NotificationPreferences />
        </div>

      </div>
    </>

    {/* Image Crop Modal */}
    {showCropModal && cropImageSrc && (
      <ImageCropModal
        imageSrc={cropImageSrc}
        onCropComplete={handleCropComplete}
        onCancel={handleCropCancel}
        isUploading={isUploadingLogo}
      />
    )}
    </>
  );
}
