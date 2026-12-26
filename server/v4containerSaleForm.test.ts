/* @vitest-environment jsdom */
import * as React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useV4containerSaleForm } from "@/hooks/v4containerSaleForm";
let host: HTMLDivElement, root: Root, api: ReturnType<typeof useV4containerSaleForm>;
const input = { restored: null as any, directoryEnabled: true, workflow: true, sessionDisplayName: () => "Verified cashier", getTodayDate: () => "2026-12-24" };
function Probe() { api = useV4containerSaleForm(input); return null; }
async function render() { await act(async () => root.render(React.createElement(Probe))); }
beforeEach(() => { vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); input.restored = null; input.directoryEnabled = true; input.workflow = true; host = document.createElement("div"); document.body.append(host); root = createRoot(host); });
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

describe("XM-14-03 independent invoice form state", () => {
  it("keeps original cashier/date/defaults and durable request identity without copying or submitting it", async () => {
    const attempt = { requestId: "saved-original", fingerprint: "original-intent" }; input.restored = { attempt };
    await render(); expect(api.sellerName).toBe("Verified cashier"); expect(api.saleDate).toBe("2026-12-24");
    expect(api.receiptAttempt.current).toBe(attempt); expect(api.selectedItems).toEqual([]); expect(api.guestMode).toBe(true); expect(api.installmentMonths).toBe("3");
  });
  it("retains exact lines, financial fields and selection across unrelated rendering", async () => {
    await render(); const items = [{ inventoryId: "original-stock", priceDinar: 1500, quantity: 2 }];
    await act(async () => { api.setSelectedItems(items); api.setSaleType("partial"); api.setPaidNow("500"); api.setPaymentMethod("electronic"); api.setPaymentReference("REF-ORIGINAL"); api.setDiscountValue("100"); });
    await render(); expect(api.selectedItems).toBe(items); expect(api).toMatchObject({ saleType: "partial", paidNow: "500", paymentMethod: "electronic", paymentReference: "REF-ORIGINAL", discountValue: "100" });
  });
  it("never silently demotes an explicitly selected customer into legacy debt on a directory mode change", async () => {
    await render(); const profile = { id: "customer-original", name: "Customer", phone: "0000" } as any;
    await act(async () => { api.setCustomerProfile(profile); api.setCustomerName("Customer"); api.setCustomerPhone("0000"); api.setExistingDebtId("legacy-debt"); api.setExistingDebtSelectionValid(false); });
    expect(api.trustedCustomerProfile).toBe(profile); input.directoryEnabled = false; await render();
    expect(api.customerProfile).toBeNull(); expect(api.customerName).toBe(""); expect(api.customerPhone).toBe(""); expect(api.existingDebtId).toBe(""); expect(api.existingDebtSummary).toBeNull(); expect(api.existingDebtSelectionValid).toBe(true);
  });
  it("retains legacy name and phone when no saved profile was selected while clearing legacy account linkage", async () => {
    await render(); await act(async () => { api.setCustomerName("Typed legacy customer"); api.setCustomerPhone("0000"); api.setExistingDebtId("legacy-debt"); });
    input.workflow = false; await render(); expect(api.customerName).toBe("Typed legacy customer"); expect(api.customerPhone).toBe("0000"); expect(api.existingDebtId).toBe(""); expect(api.trustedCustomerProfile).toBeNull();
  });
});
