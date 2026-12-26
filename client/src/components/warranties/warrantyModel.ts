import { businessDate, businessDayStartUtc } from "@shared/businessDate";

// ============ TYPES ============
export type WarrantyType = "comprehensive" | "screen" | "battery" | "software" | "custom";
export type WarrantyStatus = "active" | "expired" | "voided" | "claimed";
export type ClaimDecision = "pending" | "approved" | "rejected" | "partial";
export type ClaimStatus = "open" | "in_progress" | "resolved" | "closed";
export type ProblemCategory = "screen" | "battery" | "charging" | "software" | "speaker" | "microphone" | "camera" | "buttons" | "network" | "other";

// ============ CONSTANTS ============
export const WARRANTY_TYPE_LABELS: Record<WarrantyType, string> = {
  comprehensive: "شاملة",
  screen: "شاشة فقط",
  battery: "بطارية فقط",
  software: "سوفتوير",
  custom: "مخصصة",
};

export const WARRANTY_STATUS_LABELS: Record<WarrantyStatus, string> = {
  active: "سارية",
  expired: "منتهية",
  voided: "ملغاة",
  claimed: "مستخدمة",
};

export const CLAIM_DECISION_LABELS: Record<ClaimDecision, string> = {
  pending: "قيد المراجعة",
  approved: "مقبولة",
  rejected: "مرفوضة",
  partial: "جزئية",
};

export const CLAIM_STATUS_LABELS: Record<ClaimStatus, string> = {
  open: "مفتوحة",
  in_progress: "قيد التنفيذ",
  resolved: "تم الحل",
  closed: "مغلقة",
};

export const PROBLEM_CATEGORY_LABELS: Record<ProblemCategory, string> = {
  screen: "شاشة",
  battery: "بطارية",
  charging: "شحن",
  software: "سوفتوير",
  speaker: "سماعة",
  microphone: "مايكروفون",
  camera: "كاميرا",
  buttons: "أزرار",
  network: "شبكة",
  other: "أخرى",
};

export const DURATION_OPTIONS = [
  { value: 7, label: "أسبوع" },
  { value: 14, label: "أسبوعين" },
  { value: 20, label: "20 يوم" },
  { value: 30, label: "شهر" },
  { value: 60, label: "شهرين" },
  { value: 90, label: "3 أشهر" },
  { value: 180, label: "6 أشهر" },
  { value: 365, label: "سنة" },
];


export const WARRANTY_TYPE_EN: Record<WarrantyType, string> = { comprehensive: "Comprehensive", screen: "Screen only", battery: "Battery only", software: "Software", custom: "Custom" };
export const PROBLEM_CATEGORY_EN: Record<ProblemCategory, string> = { screen: "Screen", battery: "Battery", charging: "Charging", software: "Software", speaker: "Speaker", microphone: "Microphone", camera: "Camera", buttons: "Buttons", network: "Network", other: "Other" };
export const DURATION_EN = ["One week", "Two weeks", "20 days", "One month", "Two months", "3 months", "6 months", "One year"];

// ============ HELPER: Days remaining ============
export function daysRemaining(endDate: string): number {
  return (businessDayStartUtc(endDate).getTime() - businessDayStartUtc(businessDate()).getTime()) / 86_400_000;
}
