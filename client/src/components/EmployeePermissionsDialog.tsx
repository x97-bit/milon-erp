import { useDisplayCopy } from "@/lib/displayCopy";
import React, { useEffect, useMemo, useState } from "react";
import { AlertTriangle, Eye, LockKeyhole, Save, Search, Settings2, ShieldCheck, Undo2, Workflow } from "lucide-react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
import { LanguageChoice } from "@/components/LanguageChoice";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  buildChangedEmployeePermissionPayload,
  employeeEditableKeys,
  employeePermissionById,
  employeePermissionGroups,
  setEmployeePermission,
  snapshotEmployeePermissions,
  type EmployeePermissionValues,
  type PermissionDetail,
} from "@/config/employeePermissionCatalog";
import { employeePermissionPresets } from "@/lib/employeePermissionsUi";
import "@/styles/pearl-11-branch.css";

type StaffAccount = { openId: string; role: string; displayName?: string | null; username?: string | null };
type Props = { account: StaffAccount; onClose: () => void; onDraftStateChange?: (state: { dirty: boolean; pending: boolean }) => void };
type PermissionDiff = { id: typeof employeeEditableKeys[number]; before: boolean; after: boolean; permission: PermissionDetail };

type PermissionPreset = {
  id: "branchManager" | "seller" | "warehouse" | "technician" | "maintenanceSupervisor" | "accountant" | "readOnly";
  label: string;
  labelEn: string;
  ids: readonly string[];
};

const presets: readonly PermissionPreset[] = [
  { id: "branchManager", label: "مدير فرع", labelEn: "Branch manager", ids: employeePermissionPresets.branchManager },
  { id: "seller", label: "بائع", labelEn: "Salesperson", ids: employeePermissionPresets.seller },
  { id: "warehouse", label: "أمين مخزن", labelEn: "Warehouse keeper", ids: employeePermissionPresets.warehouse },
  { id: "technician", label: "فني صيانة", labelEn: "Maintenance technician", ids: employeePermissionPresets.technician },
  { id: "maintenanceSupervisor", label: "مشرف صيانة", labelEn: "Maintenance supervisor", ids: employeePermissionPresets.maintenanceSupervisor },
  { id: "accountant", label: "محاسب", labelEn: "Accountant", ids: employeePermissionPresets.accountant },
  { id: "readOnly", label: "قراءة فقط", labelEn: "Read only", ids: employeePermissionPresets.readOnly },
] as const;

/** Presentation only: no inferred grants or permission dependencies. */
export function employeePermissionPresentationKind(id: PermissionDetail["id"]): "view" | "manage" | "operate" {
  if (id.endsWith("View") || id === "settingsAccess" || id === "trashAccess") return "view";
  if (id.endsWith("Manage") || id === "salesEdit" || id === "salesDelete" || id === "maintenanceCancel") return "manage";
  return "operate";
}

const permissionKinds = [
  { id: "view", label: "عرض", labelEn: "View", icon: Eye },
  { id: "manage", label: "إدارة", labelEn: "Manage", icon: Settings2 },
  { id: "operate", label: "تشغيل وتنفيذ", labelEn: "Operate", icon: Workflow },
] as const;

/** Applies a role template to editable keys only; legacy owner-only flags are untouched. */
export function applyEmployeePermissionTemplate(current: EmployeePermissionValues, allowedIds: readonly string[]): EmployeePermissionValues {
  const allowed = new Set(allowedIds);
  return Object.fromEntries(Object.entries(current).map(([key, value]) => [
    key, employeeEditableKeys.includes(key as typeof employeeEditableKeys[number]) ? allowed.has(key) : value,
  ])) as EmployeePermissionValues;
}

export function getEmployeePermissionDiff(baseline: EmployeePermissionValues, draft: EmployeePermissionValues): PermissionDiff[] {
  return employeeEditableKeys.flatMap((id) => baseline[id] === draft[id]
    ? []
    : [{ id, before: baseline[id], after: draft[id], permission: employeePermissionById[id] }]);
}

function PermissionChangeList({ changes, emptyMessage }: { changes: PermissionDiff[]; emptyMessage: string }) {
  const { text } = useWorkspaceLanguage();
  if (changes.length === 0) return <p className="text-xs text-muted-foreground">{emptyMessage}</p>;
  return (
    <ul className="pearl-branch-change-list" aria-label={text("تفاصيل تغييرات الصلاحيات", "Permission change details")}>
      {changes.map(({ id, after, permission }) => (
        <li key={id}>
          <span>{text(permission.label, permission.labelEn)}</span>
          <span className={after ? "pearl-branch-success" : "pearl-branch-danger"}>
            {after ? text("إضافة", "Grant") : text("إلغاء", "Revoke")}
          </span>
        </li>
      ))}
    </ul>
  );
}

type EditorProps = {
  value: EmployeePermissionValues;
  onChange: (next: EmployeePermissionValues) => void;
  disabled?: boolean;
  /** Shown next to the counter when the selection differs from what is stored. */
  pendingNote?: string | null;
  /** Clears local search, undo, and preview state when a different account is targeted. */
  sessionKey?: string;
  /** The standalone creation editor has a switch; the edit dialog supplies it in its header. */
  showLanguageControl?: boolean;
};

/**
 * Named, bilingual checkboxes for employee-delegable permissions. This is a pure
 * draft editor: all group and template actions change only its parent draft.
 */
export function EmployeePermissionsEditor({ value, onChange, disabled = false, pendingNote, sessionKey, showLanguageControl = true }: EditorProps) {
  const uiCopy = useDisplayCopy();
  const { locale, setLanguage, text, isRtl } = useWorkspaceLanguage();
  const [search, setSearch] = useState("");
  const [lastBulkChange, setLastBulkChange] = useState<{ value: EmployeePermissionValues; description: string } | null>(null);
  const [pendingTemplate, setPendingTemplate] = useState<PermissionPreset | null>(null);

  useEffect(() => {
    setSearch("");
    setLastBulkChange(null);
    setPendingTemplate(null);
  }, [sessionKey]);

  const visibleGroups = useMemo(() => {
    const query = search.trim().toLocaleLowerCase();
    return employeePermissionGroups.map(group => ({
      ...group,
      permissions: group.permissions.filter(permission => !query ||
        `${group.title} ${group.titleEn} ${permission.label} ${permission.labelEn} ${permission.description} ${permission.descriptionEn} ${uiCopy(group.title)} ${uiCopy(permission.label)} ${uiCopy(permission.description)}`.toLocaleLowerCase().includes(query)),
    })).filter(group => group.permissions.length > 0);
  }, [search, uiCopy]);

  const visiblePermissions = useMemo(() => visibleGroups.flatMap(group => group.permissions), [visibleGroups]);
  const enabledCount = employeeEditableKeys.filter(key => value[key]).length;
  const templatePreview = pendingTemplate ? applyEmployeePermissionTemplate(value, pendingTemplate.ids) : null;
  const templateChanges = templatePreview ? getEmployeePermissionDiff(value, templatePreview) : [];

  const applyBulk = (permissions: readonly PermissionDetail[], enabled: boolean, description: string) => {
    if (disabled || permissions.length === 0) return;
    const next = permissions.reduce((result, permission) => setEmployeePermission(result, permission.id, enabled), value);
    if (permissions.every(permission => next[permission.id] === value[permission.id])) return;
    setLastBulkChange({ value, description });
    setPendingTemplate(null);
    onChange(next);
  };

  const confirmTemplate = () => {
    if (disabled || !pendingTemplate || !templatePreview || templateChanges.length === 0) return;
    setLastBulkChange({ value, description: text(uiCopy`القالب: ${uiCopy(pendingTemplate.label)}`, `Template: ${pendingTemplate.labelEn}`) });
    onChange(templatePreview);
    setPendingTemplate(null);
  };

  const undoLastBulkChange = () => {
    if (disabled || !lastBulkChange) return;
    onChange(lastBulkChange.value);
    setLastBulkChange(null);
  };

  const searchScope = text(
    search.trim() ? uiCopy`${visiblePermissions.length} نتيجة ظاهرة مطابقة للبحث` : uiCopy`${visiblePermissions.length} صلاحية ظاهرة`,
    search.trim() ? `${visiblePermissions.length} matching shown permissions` : `${visiblePermissions.length} shown permissions`,
  );

  return (
    <div data-permission-editor dir={isRtl ? "rtl" : "ltr"} className="pearl-branch-editor">
      <div className="pearl-branch-editor-tools">
        {showLanguageControl && <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm text-muted-foreground">{text("لغة مساحة العمل", "Workspace language")}</p>
          <LanguageChoice
            locale={locale}
            onChange={setLanguage}
            className="pearl-branch-control"
            disabled={disabled}
            label={text("لغة مساحة العمل", "Workspace language")}
          />
        </div>}

        <div className="pearl-branch-scope" data-branch-template-scope>
          <LockKeyhole aria-hidden="true" />
          <div>
            <h3>{text("المسمى لا يساوي الصلاحيات", "A title is not a grant")}</h3>
            <p>{text("«مدير فرع» قالب لحساب موظف في هذا المتجر فقط، وليس ترقية إلى مالك أو مدير نظام. القالب يغيّر المسودة بعد تأكيدك؛ لا يمنح وصولاً ولا يحفظ تلقائياً.", "“Branch manager” is a template for an employee in this store, not a promotion to owner or system administrator. It changes the draft only after confirmation; it does not grant access or save automatically.")}</p>
            <p>{text("لا يشمل القالب الرواتب أو دفتر اليومية أو إعدادات المتجر أو المحذوفات أو إدارة الحسابات والنسخ الاحتياطي. التقارير والربح تبقى ضمن المنح الفعلية؛ لا وصول شامل من المسمى. إقفال الفترات وإعادة فتحها للمالك أو الإدارة فقط.", "The template excludes payroll, the journal, store settings, trash, account administration and backups. Reports and profit remain subject to actual grants; the title gives no unrestricted access. Period closing and reopening remain owner or system-administrator only.")}</p>
          </div>
        </div>
        <div className="pearl-branch-kind-summary" aria-label={text("الصلاحيات المحددة في المسودة", "Permissions selected in the draft")}>
          {permissionKinds.map(kind => {
            const Icon = kind.icon;
            const count = employeeEditableKeys.filter(id => value[id] && employeePermissionPresentationKind(id) === kind.id).length;
            return <div key={kind.id}><Icon aria-hidden="true" /><span>{text(kind.label, kind.labelEn)}</span><strong>{count}</strong></div>;
          })}
        </div>

        <div className="pearl-branch-template-actions" aria-label={text("قوالب صلاحيات الموظف", "Employee permission templates")}>
          <span className="text-sm font-medium text-foreground">{text("ابدأ بقالب:", "Start with a template:")}</span>
          {presets.map(preset => (
            <Button
              key={preset.id}
              type="button"
              variant="outline"
              size="sm"
              className="pearl-branch-control"
              disabled={disabled}
              onClick={() => { if (!disabled) setPendingTemplate(preset); }}
            >
              {text(preset.label, preset.labelEn)}
            </Button>
          ))}
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="pearl-branch-control"
            disabled={disabled}
            onClick={() => applyBulk(visiblePermissions, false, text("مسح كل الصلاحيات الظاهرة", "Clear all shown permissions"))}
          >
            {text("مسح الكل الظاهر", "Clear all shown")}
          </Button>
        </div>

        {pendingTemplate && (
          <div data-template-preview className="pearl-branch-review pearl-branch-template-preview">
            <div className="flex items-start gap-2">
              <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 pearl-branch-warning" aria-hidden="true" />
              <div>
                <p className="text-sm font-semibold text-foreground">{text(uiCopy`معاينة قالب ${uiCopy(pendingTemplate.label)}`, `Preview ${pendingTemplate.labelEn} template`)}</p>
                <p className="text-xs leading-5 text-muted-foreground">{text("لن تُغيَّر المسودة حتى تؤكد التطبيق. الصلاحيات الخاصة بالمالك لا تظهر ولا تتغير.", "The draft will not change until you confirm. Owner-only permissions are neither shown nor changed.")}</p>
              </div>
            </div>
            <PermissionChangeList changes={templateChanges} emptyMessage={text("لا يغيّر هذا القالب المسودة الحالية.", "This template does not change the current draft.")} />
            <div className="flex flex-wrap gap-2">
              <Button type="button" size="sm" disabled={disabled || templateChanges.length === 0} onClick={confirmTemplate}>{text("تأكيد تطبيق القالب", "Confirm apply template")}</Button>
              <Button type="button" size="sm" variant="outline" disabled={disabled} onClick={() => setPendingTemplate(null)}>{text("إلغاء", "Cancel")}</Button>
            </div>
          </div>
        )}

        <div className="relative">
          <Search aria-hidden="true" className="absolute start-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input aria-label={text("ابحث عن صلاحية", "Search permissions")} value={search} onChange={event => setSearch(event.target.value)} className="h-11 ps-10" placeholder={text("ابحث في الصلاحيات أو الفئات", "Search permissions or groups")} />
        </div>

        <div className="flex flex-wrap items-center gap-2" data-filtered-permission-actions>
          <span className="text-xs text-muted-foreground">{searchScope}</span>
          <Button type="button" variant="outline" size="sm" className="pearl-branch-control" disabled={disabled || visiblePermissions.length === 0} onClick={() => applyBulk(visiblePermissions, true, text(uiCopy`تحديد ${searchScope}`, `Select ${searchScope}`))}>
            {text("تحديد النتائج الظاهرة", "Select shown results")}
          </Button>
          <Button type="button" variant="outline" size="sm" className="pearl-branch-control" disabled={disabled || visiblePermissions.length === 0} onClick={() => applyBulk(visiblePermissions, false, text(uiCopy`مسح ${searchScope}`, `Clear ${searchScope}`))}>
            {text("مسح النتائج الظاهرة", "Clear shown results")}
          </Button>
          {lastBulkChange && (
            <Button type="button" variant="ghost" size="sm" className="pearl-branch-control" disabled={disabled} onClick={undoLastBulkChange}>
              <Undo2 className="h-4 w-4" aria-hidden="true" />
              {text("تراجع عن آخر إجراء جماعي", "Undo last bulk action")}
            </Button>
          )}
        </div>

        <p aria-live="polite" data-permission-count={enabledCount} className="text-sm text-muted-foreground">
          {text(uiCopy`${enabledCount} من ${employeeEditableKeys.length} صلاحية مفعّلة`, `${enabledCount} of ${employeeEditableKeys.length} permissions enabled`)}{pendingNote ? ` · ${pendingNote}` : ""}
        </p>
      </div>

      <div className="pearl-branch-groups" data-permission-groups>
        {visibleGroups.length === 0 ? <p className="py-6 text-muted-foreground text-center">{text("لا توجد صلاحيات تطابق البحث", "No permissions match your search")}</p> : (
          <div className="pearl-branch-group-list">
            {visibleGroups.map(group => {
              const selectedCount = group.permissions.filter(permission => value[permission.id]).length;
              const allSelected = selectedCount === group.permissions.length;
              const noSelected = selectedCount === 0;
              const groupState = allSelected ? "true" : noSelected ? "false" : "mixed";
              const groupName = text(group.title, group.titleEn);
              const groupScope = search.trim()
                ? text(uiCopy`النتائج المطابقة الظاهرة في ${groupName}`, `shown matching permissions in ${groupName}`)
                : text(uiCopy`كل صلاحيات ${groupName}`, `all ${groupName} permissions`);
              return (
                <section key={group.title} aria-label={groupName} className="pearl-branch-permission-group">
                  <div className="pearl-branch-group-header">
                    <div>
                      <h3 className="font-semibold text-foreground">{groupName}</h3>
                      <p className="text-xs text-muted-foreground">{groupScope}</p>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="text-xs text-muted-foreground" dir="ltr">{selectedCount}/{group.permissions.length}</span>
                      <label className="pearl-branch-group-toggle">
                        <Checkbox
                        data-permission-group-toggle
                        data-indeterminate={groupState === "mixed" || undefined}
                        aria-label={allSelected ? text(uiCopy`مسح ${groupScope}`, `Clear ${groupScope}`) : text(uiCopy`تحديد ${groupScope}`, `Select ${groupScope}`)}
                        checked={allSelected ? true : noSelected ? false : "indeterminate"}
                        disabled={disabled}
                        onCheckedChange={() => applyBulk(group.permissions, !allSelected, groupScope)}
                      />
                      <span>
                        {allSelected ? text("مسح المجموعة", "Clear group") : text("تحديد المجموعة", "Select group")}
                      </span>
                      </label>
                    </div>
                  </div>
                  <div className="pearl-branch-permission-lanes">
                    {permissionKinds.map(kind => {
                      const permissions = group.permissions.filter(permission => employeePermissionPresentationKind(permission.id) === kind.id);
                      if (permissions.length === 0) return null;
                      const Icon = kind.icon;
                      return <div key={kind.id} className="pearl-branch-permission-lane" data-permission-kind={kind.id}>
                        <h4><Icon aria-hidden="true" />{text(kind.label, kind.labelEn)}</h4>
                        {permissions.map(permission => {
                          const checked = value[permission.id];
                          return <label key={permission.id} data-permission-leaf data-permission-id={permission.id} data-selected={checked} className="pearl-branch-permission-leaf">
                            <Checkbox checked={checked} disabled={disabled} aria-label={text(permission.label, permission.labelEn)} className="mt-1 shrink-0" onCheckedChange={next => { if (!disabled) { setPendingTemplate(null); onChange(setEmployeePermission(value, permission.id, next === true)); } }} />
                            <span className="pearl-branch-permission-copy"><span className="pearl-branch-permission-name">{text(permission.label, permission.labelEn)}</span><span className="pearl-branch-permission-description">{text(permission.description, permission.descriptionEn)}</span>
                              {permission.id === "cashRegisterOperate" && <span className="pearl-branch-permission-caveat">{text("هذا نطاق مفتاح التشغيل وحده؛ أي منح محاسبية إضافية تُراجع مستقلة ولا يلغيها هذا الوصف.", "This describes the operate key alone; review additional accounting grants separately. This description does not restrict those grants.")}</span>}
                            </span>
                          </label>;
                        })}
                      </div>;
                    })}
                  </div>
                </section>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

export function EmployeePermissionsDialog({ account, onClose, onDraftStateChange }: Props) {
  const uiCopy = useDisplayCopy();
  const { locale, setLanguage, text, isRtl } = useWorkspaceLanguage();
  const [draft, setDraft] = useState<EmployeePermissionValues | null>(null);
  const [baseline, setBaseline] = useState<EmployeePermissionValues | null>(null);
  const [loadedForAccount, setLoadedForAccount] = useState<string | null>(null);
  const [reviewingSave, setReviewingSave] = useState(false);
  const [sensitiveConfirmed, setSensitiveConfirmed] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [committing, setCommitting] = useState(false);
  const utils = trpc.useUtils();
  const { data, isLoading, isFetching, isError, refetch } = trpc.permissions.get.useQuery(
    { userId: account.openId },
    { enabled: account.role === "user", refetchOnMount: "always" },
  );
  const save = trpc.permissions.save.useMutation();
  const saving = save.isPending || committing;

  useEffect(() => {
    // Never render or save a previous employee's draft while the target changes.
    setDraft(null);
    setBaseline(null);
    setLoadedForAccount(null);
    setReviewingSave(false);
    setSensitiveConfirmed(false);
    setSaveError(null);
  }, [account.openId]);

  useEffect(() => {
    // Query caches may briefly contain the prior key. Hydrate only a snapshot
    // explicitly identified as this account, and only once for this target.
    if (data && !isFetching && data.userId === account.openId && loadedForAccount !== account.openId) {
      const snapshot = snapshotEmployeePermissions(data);
      setDraft(snapshot);
      setBaseline(snapshot);
      setLoadedForAccount(account.openId);
    }
  }, [account.openId, data, isFetching, loadedForAccount]);

  const changes = draft && baseline ? getEmployeePermissionDiff(baseline, draft) : [];
  const edited = changes.length > 0;
  const sensitiveGrants = changes.filter(change => change.after && Boolean(change.permission.sensitivity));
  const ready = Boolean(draft && baseline && loadedForAccount === account.openId);
  const awaitingMatchingSnapshot = !data || data.userId !== account.openId || !ready;

  useEffect(() => {
    onDraftStateChange?.({ dirty: edited, pending: saving });
  }, [edited, saving, onDraftStateChange]);

  const requestClose = () => {
    if (saving) return;
    if (edited && !window.confirm(text("لديك تغييرات صلاحيات لم تُحفظ. هل تريد تجاهلها؟", "You have unsaved permission changes. Discard them?"))) return;
    onClose();
  };

  const beginSaveReview = () => {
    if (!ready || !edited || saving) return;
    setSaveError(null);
    setSensitiveConfirmed(sensitiveGrants.length === 0);
    setReviewingSave(true);
  };

  const confirmSave = async () => {
    if (!draft || !baseline || !edited || saving || (sensitiveGrants.length > 0 && !sensitiveConfirmed)) return;
    const permissions = buildChangedEmployeePermissionPayload(baseline, draft);
    if (Object.keys(permissions).length === 0) {
      setReviewingSave(false);
      return;
    }
    setSaveError(null);
    try {
      const mutation = save as unknown as { mutate: (input: unknown) => void; mutateAsync?: (input: unknown) => Promise<unknown> };
      const input = { userId: account.openId, permissions };
      // The real tRPC mutation always provides mutateAsync. The fallback keeps
      // older isolated UI mocks compatible without claiming a successful save.
      if (!mutation.mutateAsync) {
        mutation.mutate(input);
        return;
      }
      setCommitting(true);
      await mutation.mutateAsync(input);
      await utils.permissions.get.invalidate({ userId: account.openId });
      setBaseline(draft);
      toast.success(text("حُفظت صلاحيات الموظف، وستُحدّث جلسته عند دخوله مجدداً", "Employee permissions were saved; their session updates on their next sign-in"));
      onClose();
    } catch (error) {
      const message = error instanceof Error ? error.message : text("تعذّر حفظ الصلاحيات؛ بقيت اختياراتك دون تطبيق", "Could not save permissions; your choices remain unapplied");
      setSaveError(message);
      toast.error(message);
    } finally {
      setCommitting(false);
    }
  };

  if (account.role !== "user") return null;

  return (
    <Dialog open onOpenChange={open => { if (!open) requestClose(); }}>
      <DialogContent dir={isRtl ? "rtl" : "ltr"} className="pearl-branch-dialog pearl-branch-grants-dialog max-w-4xl sm:max-w-4xl max-h-[92dvh] overflow-hidden flex flex-col gap-0 bg-card text-foreground border-border p-0">
        <DialogHeader className="pearl-branch-dialog-header">
          <DialogTitle className="flex items-start gap-2 pe-9 text-lg">
            <ShieldCheck className="mt-0.5 w-5 h-5 shrink-0 text-primary" />
            <span className="min-w-0 break-words">{text(uiCopy`صلاحيات ${account.displayName || account.username}`, `Permissions for ${account.displayName || account.username}`)}</span>
          </DialogTitle>
          <div className="flex items-start justify-between gap-3">
            <DialogDescription className={`min-w-0 text-sm leading-6 ${isRtl ? "text-right" : "text-left"}`}>
              {text("حدّد ما يستطيع هذا الموظف رؤيته أو تنفيذه. صلاحيات مدير المتجر ونسخ البيانات لا تُمنح من هنا.", "Choose what this employee can view or do. Store-owner and data-backup permissions cannot be granted here.")}
            </DialogDescription>
            <LanguageChoice locale={locale} onChange={setLanguage} className="pearl-branch-language" disabled={saving} label={text("لغة مساحة العمل", "Workspace language")} />
          </div>
        </DialogHeader>
        {isLoading || (!isError && awaitingMatchingSnapshot) ? (
          <p role="status" className="px-5 py-12 text-center text-muted-foreground">{text("جارٍ تحميل الصلاحيات...", "Loading permissions...")}</p>
        ) : isError || !ready ? (
          <div role="alert" className="px-5 py-8 text-center space-y-3">
            <p>{text("تعذّر تحميل صلاحيات هذا الموظف. لم تُجرَ أي تغييرات.", "Could not load this employee's permissions. No changes were made.")}</p>
            <Button variant="outline" disabled={isFetching} onClick={() => { if (!isFetching) void refetch(); }}>{text("إعادة المحاولة", "Retry")}</Button>
          </div>
        ) : draft ? (
          <>
            <EmployeePermissionsEditor
              value={draft}
              onChange={next => { if (!saving && !reviewingSave) { setDraft(next); setSaveError(null); } }}
              disabled={saving || reviewingSave}
              pendingNote={edited ? text("تغييرات لم تُحفظ", "Unsaved changes") : null}
              sessionKey={account.openId}
              showLanguageControl={false}
            />
            {reviewingSave && (
              <div data-save-review className="pearl-branch-review pearl-branch-save-review">
                <div className="flex items-start gap-2">
                  <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
                  <div>
                    <p className="font-semibold text-foreground">{text("راجع التغييرات قبل الحفظ", "Review changes before saving")}</p>
                    <p className="text-xs leading-5 text-muted-foreground">{text("سيُرسل فقط فرق الصلاحيات القابلة للتفويض؛ لا تُرسل صلاحيات المالك القديمة أو المخفية.", "Only changed delegable permissions are sent; legacy or hidden owner-only permissions are not sent.")}</p>
                  </div>
                </div>
                <PermissionChangeList changes={changes} emptyMessage={text("لا توجد تغييرات للحفظ.", "There are no changes to save.")} />
                {sensitiveGrants.length > 0 && (
                  <label className="pearl-branch-sensitive-confirm">
                    <Checkbox checked={sensitiveConfirmed} disabled={saving} aria-label={text("تأكيد منح صلاحيات المال أو الموارد البشرية", "Confirm financial or HR permission grants")} onCheckedChange={next => setSensitiveConfirmed(next === true)} />
                    <span>{text("أؤكد أنني راجعت منح صلاحيات المال أو الموارد البشرية المدرجة أعلاه.", "I confirm that I reviewed the financial or HR permissions granted above.")}</span>
                  </label>
                )}
                {saveError && <p role="alert" className="text-sm text-destructive">{saveError}</p>}
              </div>
            )}
            <DialogFooter className="pearl-branch-dialog-footer">
              {reviewingSave ? (
                <>
                  <Button type="button" disabled={saving} variant="outline" className="min-h-11" onClick={() => { if (!saving) { setReviewingSave(false); setSensitiveConfirmed(false); } }}>{text("رجوع للمسودة", "Back to draft")}</Button>
                  <Button type="button" disabled={saving || (sensitiveGrants.length > 0 && !sensitiveConfirmed)} className="min-h-11" onClick={() => void confirmSave()}>
                    <Save className="h-4 w-4 me-2" />{saving ? text("جارٍ الحفظ...", "Saving...") : text("تأكيد الحفظ", "Confirm save")}
                  </Button>
                </>
              ) : (
                <>
                  <Button type="button" disabled={saving} variant="outline" className="min-h-11" onClick={requestClose}>{text("إلغاء", "Cancel")}</Button>
                  <Button type="button" disabled={!edited || saving} className="min-h-11" onClick={beginSaveReview}>
                    <Save className="h-4 w-4 me-2" />{text("مراجعة وحفظ الصلاحيات", "Review & save permissions")}
                  </Button>
                </>
              )}
            </DialogFooter>
          </>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
