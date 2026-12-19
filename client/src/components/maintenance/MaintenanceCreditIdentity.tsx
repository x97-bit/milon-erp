import React from "react";
import { PosCustomerPicker } from "@/components/sales/pos/PosCustomerPicker";
import type { PosCustomerProfile } from "@/components/sales/pos/customerDirectoryContract";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
import { MaintenanceCustomerIdentity } from "./MaintenanceIntakeIdentity";
import { Button } from "@/components/ui/button";

export function MaintenanceCreditIdentity({
  selected,
  available,
  disabled,
  onSelect,
  onClear,
  onOpenChange,
  onDirtyChange,
}: {
  selected: PosCustomerProfile | null;
  available: boolean;
  disabled: boolean;
  onSelect: (profile: PosCustomerProfile) => void;
  onClear: () => void;
  onOpenChange: (open: boolean) => void;
  onDirtyChange: (dirty: boolean) => void;
}) {
  const { locale, text, isRtl } = useWorkspaceLanguage();
  const copy = (ar: string, en: string, ckb: string) =>
    locale === "ckb" ? ckb : text(ar, en);
  return (
    <section
      className="mt-3 space-y-3 rounded-xl border p-3"
      dir={isRtl ? "rtl" : "ltr"}
      data-testid="maintenance-credit-identity"
    >
      <h3 className="font-bold">
        {copy(
          "ربط ملف الزبون عند التسليم الآجل — اختياري",
          "Link a customer profile on credit delivery — optional",
          "بەستنەوەی پەڕگەی کڕیار لە ڕادەستکردنی بە قەرزدا — ئارەزوومەندانە",
        )}
      </h3>
      <MaintenanceCustomerIdentity customerProfileId={selected?.id} />
      <p className="text-sm text-muted-foreground">
        {copy(
          "اختر ملفاً محفوظاً صراحةً. يتحقق الخادم من الاسم والهاتف المحفوظين قبل الربط؛ لا تُنسب الصيانة تلقائياً ولا تتغير بيانات الطلب. بدون اختيار يبقى مسار الدين القديم متاحاً.",
          "Explicitly choose a saved profile. The server verifies the repair's saved name and phone before linking; repairs are never automatically attributed and snapshots do not change. Without a selection, the legacy debt path remains available.",
          "بە ڕوونی پەڕگەیەکی پاشەکەوتکراو هەڵبژێرە. ڕاژەکار پێش بەستنەوە ناو و ژمارەی پاشەکەوتکراو دەپشکنێت؛ چاککردنەوە بە خۆکار نابەسترێتەوە و زانیارییەکان ناگۆڕێن. بێ هەڵبژاردن ڕێگای قەرزی کۆن بەردەستە.",
        )}
      </p>
      {available ? (
        <PosCustomerPicker
          name=""
          phone=""
          selected={selected}
          scope="maintenance"
          disabled={disabled}
          onSelect={onSelect}
          onClear={onClear}
          onOpenChange={onOpenChange}
          onDirtyChange={onDirtyChange}
        />
      ) : selected ? (
        <p role="alert">
          {copy(
            "تعذر تأكيد صلاحية الربط. أعد المحاولة أو امسح الاختيار صراحةً؛ لم يتغير الملف.",
            "Linking availability could not be confirmed. Retry or explicitly clear the selection; the profile has not changed.",
            "بەردەستبوونی بەستنەوە پشتڕاست نەکرایەوە. دووبارە هەوڵ بدەوە یان بە ڕوونی هەڵبژاردن بسڕەوە؛ پەڕگە نەگۆڕاوە.",
          )}{" "}
          <bdi dir="ltr">{selected.publicCode}</bdi>
        </p>
      ) : null}
      {selected && (
        <Button
          type="button"
          variant="outline"
          disabled={disabled}
          onClick={onClear}
        >
          {copy(
            "متابعة بدون ملف",
            "Continue without a profile",
            "بەردەوامبوون بێ پەڕگە",
          )}
        </Button>
      )}
    </section>
  );
}
