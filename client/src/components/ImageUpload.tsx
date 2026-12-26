import { Spinner } from "@/components/ui/spinner";
import { useDisplayCopy, useDisplayLocale } from "@/lib/displayCopy";
import { useState, useRef, useEffect } from "react";
import { Camera, Upload, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";
import { imageUploadMessage, MAX_UPLOAD_FILE_BYTES, uploadImage } from "@/lib/uploadImage";

interface ImageUploadProps {
  value?: string | null;
  onChange: (url: string | null) => void;
  className?: string;
}

export function ImageUpload({ value, onChange, className = "" }: ImageUploadProps) {
  const uiCopy = useDisplayCopy();
  const locale = useDisplayLocale();
  const changeLabel = locale === "en" ? "Change image" : locale === "ckb" ? "گۆڕینی وێنە" : "تغيير الصورة";
  const removeLabel = locale === "en" ? "Remove image" : uiCopy("إزالة الصورة");
  const uploadingLabel = locale === "en" ? "Uploading…" : uiCopy("جاري الرفع...");
  const [uploading, setUploading] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const uploadButtonRef = useRef<HTMLButtonElement>(null);
  const restoreFocusAfterRemove = useRef(false);
  useEffect(() => {
    if (!value && restoreFocusAfterRemove.current) {
      restoreFocusAfterRemove.current = false;
      uploadButtonRef.current?.focus({ preventScroll: true });
    }
  }, [value]);

  const handleFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    // Validate file type
    if (!file.type.startsWith("image/")) {
      toast.error(uiCopy("يرجى اختيار ملف صورة فقط"));
      return;
    }

    // The server limit applies to the base64 body, so the raw file must stay under ~3.5MB.
    if (file.size > MAX_UPLOAD_FILE_BYTES) {
      toast.error(uiCopy("حجم الصورة يجب أن لا يتجاوز 3.5 ميجابايت"));
      return;
    }

    setUploading(true);
    try {
      const { url } = await uploadImage(file, file.name);
      onChange(url);
      toast.success(uiCopy("تم رفع الصورة بنجاح"));
    } catch (error) {
      console.error("Upload error:", error);
      toast.error(imageUploadMessage(error));
    } finally {
      setUploading(false);
      // Reset input
      if (fileInputRef.current) {
        fileInputRef.current.value = "";
      }
    }
  };

  const handleRemove = (event: React.MouseEvent<HTMLButtonElement>) => {
    restoreFocusAfterRemove.current = document.activeElement === event.currentTarget;
    onChange(null);
  };

  return (
    <div className={`relative ${className}`} aria-busy={uploading}>
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        onChange={handleFileSelect}
        disabled={uploading}
        className="hidden"
      />

      {value ? (
        <div className="space-y-2">
          <img
            src={value}
            alt={locale === "en" ? "Product image" : uiCopy("صورة المنتج")}
            className="w-full h-32 object-cover rounded-lg border border-white/10"
          />
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              aria-label={changeLabel}
              disabled={uploading}
              className="min-h-11 gap-2"
              onClick={() => fileInputRef.current?.click()}
            >
              <Camera aria-hidden="true" className="w-4 h-4" />
              {changeLabel}
            </Button>
            <Button aria-label={removeLabel}
              type="button"
              size="sm"
              variant="ghost"
              disabled={uploading}
              className="min-h-11 gap-2 text-red-400 hover:bg-red-500/20"
              onClick={handleRemove}
            >
              <X aria-hidden="true" className="w-4 h-4" />
              {removeLabel}
            </Button>
          </div>
          {uploading && <p role="status" className="text-xs text-muted-foreground">{uploadingLabel}</p>}
        </div>
      ) : (
        <button
          ref={uploadButtonRef}
          type="button"
          onClick={() => fileInputRef.current?.click()}
          disabled={uploading}
          className="w-full h-32 border-2 border-dashed border-white/20 rounded-lg flex flex-col items-center justify-center gap-2 hover:border-primary/50 hover:bg-primary/5 transition-all cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {uploading ? (
            <>
              <Spinner className="w-6 h-6" />
              <span role="status" className="text-xs text-muted-foreground">{uploadingLabel}</span>
            </>
          ) : (
            <>
              <Upload className="w-6 h-6 text-muted-foreground" />
              <span className="text-xs text-muted-foreground">{uiCopy("اضغط لرفع صورة المنتج")}</span>
            </>
          )}
        </button>
      )}
    </div>
  );
}
