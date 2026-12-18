/**
 * Image Crop Modal - Allows users to crop images to a square aspect ratio
 * Used for logo upload to ensure consistent display across the site
 * Auto-compresses output to ensure it's always under 2MB
 */

import { useState, useRef, useCallback } from "react";
import ReactCrop, {
  type Crop,
  centerCrop,
  makeAspectCrop,
} from "react-image-crop";
import "react-image-crop/dist/ReactCrop.css";
import { Button } from "@/components/ui/button";
import { Crop as CropIcon, X, Check, RotateCcw, Loader2 } from "lucide-react";
import { toast } from "sonner";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";

interface ImageCropModalProps {
  imageSrc: string;
  onCropComplete: (croppedBlob: Blob) => void;
  onCancel: () => void;
  isUploading?: boolean;
}

function centerAspectCrop(
  mediaWidth: number,
  mediaHeight: number,
  aspect: number
): Crop {
  return centerCrop(
    makeAspectCrop(
      {
        unit: "%",
        width: 90,
      },
      aspect,
      mediaWidth,
      mediaHeight
    ),
    mediaWidth,
    mediaHeight
  );
}

/**
 * Compresses a canvas to a blob that is under maxSizeBytes.
 * Tries JPEG with decreasing quality, then reduces canvas size if needed.
 */
async function compressCanvasToBlob(
  canvas: HTMLCanvasElement,
  maxSizeBytes: number = 1.8 * 1024 * 1024 // 1.8MB to have safety margin
): Promise<Blob> {
  // First try PNG at full quality
  let blob = await canvasToBlob(canvas, "image/png", 1.0);
  if (blob.size <= maxSizeBytes) return blob;

  // Try JPEG with decreasing quality
  const qualities = [0.92, 0.85, 0.75, 0.65, 0.5, 0.4, 0.3, 0.2];
  for (const quality of qualities) {
    blob = await canvasToBlob(canvas, "image/jpeg", quality);
    if (blob.size <= maxSizeBytes) return blob;
  }

  // If still too large, reduce canvas size and try again
  let currentSize = canvas.width;
  while (currentSize > 64) {
    currentSize = Math.floor(currentSize * 0.7);
    const smallCanvas = document.createElement("canvas");
    smallCanvas.width = currentSize;
    smallCanvas.height = currentSize;
    const ctx = smallCanvas.getContext("2d")!;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(canvas, 0, 0, currentSize, currentSize);

    blob = await canvasToBlob(smallCanvas, "image/jpeg", 0.7);
    if (blob.size <= maxSizeBytes) return blob;
  }

  // Fallback: return whatever we have
  return blob;
}

function canvasToBlob(
  canvas: HTMLCanvasElement,
  type: string,
  quality: number
): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      blob => {
        if (blob) resolve(blob);
        else reject(new Error("canvas.toBlob returned null"));
      },
      type,
      quality
    );
  });
}

export function ImageCropModal({
  imageSrc,
  onCropComplete,
  onCancel,
  isUploading,
}: ImageCropModalProps) {
  const { text, isRtl } = useWorkspaceLanguage();
  const [crop, setCrop] = useState<Crop>();
  const [isProcessing, setIsProcessing] = useState(false);
  const imgRef = useRef<HTMLImageElement>(null);
  const returnFocusRef = useRef(
    document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null
  );
  const processingRef = useRef(false);

  const onImageLoad = useCallback(
    (e: React.SyntheticEvent<HTMLImageElement>) => {
      const { width, height } = e.currentTarget;
      const initialCrop = centerAspectCrop(width, height, 1);
      setCrop(initialCrop);
    },
    []
  );

  const handleResetCrop = () => {
    if (imgRef.current) {
      const { width, height } = imgRef.current;
      setCrop(centerAspectCrop(width, height, 1));
    }
  };

  const handleConfirm = async () => {
    const image = imgRef.current;
    if (!image || !crop || processingRef.current || isUploading) {
      return;
    }

    processingRef.current = true;
    setIsProcessing(true);

    try {
      // Convert percentage crop to pixel values
      const pixelCrop = {
        x: crop.unit === "%" ? (crop.x / 100) * image.width : crop.x,
        y: crop.unit === "%" ? (crop.y / 100) * image.height : crop.y,
        width:
          crop.unit === "%" ? (crop.width / 100) * image.width : crop.width,
        height:
          crop.unit === "%" ? (crop.height / 100) * image.height : crop.height,
      };

      const canvas = document.createElement("canvas");
      const scaleX = image.naturalWidth / image.width;
      const scaleY = image.naturalHeight / image.height;

      // Output size: 512x512 for high quality logo
      const outputSize = 512;
      canvas.width = outputSize;
      canvas.height = outputSize;

      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("canvas 2d context unavailable");

      // Enable high quality rendering
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";

      ctx.drawImage(
        image,
        pixelCrop.x * scaleX,
        pixelCrop.y * scaleY,
        pixelCrop.width * scaleX,
        pixelCrop.height * scaleY,
        0,
        0,
        outputSize,
        outputSize
      );

      // Auto-compress to ensure under 2MB
      const blob = await compressCanvasToBlob(canvas);
      await onCropComplete(blob);
    } catch (error) {
      console.error("[Crop] Error:", error);
      toast.error(
        text(
          "تعذر تجهيز الصورة، جرّب صورة PNG أو JPG أخرى",
          "Could not prepare the image; try another PNG or JPG"
        )
      );
    } finally {
      processingRef.current = false;
      setIsProcessing(false);
    }
  };

  const isBusy = isUploading || isProcessing;

  return (
    <Dialog
      open
      onOpenChange={open => {
        if (!open && !isBusy) onCancel();
      }}
    >
      <DialogContent
        showCloseButton={false}
        dir={isRtl ? "rtl" : "ltr"}
        aria-busy={Boolean(isBusy)}
        className="flex flex-col gap-0 p-0 rounded-2xl max-h-[calc(100dvh-2rem)]"
        onEscapeKeyDown={event => {
          if (isBusy) event.preventDefault();
        }}
        onInteractOutside={event => event.preventDefault()}
        onCloseAutoFocus={event => {
          event.preventDefault();
          returnFocusRef.current?.focus();
        }}
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-[var(--milon-line)] shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <CropIcon className="w-5 h-5 shrink-0" aria-hidden="true" />
            <DialogTitle className="text-lg font-semibold">
              {text("اقتصاص الشعار", "Crop logo")}
            </DialogTitle>
          </div>
          <button
            type="button"
            aria-label={text("إلغاء القص", "Cancel cropping")}
            onClick={onCancel}
            disabled={isBusy}
            className="milon-v8-muted grid h-11 w-11 shrink-0 place-items-center rounded-xl hover:bg-[var(--milon-hover)] disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--milon-focus)]"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>

        {/* Crop Area */}
        <div className="milon-v8-dialog-body flex-1 overflow-auto p-4 min-h-0">
          <DialogDescription className="text-base mb-3">
            {text(
              "اسحب المربع لتحديد المنطقة المطلوبة. سيتم ضغط الصورة تلقائياً. التأكيد يحفظ الشعار وبيانات الفاتورة الحالية أيضاً.",
              "Drag the square to choose the area. The image is automatically compressed. Confirming also saves the logo and current invoice details."
            )}
          </DialogDescription>
          <div className="max-w-full flex justify-center">
            <ReactCrop
              crop={crop}
              onChange={c => setCrop(c)}
              aspect={1}
              circularCrop={false}
              disabled={Boolean(isBusy)}
              className="max-w-full [&_img]:max-h-[45dvh] [&_img]:max-w-full"
            >
              <img
                ref={imgRef}
                src={imageSrc}
                alt={text("صورة للاقتصاص", "Image to crop")}
                onLoad={onImageLoad}
                onError={() =>
                  toast.error(
                    text(
                      "تعذر فتح هذه الصورة، استخدم PNG أو JPG أو WEBP",
                      "Could not open this image; use PNG, JPG or WEBP"
                    )
                  )
                }
                className="max-w-full max-h-[45dvh] object-contain"
              />
            </ReactCrop>
          </div>
        </div>

        {/* Actions */}
        <div className="milon-v8-dialog-footer flex flex-wrap items-center justify-between px-4 py-3 border-t border-[var(--milon-line)] gap-2 shrink-0 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
          <Button
            variant="ghost"
            onClick={handleResetCrop}
            className="min-h-12 milon-v8-muted"
            disabled={isBusy}
          >
            <RotateCcw className="w-4 h-4 me-1.5" aria-hidden="true" />
            {text("إعادة ضبط", "Reset crop")}
          </Button>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="ghost"
              onClick={onCancel}
              className="min-h-12 milon-v8-muted"
              disabled={isBusy}
            >
              {text("إلغاء", "Cancel")}
            </Button>
            <Button
              onClick={handleConfirm}
              disabled={!crop || isBusy}
              className="counter-action-primary min-h-12 px-4"
            >
              {isBusy ? (
                <>
                  <Loader2
                    className="w-4 h-4 me-1.5 animate-spin motion-reduce:animate-none"
                    aria-hidden="true"
                  />
                  {text("جارٍ المعالجة والحفظ...", "Processing and saving...")}
                </>
              ) : (
                <>
                  <Check className="w-4 h-4 me-1.5" aria-hidden="true" />
                  {text("تأكيد واستخدام", "Confirm and use")}
                </>
              )}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
