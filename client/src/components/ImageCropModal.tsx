/**
 * Image Crop Modal - Allows users to crop images to a square aspect ratio
 * Used for logo upload to ensure consistent display across the site
 * Auto-compresses output to ensure it's always under 2MB
 */

import { useState, useRef, useCallback } from "react";
import ReactCrop, { type Crop, centerCrop, makeAspectCrop } from "react-image-crop";
import "react-image-crop/dist/ReactCrop.css";
import { Button } from "@/components/ui/button";
import { Crop as CropIcon, X, Check, RotateCcw, Loader2 } from "lucide-react";

interface ImageCropModalProps {
  imageSrc: string;
  onCropComplete: (croppedBlob: Blob) => void;
  onCancel: () => void;
  isUploading?: boolean;
}

function centerAspectCrop(mediaWidth: number, mediaHeight: number, aspect: number): Crop {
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

function canvasToBlob(canvas: HTMLCanvasElement, type: string, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error("canvas.toBlob returned null"));
      },
      type,
      quality
    );
  });
}

export function ImageCropModal({ imageSrc, onCropComplete, onCancel, isUploading }: ImageCropModalProps) {
  const [crop, setCrop] = useState<Crop>();
  const [isProcessing, setIsProcessing] = useState(false);
  const imgRef = useRef<HTMLImageElement>(null);

  const onImageLoad = useCallback((e: React.SyntheticEvent<HTMLImageElement>) => {
    const { width, height } = e.currentTarget;
    const initialCrop = centerAspectCrop(width, height, 1);
    setCrop(initialCrop);
  }, []);

  const handleResetCrop = () => {
    if (imgRef.current) {
      const { width, height } = imgRef.current;
      setCrop(centerAspectCrop(width, height, 1));
    }
  };

  const handleConfirm = async () => {
    const image = imgRef.current;
    if (!image || !crop) {
      return;
    }

    setIsProcessing(true);

    try {
      // Convert percentage crop to pixel values
      const pixelCrop = {
        x: crop.unit === "%" ? (crop.x / 100) * image.width : crop.x,
        y: crop.unit === "%" ? (crop.y / 100) * image.height : crop.y,
        width: crop.unit === "%" ? (crop.width / 100) * image.width : crop.width,
        height: crop.unit === "%" ? (crop.height / 100) * image.height : crop.height,
      };

      const canvas = document.createElement("canvas");
      const scaleX = image.naturalWidth / image.width;
      const scaleY = image.naturalHeight / image.height;

      // Output size: 512x512 for high quality logo
      const outputSize = 512;
      canvas.width = outputSize;
      canvas.height = outputSize;

      const ctx = canvas.getContext("2d");
      if (!ctx) return;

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
      onCropComplete(blob);
    } catch (error) {
      console.error("[Crop] Error:", error);
    } finally {
      setIsProcessing(false);
    }
  };

  const isBusy = isUploading || isProcessing;

  return (
    <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
      <div className="bg-card rounded-2xl shadow-2xl border border-border max-w-lg w-full max-h-[90vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-border">
          <div className="flex items-center gap-2">
            <CropIcon className="w-5 h-5 text-primary" />
            <h3 className="text-base font-semibold text-foreground">اقتصاص الشعار</h3>
          </div>
          <button
            onClick={onCancel}
            disabled={isBusy}
            className="text-muted-foreground hover:text-foreground transition-colors p-1 rounded-lg hover:bg-accent disabled:opacity-50"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Crop Area */}
        <div className="flex-1 overflow-auto p-5 flex items-center justify-center min-h-0">
          <div className="max-w-full max-h-[50vh]">
            <ReactCrop
              crop={crop}
              onChange={(c) => setCrop(c)}
              aspect={1}
              circularCrop={false}
              className="max-w-full max-h-[50vh] [&_img]:max-h-[50vh] [&_img]:max-w-full"
            >
              <img
                ref={imgRef}
                src={imageSrc}
                alt="صورة للاقتصاص"
                onLoad={onImageLoad}
                className="max-w-full max-h-[50vh] object-contain"
              />
            </ReactCrop>
          </div>
        </div>

        {/* Helper text */}
        <div className="px-5 pb-2">
          <p className="text-xs text-muted-foreground text-center">
            اسحب المربع لتحديد المنطقة المطلوبة • سيتم ضغط الصورة تلقائياً
          </p>
        </div>

        {/* Actions */}
        <div className="flex items-center justify-between px-5 py-4 border-t border-border gap-3">
          <Button
            variant="ghost"
            size="sm"
            onClick={handleResetCrop}
            className="text-muted-foreground hover:text-foreground hover:bg-accent"
            disabled={isBusy}
          >
            <RotateCcw className="w-4 h-4 ml-1.5" />
            إعادة ضبط
          </Button>

          <div className="flex items-center gap-2">
            <Button
              variant="ghost"
              size="sm"
              onClick={onCancel}
              className="text-muted-foreground hover:text-foreground hover:bg-accent"
              disabled={isBusy}
            >
              إلغاء
            </Button>
            <Button
              size="sm"
              onClick={handleConfirm}
              disabled={!crop || isBusy}
              className="bg-primary hover:bg-primary/90 text-primary-foreground px-4"
            >
              {isBusy ? (
                <>
                  <Loader2 className="w-4 h-4 ml-1.5 animate-spin" />
                  جاري المعالجة...
                </>
              ) : (
                <>
                  <Check className="w-4 h-4 ml-1.5" />
                  تأكيد واستخدام
                </>
              )}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
