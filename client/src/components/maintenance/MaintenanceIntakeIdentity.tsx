import React from "react";
import { PosCustomerPicker } from "@/components/sales/pos/PosCustomerPicker";
import type { PosCustomerProfile } from "@/components/sales/pos/customerDirectoryContract";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
import { Button } from "@/components/ui/button";

/** An ID is evidence of an explicit association; text is never identity. */
export function MaintenanceCustomerIdentity({
  customerProfileId,
}: {
  customerProfileId?: string | null;
}) {
  const { locale, text } = useWorkspaceLanguage();
  return (
    <p
      className="mt-2 break-words text-sm text-muted-foreground"
      data-maintenance-customer-identity={
        customerProfileId ? "linked" : "unassigned"
      }
    >
      {customerProfileId ? (
        <>
          {locale === "ckb"
            ? "بەستراوە بە پەڕگەی کڕیار:"
            : text("مرتبط بملف الزبون:", "Linked customer profile:")}{" "}
          <bdi dir="ltr">{customerProfileId}</bdi>
        </>
      ) : locale === "ckb" ? (
        "بێ پەڕگە؛ بە خۆکار بە کڕیار نابەسترێتەوە."
      ) : (
        text(
          "بدون ملف، لا تُنسب تلقائياً للزبون.",
          "No profile; never automatically attributed to a customer.",
        )
      )}
    </p>
  );
}

type Props = {
  selected: PosCustomerProfile | null;
  lockedCustomerProfileId?: string | null;
  editing: boolean;
  canLink: boolean;
  available: boolean;
  loading: boolean;
  error: boolean;
  disabled: boolean;
  onSelect: (profile: PosCustomerProfile) => void;
  onClear: () => void;
  onRetry: () => void;
  onOpenChange: (open: boolean) => void;
  onDirtyChange: (dirty: boolean) => void;
};

/** Reuse the directory picker, not historical maintenance name/phone suggestions. */
export function MaintenanceIntakeIdentity(props: Props) {
  const { locale, text, isRtl } = useWorkspaceLanguage();
  const copy = (ar: string, en: string, ckb: string) =>
    locale === "ckb" ? ckb : text(ar, en);
  const [pickerOpen, setPickerOpen] = React.useState(false);
  const latest = React.useRef(props);
  latest.current = props;
  // An explicit no-profile choice also cancels an open picker through the
  // parent's intake generation. Never keep its save lock after linkage is lost.
  React.useEffect(() => {
    if (!props.canLink || !props.available || props.lockedCustomerProfileId) {
      setPickerOpen(false);
      latest.current.onOpenChange(false);
    }
  }, [props.canLink, props.available, props.lockedCustomerProfileId]);
  const clearProfile = () => {
    if (latest.current.disabled || latest.current.lockedCustomerProfileId) return;
    setPickerOpen(false);
    latest.current.onOpenChange(false);
    latest.current.onClear();
  };
  return (
    <section
      className="milon-v8-panel space-y-3 p-4"
      aria-label={copy(
        "هوية زبون الصيانة",
        "Maintenance customer identity",
        "ناسنامەی کڕیاری چاککردنەوە",
      )}
      dir={isRtl ? "rtl" : "ltr"}
      data-testid="maintenance-intake-identity"
    >
      <h3 className="font-bold">
        {copy(
          "ملف زبون المتجر — اختياري",
          "Store customer profile — optional",
          "پەڕگەی کڕیاری فرۆشگا — ئارەزوومەندانە",
        )}
      </h3>
      <MaintenanceCustomerIdentity
        customerProfileId={props.lockedCustomerProfileId || props.selected?.id}
      />
      {props.lockedCustomerProfileId ? (
        <p className="text-sm">
          {copy(
            "هوية الزبون المرتبطة ثابتة عند التعديل؛ تبقى بيانات الاسم والهاتف المحفوظة دون تغيير.",
            "The linked customer identity cannot change on edit; saved name and phone snapshots stay unchanged.",
            "ناسنامەی کڕیاری بەستراو لە دەستکاریدا ناگۆڕێت؛ ناو و ژمارەی پاشەکەوتکراو وەک خۆیان دەمێننەوە.",
          )}
        </p>
      ) : (
        <>
          <p className="text-sm text-muted-foreground">
            {copy(
              "اختر ملفاً محفوظاً صراحةً لربط الصيانة بنفس معرّف الزبون في المبيعات والديون. لا نربط أو ندمج بالاسم أو الهاتف. يمكنك الاستلام بدون ملف.",
              "Explicitly choose a saved profile to use the same customer ID across repairs, sales and debts. Names and phones never link or merge profiles. You may receive without a profile.",
              "بە ڕوونی پەڕگەیەکی پاشەکەوتکراو هەڵبژێرە بۆ هەمان ناسنامە لە چاککردنەوە، فرۆشتن و قەرزدا. ناو و ژمارە پەڕگەکان نابەستنەوە و تێکەڵ ناکەن. دەتوانیت بێ پەڕگە وەربگریت.",
            )}
          </p>
          {props.canLink && props.available ? (
            <PosCustomerPicker
              name=""
              phone=""
              selected={props.selected}
              scope="maintenance"
              disabled={props.disabled}
              onSelect={(profile) => {
                const current = latest.current;
                if (current.disabled || !current.canLink || !current.available || current.lockedCustomerProfileId) return;
                current.onSelect(profile);
              }}
              onClear={clearProfile}
              onOpenChange={(open) => {
                setPickerOpen(open);
                latest.current.onOpenChange(open);
              }}
              onDirtyChange={(dirty) => latest.current.onDirtyChange(dirty)}
            />
          ) : (
            <>
              {props.selected && (
                <div data-testid="maintenance-retained-customer">
                  <bdi dir="auto">{props.selected.name}</bdi> ·{" "}
                  <bdi dir="ltr">{props.selected.publicCode}</bdi>
                </div>
              )}
              <p role={props.error ? "alert" : "status"}>
                {!props.canLink
                  ? copy(
                      props.editing
                        ? "ربط ملف جديد يحتاج صلاحية استلام الصيانة مع صلاحية تعديل هذا الطلب."
                        : "ربط ملف يحتاج صلاحية استلام الصيانة.",
                      "Linking requires maintenance receive permission and, on edit, permission to update this repair.",
                      "بەستنەوەی پەڕگە پێویستی بە مۆڵەتی وەرگرتنی چاککردنەوە و لە دەستکاریدا مۆڵەتی نوێکردنەوە هەیە.",
                    )
                  : props.loading
                    ? copy(
                        "جاري التحقق من دليل الزبائن؛ الاستلام بدون ملف متاح.",
                        "Checking the customer directory; intake without a profile remains available.",
                        "پشکنینی ڕێبەری کڕیاران؛ وەرگرتن بێ پەڕگە بەردەستە.",
                      )
                    : props.error
                      ? copy(
                          "تعذر التحقق من دليل الزبائن. أعد المحاولة، أو تابع بدون ملف باختيار صريح.",
                          "Could not verify the customer directory. Retry, or explicitly continue without a profile.",
                          "پشکنینی ڕێبەری کڕیاران سەرکەوتوو نەبوو. دووبارە هەوڵ بدەوە، یان بە هەڵبژاردنی ڕوون بێ پەڕگە بەردەوام بە.",
                        )
                      : copy(
                          "ربط الملفات غير متاح حالياً؛ الاستلام بدون ملف متاح.",
                          "Profile linkage is currently unavailable; intake without a profile remains available.",
                          "بەستنەوەی پەڕگە ئێستا بەردەست نییە؛ وەرگرتن بێ پەڕگە بەردەستە.",
                        )}
              </p>
              {props.canLink && props.error && (
                <Button
                  type="button"
                  variant="outline"
                  disabled={props.disabled}
                  onClick={props.onRetry}
                >
                  {copy("إعادة المحاولة", "Retry", "دووبارە هەوڵدانەوە")}
                </Button>
              )}
            </>
          )}
          {(props.selected || pickerOpen) && (
            <Button
              type="button"
              variant="outline"
              disabled={props.disabled}
              onClick={clearProfile}
            >
              {copy(
                "متابعة بدون ملف",
                "Continue without a profile",
                "بەردەوامبوون بێ پەڕگە",
              )}
            </Button>
          )}
        </>
      )}
    </section>
  );
}
