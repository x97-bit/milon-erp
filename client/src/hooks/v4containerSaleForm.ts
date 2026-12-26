import { useEffect, useRef, useState } from "react";
import type { SaleItem, WarrantyPeriod } from "@/types/sales";
import type { PosCustomerProfile } from "@/components/sales/pos/customerDirectoryContract";
import { customerProfileMatchesDraft } from "@/components/sales/pos/customerDirectoryContract";
import type { ExistingDebtAccount } from "@/components/sales/pos/PosDebtAccountPicker";
import type { PosDiscountType, PosPaymentMethod, PosSaleType } from "@/components/sales/pos/posLogic";
import type { PosDraft, SaleAttempt } from "./v4containerPosDraft";

type Input = { restored: PosDraft | null; directoryEnabled: boolean; workflow: boolean; sessionDisplayName: () => string; getTodayDate: () => string };
/** The invoice draft has one owner; identity-mode changes never silently select legacy debt. */
export function useV4containerSaleForm({ restored, directoryEnabled, workflow, sessionDisplayName, getTodayDate }: Input) {
  const [selectedItems, setSelectedItems] = useState<SaleItem[]>([]);
  const [selIndex, setSelIndex] = useState(-1);
  const [entry, setEntry] = useState("");
  const [sellerName, setSellerName] = useState(sessionDisplayName);
  const [guestMode, setGuestMode] = useState(true);
  const [customerSearchDirty, setCustomerSearchDirty] = useState(false);
  const [customerOverlayOpen, setCustomerOverlayOpen] = useState(false);
  const [refreshingCheckout, setRefreshingCheckout] = useState(false);
  const checkoutRefreshRef = useRef(false);
  const receiptAttempt = useRef<SaleAttempt | null>(restored?.attempt || null);
  const reviewBalance = useRef<string | null>(null);
  const [customerName, setCustomerName] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [customerCountAnchor, setCustomerCountAnchor] = useState<HTMLDivElement | null>(null);
  const [customerProfile, setCustomerProfile] = useState<PosCustomerProfile | null>(null);
  const [customerDraftGeneration, setCustomerDraftGeneration] = useState(0);
  const previousDirectoryEnabled = useRef(`${directoryEnabled}:${workflow}`);
  useEffect(() => {
    if (previousDirectoryEnabled.current === `${directoryEnabled}:${workflow}`) return;
    previousDirectoryEnabled.current = `${directoryEnabled}:${workflow}`;
    // Never silently demote an already selected profile to legacy phone debt.
    // A new operational mode requires the cashier to enter a deliberate identity.
    if (customerProfile) {
      setCustomerName("");
      setCustomerPhone("");
    }
    setCustomerProfile(null);
    setExistingDebtId("");
    setExistingDebtSummary(null);
    setExistingDebtSelectionValid(true);
  }, [directoryEnabled, workflow]);
  const trustedCustomerProfile = directoryEnabled && customerProfileMatchesDraft(customerProfile, customerName, customerPhone) ? customerProfile : null;
  const [saleDate, setSaleDate] = useState(getTodayDate());
  const [warrantyPeriod, setWarrantyPeriod] = useState<WarrantyPeriod>("none");
  const [warrantyDays, setWarrantyDays] = useState("");
  const [discountType, setDiscountType] = useState<PosDiscountType>("fixed");
  const [discountValue, setDiscountValue] = useState("");
  const [received, setReceived] = useState("");
  const [paymentMethod, setPaymentMethod] = useState<PosPaymentMethod>("cash");
  const [saleType, setSaleType] = useState<PosSaleType>("cash");
  const [paidNow, setPaidNow] = useState("");
  const [existingDebtId, setExistingDebtId] = useState("");
  const [existingDebtSelectionValid, setExistingDebtSelectionValid] = useState(true);
  // Display-only snapshot from an explicit selection; never enters the sale payload.
  const [existingDebtSummary, setExistingDebtSummary] = useState<ExistingDebtAccount | null>(null);
  const [installmentMonths, setInstallmentMonths] = useState("3");
  const [installmentDownPayment, setInstallmentDownPayment] = useState("");
  const [deliveryCompanyId, setDeliveryCompanyId] = useState("");
  const [deliveryFee, setDeliveryFee] = useState("");
  const [paymentReference, setPaymentReference] = useState("");
  const [showQuickAddCompany, setShowQuickAddCompany] = useState(false);
  const [quickCompanyName, setQuickCompanyName] = useState("");

  return { selectedItems, setSelectedItems, selIndex, setSelIndex, entry, setEntry, sellerName, setSellerName, guestMode, setGuestMode, customerSearchDirty, setCustomerSearchDirty, customerOverlayOpen, setCustomerOverlayOpen, refreshingCheckout, setRefreshingCheckout, checkoutRefreshRef, receiptAttempt, reviewBalance, customerName, setCustomerName, customerPhone, setCustomerPhone, customerCountAnchor, setCustomerCountAnchor, customerProfile, setCustomerProfile, customerDraftGeneration, setCustomerDraftGeneration, previousDirectoryEnabled, trustedCustomerProfile, saleDate, setSaleDate, warrantyPeriod, setWarrantyPeriod, warrantyDays, setWarrantyDays, discountType, setDiscountType, discountValue, setDiscountValue, received, setReceived, paymentMethod, setPaymentMethod, saleType, setSaleType, paidNow, setPaidNow, existingDebtId, setExistingDebtId, existingDebtSelectionValid, setExistingDebtSelectionValid, existingDebtSummary, setExistingDebtSummary, installmentMonths, setInstallmentMonths, installmentDownPayment, setInstallmentDownPayment, deliveryCompanyId, setDeliveryCompanyId, deliveryFee, setDeliveryFee, paymentReference, setPaymentReference, showQuickAddCompany, setShowQuickAddCompany, quickCompanyName, setQuickCompanyName };
}
