import { formatDate } from "@/lib/formatDate";
/*
 * DESIGN: Milon - Apple-Inspired Elegant Theme
 * Clean edit sale form modal with refined styling
 */

import { useState, useEffect } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Save, X } from "lucide-react";
import { motion, AnimatePresence } from "framer-motion";
import type { SalesEntry, SalesFormData } from "@/types/sales";
import { toast } from "sonner";

interface EditSalesFormProps {
  entry: SalesEntry | null;
  onSave: (id: string, data: Partial<SalesFormData>) => void;
  isOpen: boolean;
  onClose: () => void;
}

const getTodayDate = () => new Date().toISOString().split("T")[0];

export function EditSalesForm({ entry, onSave, isOpen, onClose }: EditSalesFormProps) {
  const [formData, setFormData] = useState<SalesFormData>({
    sellerName: "",
    customerName: "",
    item: "",
    color: "",
    imei: "",
    saleDate: getTodayDate(),
    priceDinar: 0,
    priceUSD: 0,
  });

  useEffect(() => {
    if (entry) {
      setFormData({
        sellerName: entry.sellerName,
        customerName: entry.customerName,
        item: entry.item,
        color: entry.color,
        imei: entry.imei,
        saleDate: entry.saleDate || getTodayDate(),
        priceDinar: entry.priceDinar || 0,
        priceUSD: entry.priceUSD || 0,
      });
    }
  }, [entry]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!entry) return;
    if (!formData.sellerName || !formData.customerName || !formData.item) {
      toast.error("Please fill in all required fields");
      return;
    }
    onSave(entry.id, formData);
  };

  return (
    <AnimatePresence>
      {isOpen && entry && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.2 }}
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/30 backdrop-blur-sm"
          onClick={onClose}
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.96, y: 10 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 10 }}
            transition={{ duration: 0.25, ease: [0.25, 0.1, 0.25, 1] }}
            className="w-full max-w-xl max-h-[85vh] overflow-y-auto bg-card rounded-lg border border-border shadow-lg"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div className="flex items-center justify-between px-6 py-4 border-b border-border">
              <h2 className="text-[17px] font-semibold text-foreground tracking-tight">تعديل البيع</h2>
              <Button
                variant="ghost"
                size="icon"
                onClick={onClose}
                className="h-8 w-8 rounded-full text-muted-foreground hover:bg-background transition-colors"
              >
                <X className="h-4 w-4" strokeWidth={1.75} />
              </Button>
            </div>

            {/* Form */}
            <form onSubmit={handleSubmit} className="p-6">
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <Label className="text-[13px] font-medium text-foreground">Seller Name *</Label>
                  <Input
                    value={formData.sellerName}
                    onChange={(e) => setFormData({ ...formData, sellerName: e.target.value })}
                    placeholder="Enter seller name"
                    className="h-11 bg-background border-0 rounded-xl text-[15px] text-foreground placeholder:text-muted-foreground focus:ring-2 focus:ring-primary/30 transition-all"
                  />
                </div>

                <div className="space-y-1.5">
                  <Label className="text-[13px] font-medium text-foreground">Customer Name *</Label>
                  <Input
                    value={formData.customerName}
                    onChange={(e) => setFormData({ ...formData, customerName: e.target.value })}
                    placeholder="Enter customer name"
                    className="h-11 bg-background border-0 rounded-xl text-[15px] text-foreground placeholder:text-muted-foreground focus:ring-2 focus:ring-primary/30 transition-all"
                  />
                </div>

                <div className="space-y-1.5">
                  <Label className="text-[13px] font-medium text-foreground">Item *</Label>
                  <Input
                    value={formData.item}
                    onChange={(e) => setFormData({ ...formData, item: e.target.value })}
                    placeholder="e.g., iPhone 15 Pro"
                    className="h-11 bg-background border-0 rounded-xl text-[15px] text-foreground placeholder:text-muted-foreground focus:ring-2 focus:ring-primary/30 transition-all"
                  />
                </div>

                <div className="space-y-1.5">
                  <Label className="text-[13px] font-medium text-foreground">Color</Label>
                  <Input
                    value={formData.color}
                    onChange={(e) => setFormData({ ...formData, color: e.target.value })}
                    placeholder="e.g., Space Black"
                    className="h-11 bg-background border-0 rounded-xl text-[15px] text-foreground placeholder:text-muted-foreground focus:ring-2 focus:ring-primary/30 transition-all"
                  />
                </div>

                <div className="space-y-1.5">
                  <Label className="text-[13px] font-medium text-foreground">IMEI</Label>
                  <Input
                    value={formData.imei}
                    onChange={(e) => setFormData({ ...formData, imei: e.target.value })}
                    placeholder="Enter IMEI number"
                    className="h-11 bg-background border-0 rounded-xl text-[15px] text-foreground placeholder:text-muted-foreground focus:ring-2 focus:ring-primary/30 transition-all font-mono"
                  />
                </div>

                <div className="space-y-1.5">
                  <Label className="text-[13px] font-medium text-foreground">Sale Date</Label>
                  <Input
                    type="date"
                    value={formData.saleDate}
                    onChange={(e) => setFormData({ ...formData, saleDate: e.target.value })}
                    className="h-11 bg-background border-0 rounded-xl text-[15px] text-foreground focus:ring-2 focus:ring-primary/30 transition-all"
                  />
                </div>

                <div className="space-y-1.5">
                  <Label className="text-[13px] font-medium text-foreground">Price (Dinar)</Label>
                  <Input
                    type="number"
                    value={formData.priceDinar || ""}
                    onChange={(e) => setFormData({ ...formData, priceDinar: parseFloat(e.target.value) || 0 })}
                    placeholder="0"
                    className="h-11 bg-background border-0 rounded-xl text-[15px] text-foreground placeholder:text-muted-foreground focus:ring-2 focus:ring-primary/30 transition-all"
                  />
                </div>

                <div className="space-y-1.5">
                  <Label className="text-[13px] font-medium text-foreground">Price (USD)</Label>
                  <Input
                    type="number"
                    step="0.01"
                    value={formData.priceUSD || ""}
                    onChange={(e) => setFormData({ ...formData, priceUSD: parseFloat(e.target.value) || 0 })}
                    placeholder="0.00"
                    className="h-11 bg-background border-0 rounded-xl text-[15px] text-foreground placeholder:text-muted-foreground focus:ring-2 focus:ring-primary/30 transition-all"
                  />
                </div>
              </div>

              {/* Footer */}
              <div className="flex justify-end gap-3 mt-6 pt-4 border-t border-border">
                <Button
                  type="button"
                  variant="ghost"
                  onClick={onClose}
                  className="px-5 h-10 text-[15px] font-medium text-foreground hover:bg-background rounded-xl transition-colors"
                >
                  إلغاء
                </Button>
                <Button
                  type="submit"
                  className="px-5 h-10 text-[15px] font-medium btn-primary rounded-lg shadow-sm transition-all hover:shadow-md active:scale-[0.98]"
                >
                  <Save className="w-4 h-4 mr-1.5" strokeWidth={2} />
                  حفظ التغييرات
                </Button>
              </div>
            </form>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
