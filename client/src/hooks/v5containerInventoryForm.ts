import { useState } from "react";
import { businessDate } from "@shared/businessDate";
import type { InventoryItem } from "@/types/inventory";
import type { V4containerInventoryDraft } from "./v4containerInventorySubmission";

/** Draft ownership is independent of stock queries, submission and modal focus. */
export function inventoryDraft(includeDisplayDefaults = true): V4containerInventoryDraft {
  return {
    name: "", productType: "phone", supplierId: "", supplierName: "",
    model: "", modelNumber: "", modelType: "", storage: "", color: "", imei: "",
    purchaseDate: businessDate(), quantity: 1, minQuantity: 0,
    ...(includeDisplayDefaults ? { imageUrl: "", salePriceDinar: 0 } : {}),
  };
}

export function inventoryEditDraft(item: InventoryItem): V4containerInventoryDraft {
  return {
    name: item.name || item.model || "", productType: item.productType || "phone",
    supplierId: item.supplierId || "", supplierName: "", model: item.model || "",
    modelNumber: "", modelType: "", storage: item.storage || "", color: item.color || "",
    imei: item.imei || "", purchaseDate: item.purchaseDate || "", quantity: item.quantity ?? 1,
    minQuantity: item.minQuantity || 0, imageUrl: item.imageUrl || "",
    salePriceDinar: item.salePriceDinar || 0,
  };
}

export function resizeInventoryPhoneFields(quantity: number, imeis: string[], colors: string[]) {
  const imeiList = [...imeis], colorList = [...colors];
  while (imeiList.length < quantity) imeiList.push("");
  while (imeiList.length > quantity) imeiList.pop();
  while (colorList.length < quantity) colorList.push(colors[0] || "");
  while (colorList.length > quantity) colorList.pop();
  return { imeiList, colorList };
}

export function useV5containerInventoryForm() {
  const [showForm, setShowForm] = useState(false);
  const [editingItem, setEditingItem] = useState<InventoryItem | null>(null);
  const [formData, setFormData] = useState(inventoryDraft);
  const [imeiList, setImeiList] = useState<string[]>([""]);
  const [colorList, setColorList] = useState<string[]>([""]);
  const resetDraft = () => {
    setFormData(inventoryDraft(false));
    setImeiList([""]); setColorList([""]); setEditingItem(null); setShowForm(false);
  };
  const handleQuantityChange = (quantity: number) => {
    const newQuantity = Math.max(1, Math.min(100, quantity));
    setFormData({ ...formData, quantity: newQuantity });
    if (formData.productType === "phone") {
      const resized = resizeInventoryPhoneFields(newQuantity, imeiList, colorList);
      setImeiList(resized.imeiList); setColorList(resized.colorList);
    }
  };
  const handleImeiChange = (index: number, value: string) => {
    const next = [...imeiList]; next[index] = value; setImeiList(next);
  };
  const handleColorChange = (index: number, value: string) => {
    const next = [...colorList]; next[index] = value; setColorList(next);
  };
  const editDraft = (item: InventoryItem) => {
    setFormData(inventoryEditDraft(item)); setImeiList([item.imei || ""]);
    setColorList([item.color || ""]); setEditingItem(item); setShowForm(true);
  };
  return { showForm, setShowForm, editingItem, formData, setFormData, imeiList,
    setImeiList, colorList, setColorList, resetDraft, editDraft,
    handleQuantityChange, handleImeiChange, handleColorChange };
}
