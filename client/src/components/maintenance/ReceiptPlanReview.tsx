import React from "react";
import type {
  MaintenanceCustomerAccountSettlementPlan,
  MaintenanceCustomerAccountDebtPaymentPlan,
  MaintenanceCustomerAccountDevice,
} from "@shared/maintenanceCustomerAccount";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
import { maintenanceCustomerDeviceIdentity } from "@/lib/maintenanceCustomerAccount";
import { Button } from "@/components/ui/button";

/** Read-only presentation of the exact server plan. Never computes money or membership. */
export function ReceiptPlanReview({
  plan,
  devices = [],
  detailsUnavailable = false,
  detailsLoading = false,
  onReloadDetails,
}: {
  plan:
    | MaintenanceCustomerAccountSettlementPlan
    | MaintenanceCustomerAccountDebtPaymentPlan;
  devices?: readonly MaintenanceCustomerAccountDevice[];
  detailsUnavailable?: boolean;
  detailsLoading?: boolean;
  onReloadDetails?: () => void;
}) {
  const { text } = useWorkspaceLanguage();
  const deviceAllocations = plan.allocations.filter(
    (allocation) =>
      !("target" in allocation && allocation.target === "debt_account"),
  );
  const missingIdentity =
    (deviceAllocations.length > 0 && detailsUnavailable) ||
    plan.allocations.some(
      (allocation) =>
        !("target" in allocation && allocation.target === "debt_account") &&
        !(
          "maintenanceId" in allocation &&
          devices.some(
            (device) => device.maintenanceId === allocation.maintenanceId,
          )
        ),
    );
  return (
    <section
      className="workspace-v7-plan-review"
      aria-label={text("تفاصيل تخصيص الإيصال", "Receipt allocation details")}
    >
      <h3>{text("يشمل هذا الإيصال", "Included in this receipt")}</h3>
      <p>
        {plan.allocations.length === 1 ? (
          deviceAllocations.length === 1 ? (
            text("جهاز واحد حسب خطة الخادم", "One device from the server plan")
          ) : (
            text(
              "حساب دين مجمع واحد حسب خطة الخادم",
              "One aggregate debt account from the server plan",
            )
          )
        ) : (
          <>
            {text("عدد البنود حسب خطة الخادم", "Server-plan allocations")}:{" "}
            {plan.allocations.length}
          </>
        )}
      </p>
      {missingIdentity ? (
        <div
          role="status"
          className="m-3 rounded-lg border border-border bg-muted p-3 text-sm leading-6"
        >
          <p>
            {text(
              "تعذّر عرض بعض تفاصيل الأجهزة. راجع المراجع قبل التأكيد.",
              "Some device details are unavailable. Check the references before confirming.",
            )}
          </p>
          {onReloadDetails ? (
            <Button
              variant="outline"
              className="mt-2 min-h-11 whitespace-normal"
              disabled={detailsLoading}
              onClick={onReloadDetails}
            >
              {detailsLoading
                ? text("جاري تحميل الأجهزة…", "Loading devices…")
                : text("إعادة تحميل التفاصيل", "Reload details")}
            </Button>
          ) : null}
        </div>
      ) : null}
      <ul style={{ maxHeight: "none", overflow: "visible" }}>
        {plan.allocations.map((allocation, index) => {
          const aggregate =
            "target" in allocation && allocation.target === "debt_account";
          const maintenanceId =
            "maintenanceId" in allocation
              ? allocation.maintenanceId
              : undefined;
          const device = maintenanceId
            ? devices.find((value) => value.maintenanceId === maintenanceId)
            : undefined;
          const reference = aggregate ? allocation.debtId : maintenanceId;
          return (
            <li
              key={`${aggregate ? "debt" : "repair"}:${reference}:${index}`}
              data-allocation-target={aggregate ? "debt_account" : "repair"}
            >
              <div className="min-w-0 flex-1 break-words">
                <span>
                  {aggregate
                    ? text(
                        "حساب دين صيانة مجمع",
                        "Aggregate maintenance debt account",
                      )
                    : device
                      ? maintenanceCustomerDeviceIdentity(device, text)
                      : text(
                          "تفاصيل الجهاز غير متاحة",
                          "Device details unavailable",
                        )}
                </span>
                {!device || aggregate ? (
                  <small>
                    {text("المرجع", "Reference")}:{" "}
                    <bdi dir="ltr" className="break-all">
                      {reference}
                    </bdi>
                  </small>
                ) : null}
                {aggregate ? (
                  <small>
                    {text(
                      "دين مجمّع على الحساب، بلا توزيع على الأجهزة.",
                      "Aggregate account debt, without a per-device split.",
                    )}
                  </small>
                ) : null}
              </div>
              <strong className="max-w-full overflow-x-auto">
                <bdi dir="ltr">
                  {allocation.amountIqd.toLocaleString("en-US")}{" "}
                  {text("د.ع", "IQD")}
                </bdi>
              </strong>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
