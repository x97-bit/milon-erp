import { Spinner } from "@/components/ui/spinner";
import { useDisplayCopy } from "@/lib/displayCopy";
import { useState, useRef } from "react";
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
  const [uploading, setUploading] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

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

  const handleRemove = () => {
    onChange(null);
  };

  return (
    <div className={`relative ${className}`}>
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        onChange={handleFileSelect}
        className="hidden"
      />

      {value ? (
        <div className="relative group">
          <img
            src={value}
            alt="Product"
            className="w-full h-32 object-cover rounded-lg border border-white/10"
          />
          <div className="absolute inset-0 bg-black/50 opacity-0 group-hover:opacity-100 transition-opacity rounded-lg flex items-center justify-center gap-2">
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="text-muted-foreground hover:bg-accent"
              onClick={() => fileInputRef.current?.click()}
            >
              <Camera className="w-4 h-4" />
            </Button>
            <Button aria-label={uiCopy("إزالة الصورة")}
              type="button"
              size="sm"
              variant="ghost"
              className="text-red-400 hover:bg-red-500/20"
              onClick={handleRemove}
            >
              <X className="w-4 h-4" />
            </Button>
          </div>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          disabled={uploading}
          className="w-full h-32 border-2 border-dashed border-white/20 rounded-lg flex flex-col items-center justify-center gap-2 hover:border-primary/50 hover:bg-primary/5 transition-all cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {uploading ? (
            <>
              <Spinner className="w-6 h-6" />
              <span className="text-xs text-muted-foreground">{uiCopy("جاري الرفع...")}</span>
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
