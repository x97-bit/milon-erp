import { describe, expect, it } from "vitest";
import { allNavItems, workspaceUtilityItems } from "@/config/storeNavigation";
import { workspaceLauncherGroups } from "@/config/workspaceLauncherGroups";
import { employeePermissionGroups } from "@/config/employeePermissionCatalog";
import { loadSorani, sorani, soraniTemplate } from "@/lib/sorani";

function tokens(value: string) {
  return (value.match(/⟦\d+⟧|[0-9٠-٩]+|IQD|USD|IMEI/g) ?? []).sort();
}

describe("Local Sorani UI catalog", () => {
  it("does not load translations for an unselected locale", async () => {
    expect(sorani("المبيعات")).toBe("المبيعات");
    expect(soraniTemplate`عدد الزبائن بهذا الاسم: ${27}`).toBe("عدد الزبائن بهذا الاسم: 27");
    await loadSorani();
    expect(sorani("المبيعات")).toBe("فرۆشتنەکان");
  });
  it("keeps template slots, amounts, numbers, currencies and IDs exactly and accepts plain text only", async () => {
    const catalog = (await import("@/lib/sorani.messages.json")).default;
    const invalid = Object.entries(catalog).filter(([key, value]) =>
      !value.trim() || /[<>\u0000-\u0008\uFFFD]|\$\{/.test(value) ||
      tokens(key).join("|") !== tokens(value).join("|") ||
      /[⟦⟧]/.test(value.replace(/⟦\d+⟧/g, "")));
    expect(invalid).toEqual([]);
  });
  it("covers static store destinations, groups and employee permissions, without mutating their keys", async () => {
    await loadSorani();
    const labels = [
      ...allNavItems.map(item => item.label),
      ...workspaceUtilityItems.map(item => item.label),
      ...workspaceLauncherGroups.map(group => group.title),
      ...employeePermissionGroups.flatMap(group => [group.title, ...group.permissions.flatMap(p => [p.label, p.description])]),
    ];
    expect(labels.filter(label => /[ء-ي]/.test(label) && sorani(label) === label)).toEqual([]);
  });
  it("keeps the credit direction and the type of sale distinguishable", async () => {
    await loadSorani();
    expect(sorani("ديون لنا")).not.toBe(sorani("ديون علينا"));
    expect(new Set(["نقدي", "آجل", "دفع جزئي", "الأقساط"].map(sorani)).size).toBe(4);
    expect(sorani("المدفوع")).not.toBe(sorani("المتبقي"));
  });
});
