/*
 * DESIGN: Milon - Apple-Inspired Elegant Theme
 * Modal for editing individual items within a sale
 */

import { useState, useEffect } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import type { SaleItem } from "@/types/sales";
import { motion } from "framer-motion";
import { Package, X } from "lucide-react";

interface ItemEditModalProps {
  isOpen: boolean;
  onClose: () => void;
  item: SaleItem | null;
  onSave: (itemData: Partial<SaleItem>) => void;
}

export function ItemEditModal({ isOpen, onClose, item, onSave }: ItemEditModalProps) {
  const [formData, setFormData] = useState<Partial<SaleItem>>({
    model: "",
    color: "",
    imei: "",
    priceDinar: 0,
  });

  // Update form when item changes
  useEffect(() => {
    if (item) {
      setFormData({
        model: item.model,
        color: item.color,
        imei: item.imei,
        priceDinar: item.priceDinar,
      });
    }
  }, [item]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSave(formData);
    onClose();
  };

  const handleChange = (field: keyof SaleItem, value: string | number) => {
    setFormData((prev) => ({ ...prev, [field]: value }));
  };

  return (
    <Dialog open={isOpen} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="bg-card border border-border rounded-lg shadow-lg max-w-md max-h-[85vh] overflow-y-auto p-0">
        <motion.div
          initial={{ opacity: 0, scale: 0.95 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={{ duration: 0.2 }}
        >
          {/* Header */}
          <div className="px-6 pt-6 pb-4 border-b border-border">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-primary/10 flex items-center justify-center">
                  <Package className="w-5 h-5 text-primary" strokeWidth={1.75} />
                </div>
                <div>
                  <DialogTitle className="text-[17px] font-semibold text-foreground">
                    تعديل الجهاز
                  </DialogTitle>
                  <p className="text-[13px] text-muted-foreground">تحديث بيانات الجهاز</p>
                </div>
              </div>
              <Button
                variant="ghost"
                size="icon"
                onClick={onClose}
                className="h-8 w-8 rounded-full hover:bg-background text-muted-foreground"
              >
                <X className="h-4 w-4" />
              </Button>
            </div>
          </div>

          {/* Form */}
          <form onSubmit={handleSubmit}>
            <div className="px-6 py-5 space-y-4">
              {/* Model */}
              <div className="space-y-2">
                <Label className="text-[13px] font-medium text-foreground">
                  الموديل
                </Label>
                <Input
                  value={formData.model || ""}
                  onChange={(e) => handleChange("model", e.target.value)}
                  placeholder="مثال: iPhone 15 Pro Max"
                  className="h-11 bg-background border-0 rounded-xl text-[15px] text-foreground placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-[#0071e3]"
                />
              </div>

              {/* Color */}
              <div className="space-y-2">
                <Label className="text-[13px] font-medium text-foreground">
                  اللون
                </Label>
                <Input
                  value={formData.color || ""}
                  onChange={(e) => handleChange("color", e.target.value)}
                  placeholder="مثال: أسود، أبيض، ذهبي"
                  className="h-11 bg-background border-0 rounded-xl text-[15px] text-foreground placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-[#0071e3]"
                />
              </div>

              {/* IMEI */}
              <div className="space-y-2">
                <Label className="text-[13px] font-medium text-foreground">
                  رقم IMEI
                </Label>
                <Input
                  value={formData.imei || ""}
                  onChange={(e) => handleChange("imei", e.target.value)}
                  placeholder="رقم IMEI مكون من 15 رقم"
                  className="h-11 bg-background border-0 rounded-xl text-[15px] text-foreground placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-[#0071e3] font-mono"
                />
              </div>

              {/* Price */}
              <div className="space-y-2">
                <Label className="text-[13px] font-medium text-foreground">
                  سعر البيع (دينار)
                </Label>
                <Input
                  type="number"
                  value={formData.priceDinar || ""}
                  onChange={(e) => handleChange("priceDinar", Number(e.target.value))}
                  placeholder="0"
                  className="h-11 bg-background border-0 rounded-xl text-[15px] text-amber-500 placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-[#0071e3]"
                />
              </div>
            </div>

            {/* Footer */}
            <DialogFooter className="px-6 py-4 border-t border-border bg-muted">
              <div className="flex gap-3 w-full">
                <Button
                  type="button"
                  variant="outline"
                  onClick={onClose}
                  className="flex-1 h-11 bg-background hover:bg-muted text-foreground border-0 rounded-xl text-[15px] font-medium"
                >
                  إلغاء
                </Button>
                <Button
                  type="submit"
                  className="flex-1 h-11 bg-primary hover:bg-primary text-white border-0 rounded-xl text-[15px] font-medium"
                >
                  حفظ التغييرات
                </Button>
              </div>
            </DialogFooter>
          </form>
        </motion.div>
      </DialogContent>
    </Dialog>
  );
}
