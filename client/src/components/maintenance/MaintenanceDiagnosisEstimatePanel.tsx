import { useDisplayCopy } from "@/lib/displayCopy";
import { useWorkspaceLeaveGuard } from "@/lib/navigationLeaveGuard";
/**
 * «التشخيص وعرض السعر» workspace for a customer repair.
 *
 * Three linked steps on one window:
 *   1. التشخيص — fixed choices (symptoms, part, severity, cause, checks, work, risks)
 *      composed into readable Arabic text for externalMaintenance.recordDiagnosis.
 *   2. عرض السعر — versioned quote built from the latest diagnosis.
 *   3. قرار الزبون — approval/rejection documented against the sent quote only.
 *
 * Every server rule (lengths, discount ≤ subtotal, Baghdad validity date, the
 * in_progress → awaiting_approval transition, approval only before expiry) is
 * checked here first so staff see a clear Arabic reason instead of a raw error.
 * Server procedures, permissions and totals are unchanged.
 */
import React, { useEffect, useMemo, useState, type ReactNode } from "react";
import { useMaintenanceLocalDraft } from "./MaintenanceLocalLeaveGuard";
import type { inferRouterOutputs } from "@trpc/server";
import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  ClipboardCheck,
  FilePlus2,
  History,
  Info,
  Loader2,
  PackageSearch,
  Plus,
  ReceiptText,
  RotateCcw,
  Send,
  Stethoscope,
  Timer,
  Trash2,
  UserCheck,
  X,
  XCircle,
} from "lucide-react";
import { toast } from "sonner";
import type { AppRouter } from "../../../../server/routers";
import { trpc } from "@/lib/trpc";
import { cn } from "@/lib/utils";
import { usePermissions } from "@/hooks/usePermissions";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
import { businessDate, addBusinessDays } from "@shared/businessDate";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { ServiceUnsavedChangesDialog as UnsavedChangesDialog } from "@/components/maintenance/ServiceUnsavedChangesDialog";
import { CheckMatrix, CheckResultList, ChoiceChips, ChoiceGroup, ChoiceRadios, RadioCards } from "@/components/maintenance/MaintenanceChoiceControls";
import {
  AFFECTED_PART_CHOICES,
  CLOSED_MAINTENANCE_STATUSES,
  DECISION_CHANNELS,
  DEVICE_CHECK_KEYS,
  DIAGNOSIS_NOTE_MAX,
  DURATION_PRESET_DAYS,
  ESTIMATE_ITEM_TYPE_LABELS,
  ESTIMATE_STATUS_LABELS,
  ESTIMATE_STATUS_TONES,
  INTAKE_BODY_LABELS,
  INTAKE_SCREEN_LABELS,
  MAINTENANCE_STATUS_LABELS,
  NO_RISK_VALUE,
  OTHER_REJECTION_VALUE,
  PROPOSED_WORK_CHOICES,
  REJECTION_REASON_CHOICES,
  RISK_CHOICES,
  ROOT_CAUSE_CHOICES,
  SEVERITY_CHOICES,
  SYMPTOM_CHOICES,
  VALIDITY_PRESET_DAYS,
  composeDecisionEvidence,
  composeDiagnosisPayload,
  composeRejectionReason,
  decisionErrors,
  defaultValidUntil,
  diagnosisSelectionErrors,
  effectiveEstimateStatus,
  emptyDecisionForm,
  emptyDiagnosisSelection,
  emptyEstimateDraft,
  estimateDraftErrors,
  estimateTotals,
  formatBaghdadDateTime,
  formatIqd,
  formatYmd,
  inventoryShortages,
  isDecisionDirty,
  isEstimateDraftDirty,
  newItemKey,
  parseChecks,
  parseDiagnosisSelection,
  sendBlockReason,
  statusAfterDecision,
  suggestEstimateFromDiagnosis,
  summarizeChecks,
  toggleChoice,
  type CheckValue,
  type DecisionForm,
  type DeviceCheckKey,
  type DiagnosisSelection,
  type EstimateDraft,
  type EstimateDraftItem,
  type EstimateItemType,
  arabicDays,
  arabicDaysFromNow,
  arabicItems,
  arabicParts,
  inventoryOptionLabel,
} from "@/lib/maintenanceDiagnosis";

type RouterOutputs = inferRouterOutputs<AppRouter>;
type DiagnosisRow = RouterOutputs["externalMaintenance"]["diagnosisList"][number];
type EstimateRow = RouterOutputs["externalMaintenance"]["estimateList"][number];
type InventoryOption = RouterOutputs["externalMaintenance"]["estimateInventoryOptions"][number];
type StepKey = "diagnosis" | "estimate" | "decision";

export type MaintenanceDiagnosisIntake = {
  screenCondition?: string | null;
  bodyCondition?: string | null;
  powersOn?: boolean | null;
  liquidDamage?: boolean | null;
};

type PanelProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  maintenanceId: string | null;
  deviceModel?: string;
  maintenanceStatus?: string;
  customerName?: string | null;
  issueDescription?: string | null;
  intake?: MaintenanceDiagnosisIntake;
  onUpdated: () => void;
};

const messageOf = (error: unknown) => (error instanceof Error && error.message ? error.message : "تعذر تنفيذ العملية، حاول مرة أخرى");

/** Intake facts that are already symptoms; preselected and marked «من الاستلام». */
export function symptomsFromIntake(intake?: MaintenanceDiagnosisIntake): string[] {
  const values: string[] = [];
  if (intake?.powersOn === false) values.push("no_power");
  if (intake?.screenCondition === "cracked") values.push("cracked_screen");
  if (intake?.liquidDamage) values.push("liquid");
  if (intake?.bodyCondition === "dented" || intake?.bodyCondition === "damaged") values.push("body");
  return values;
}

/**
 * Mounted per repair (keyed by id), so choices, quote lines and decision input
 * can never carry over from one customer's device to another.
 */
export function MaintenanceDiagnosisEstimatePanel(props: PanelProps) {
  if (!props.open || !props.maintenanceId) return null;
  return <DiagnosisEstimateWorkspace key={props.maintenanceId} {...props} maintenanceId={props.maintenanceId} />;
}

function DiagnosisEstimateWorkspace({ onOpenChange, maintenanceId, deviceModel, maintenanceStatus, customerName, issueDescription, intake, onUpdated }: PanelProps & { maintenanceId: string }) {
  const uiCopy = useDisplayCopy();
  const { text, isRtl } = useWorkspaceLanguage();
  const { permissions } = usePermissions();
  const utils = trpc.useUtils();
  const today = businessDate();

  const diagnosesQuery = trpc.externalMaintenance.diagnosisList.useQuery({ id: maintenanceId });
  const estimatesQuery = trpc.externalMaintenance.estimateList.useQuery({ id: maintenanceId });
  // The record itself gives the live status after each step (the row snapshot goes stale).
  const bundleQuery = trpc.externalMaintenance.documentBundle.useQuery({ id: maintenanceId });
  const record = bundleQuery.data?.record;
  const liveStatus = record?.status || maintenanceStatus || "";
  const isClosed = CLOSED_MAINTENANCE_STATUSES.includes(liveStatus);
  const canDiagnose = permissions.maintenanceDiagnose && !isClosed;
  const canPrice = permissions.maintenancePrice && !isClosed;
  const inventoryQuery = trpc.externalMaintenance.estimateInventoryOptions.useQuery(undefined, { enabled: canPrice });
  const inventoryOptions = inventoryQuery.data || [];

  const diagnoses = diagnosesQuery.data || [];
  const estimates = estimatesQuery.data || [];
  const latestDiagnosis = diagnoses[0];
  const working = estimates.find((estimate) => estimate.status === "draft" || estimate.status === "sent");
  const sent = estimates.find((estimate) => estimate.status === "sent");
  const approved = estimates.find((estimate) => estimate.status === "approved");
  const latestDecided = estimates.find((estimate) => estimate.status === "approved" || estimate.status === "rejected");
  const complaint = (record?.issueDescription ?? issueDescription ?? "").trim();
  const ownerName = (record?.customerName ?? customerName ?? "").trim();
  const intakeInfo: MaintenanceDiagnosisIntake = record
    ? { screenCondition: record.intakeScreenCondition, bodyCondition: record.intakeBodyCondition, powersOn: record.intakePowersOn, liquidDamage: record.intakeLiquidDamage }
    : intake || {};

  // ---------------------------------------------------------------- step selection
  const listsReady = diagnosesQuery.isSuccess && estimatesQuery.isSuccess;
  const [tab, setTab] = useState<StepKey | null>(null);
  useEffect(() => {
    if (tab || !listsReady) return;
    setTab(sent ? "decision" : diagnoses.length > 0 ? "estimate" : "diagnosis");
  }, [tab, listsReady, sent, diagnoses.length]);

  // ---------------------------------------------------------------- diagnosis form
  const intakeSymptoms = useMemo(() => symptomsFromIntake(intake), [intake?.powersOn, intake?.screenCondition, intake?.liquidDamage, intake?.bodyCondition]);
  const freshSelection = (): DiagnosisSelection => ({ ...emptyDiagnosisSelection(), symptoms: [...intakeSymptoms] });
  const [diagnosisEditing, setDiagnosisEditing] = useState(false);
  const [selection, setSelection] = useState<DiagnosisSelection>(() => ({ ...emptyDiagnosisSelection(), symptoms: symptomsFromIntake(intake) }));
  const [selectionBaseline, setSelectionBaseline] = useState<DiagnosisSelection>(selection);
  const [showDiagnosisErrors, setShowDiagnosisErrors] = useState(false);
  const showDiagnosisForm = canDiagnose && listsReady && (diagnosisEditing || diagnoses.length === 0);
  const diagnosisPayload = useMemo(() => composeDiagnosisPayload(selection, { issueDescription: complaint }), [selection, complaint]);
  const diagnosisErrorsList = diagnosisSelectionErrors(selection);
  const diagnosisDirty = showDiagnosisForm && JSON.stringify(selection) !== JSON.stringify(selectionBaseline);
  const diagnosisUnchanged = Boolean(latestDiagnosis)
    && diagnosisPayload.symptomSummary === latestDiagnosis!.symptomSummary
    && diagnosisPayload.findings === latestDiagnosis!.findings
    && (diagnosisPayload.rootCause || null) === (latestDiagnosis!.rootCause || null)
    && diagnosisPayload.proposedWork === latestDiagnosis!.proposedWork
    && (diagnosisPayload.riskNotes || null) === (latestDiagnosis!.riskNotes || null)
    && JSON.stringify(diagnosisPayload.beforeChecks) === JSON.stringify(parseChecks(latestDiagnosis!.beforeChecks));

  const startDiagnosisVersion = () => {
    const base = latestDiagnosis ? parseDiagnosisSelection(latestDiagnosis) : freshSelection();
    setSelection(base);
    setSelectionBaseline(base);
    setShowDiagnosisErrors(false);
    setDiagnosisEditing(true);
  };
  const cancelDiagnosisVersion = () => {
    const base = freshSelection();
    setSelection(base);
    setSelectionBaseline(base);
    setShowDiagnosisErrors(false);
    setDiagnosisEditing(false);
  };

  // ---------------------------------------------------------------- estimate form
  const [estimateEditing, setEstimateEditing] = useState(false);
  const [draft, setDraft] = useState<EstimateDraft | null>(null);
  const [draftBaseline, setDraftBaseline] = useState<EstimateDraft | null>(null);
  const [draftSource, setDraftSource] = useState<string | null>(null);
  const [showEstimateErrors, setShowEstimateErrors] = useState(false);
  const showEstimateForm = canPrice && listsReady && Boolean(latestDiagnosis) && (estimateEditing || estimates.length === 0);
  const estimateDirty = Boolean(showEstimateForm && draft && draftBaseline && isEstimateDraftDirty(draft, draftBaseline));

  const draftFromDiagnosis = (diagnosis: DiagnosisRow): EstimateDraft => ({
    ...emptyEstimateDraft(today),
    ...suggestEstimateFromDiagnosis(parseDiagnosisSelection(diagnosis), diagnosis.proposedWork),
  });
  // First quote: prefill from the latest diagnosis (and follow a newer diagnosis while untouched).
  useEffect(() => {
    if (!showEstimateForm || !latestDiagnosis) return;
    if (draft && (draftSource === latestDiagnosis.id || (draftBaseline && isEstimateDraftDirty(draft, draftBaseline)))) return;
    const next = draftFromDiagnosis(latestDiagnosis);
    setDraft(next);
    setDraftBaseline(next);
    setDraftSource(latestDiagnosis.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showEstimateForm, latestDiagnosis?.id]);

  /** A revision starts from the newest quote (lines, discount, duration) with a fresh validity date. */
  const startEstimateVersion = () => {
    if (!latestDiagnosis) return;
    const base = estimates[0];
    const next: EstimateDraft = base
      ? {
          scopeSummary: base.scopeSummary,
          discountAmount: base.discountAmount,
          validUntil: defaultValidUntil(today),
          expectedDurationDays: base.expectedDurationDays,
          items: base.items.map((item) => ({
            key: newItemKey(),
            itemType: (["part", "labor", "other"].includes(item.itemType) ? item.itemType : "other") as EstimateItemType,
            inventoryId: item.inventoryId || undefined,
            description: item.description,
            quantity: item.quantity,
            unitPrice: item.unitPrice,
          })),
        }
      : draftFromDiagnosis(latestDiagnosis);
    setDraft(next);
    setDraftBaseline(next);
    setDraftSource(latestDiagnosis.id);
    setShowEstimateErrors(false);
    setEstimateEditing(true);
  };
  const cancelEstimateVersion = () => {
    setEstimateEditing(false);
    setDraft(null);
    setDraftBaseline(null);
    setDraftSource(null);
    setShowEstimateErrors(false);
  };

  // ---------------------------------------------------------------- decision form
  const [decisionForm, setDecisionForm] = useState<DecisionForm>(() => emptyDecisionForm(customerName || ""));
  // The queue row may not carry the name; take it from the live record while the form is untouched.
  useEffect(() => {
    if (!ownerName) return;
    setDecisionForm((current) => (current.decision === null && current.customerName.trim() === "" ? { ...current, customerName: ownerName } : current));
  }, [ownerName]);
  const decisionDirty = Boolean(sent) && canPrice && isDecisionDirty(decisionForm, ownerName);

  // ---------------------------------------------------------------- mutations
  const recordDiagnosis = trpc.externalMaintenance.recordDiagnosis.useMutation();
  const createEstimate = trpc.externalMaintenance.createEstimate.useMutation();
  const sendEstimate = trpc.externalMaintenance.sendEstimate.useMutation();
  const decideEstimate = trpc.externalMaintenance.decideEstimate.useMutation();
  const busy = recordDiagnosis.isPending || createEstimate.isPending || sendEstimate.isPending || decideEstimate.isPending;

  const refresh = async () => {
    await Promise.all([
      utils.externalMaintenance.diagnosisList.invalidate({ id: maintenanceId }),
      utils.externalMaintenance.estimateList.invalidate({ id: maintenanceId }),
      utils.externalMaintenance.documentBundle.invalidate({ id: maintenanceId }),
      canPrice ? utils.externalMaintenance.estimateInventoryOptions.invalidate() : Promise.resolve(),
    ]);
    onUpdated();
  };

  const saveDiagnosis = async () => {
    if (diagnosisErrorsList.length > 0) {
      setShowDiagnosisErrors(true);
      toast.error(diagnosisErrorsList[0]);
      return;
    }
    try {
      const result = await recordDiagnosis.mutateAsync({ id: maintenanceId, ...diagnosisPayload });
      await refresh();
      toast.success(uiCopy`تم حفظ التشخيص — الإصدار ${result.version}`);
      cancelDiagnosisVersion();
      if (permissions.maintenancePrice) setTab("estimate");
    } catch (error) {
      toast.error(messageOf(error));
    }
  };

  const saveEstimate = async () => {
    if (!draft || !latestDiagnosis) return;
    const errors = estimateDraftErrors(draft, today);
    if (errors.length > 0) {
      setShowEstimateErrors(true);
      toast.error(errors[0]);
      return;
    }
    try {
      const result = await createEstimate.mutateAsync({
        id: maintenanceId,
        diagnosisId: latestDiagnosis.id,
        scopeSummary: draft.scopeSummary.trim(),
        items: draft.items.map((item) => ({
          itemType: item.itemType,
          inventoryId: item.itemType === "part" && item.inventoryId ? item.inventoryId : undefined,
          description: item.description.trim(),
          quantity: item.quantity,
          unitPrice: item.unitPrice,
        })),
        discountAmount: draft.discountAmount,
        validUntil: draft.validUntil,
        expectedDurationDays: draft.expectedDurationDays,
      });
      await refresh();
      toast.success(uiCopy`تم حفظ مسودة العرض — الإصدار ${result.version}`);
      cancelEstimateVersion();
    } catch (error) {
      toast.error(messageOf(error));
    }
  };

  const sendDraft = async (estimate: EstimateRow) => {
    try {
      await sendEstimate.mutateAsync({ id: maintenanceId, estimateId: estimate.id });
      await refresh();
      toast.success(uiCopy`أُرسل العرض الإصدار ${estimate.version} — بانتظار قرار الزبون`);
      setDecisionForm(emptyDecisionForm(ownerName));
      setTab("decision");
    } catch (error) {
      toast.error(messageOf(error));
    }
  };

  const saveDecision = async () => {
    if (!sent) return;
    const errors = decisionErrors(decisionForm);
    if (decisionForm.decision === "approved" && effectiveEstimateStatus(sent, today) === "expired") errors.unshift("انتهت صلاحية العرض؛ لا يمكن اعتماده");
    if (errors.length > 0) {
      toast.error(errors[0]);
      return;
    }
    try {
      await decideEstimate.mutateAsync({
        id: maintenanceId,
        estimateId: sent.id,
        decision: decisionForm.decision!,
        customerName: decisionForm.customerName.trim(),
        evidence: composeDecisionEvidence(decisionForm),
        rejectionReason: decisionForm.decision === "rejected" ? composeRejectionReason(decisionForm) : undefined,
      });
      await refresh();
      toast.success(decisionForm.decision === "approved" ? uiCopy`اعتمد الزبون العرض الإصدار ${sent.version}` : uiCopy`سُجّل رفض الزبون للعرض الإصدار ${sent.version}`);
      setDecisionForm(emptyDecisionForm(ownerName));
    } catch (error) {
      toast.error(messageOf(error));
    }
  };

  // ---------------------------------------------------------------- close guard
  const [confirmClose, setConfirmClose] = useState(false);
  const dirty = diagnosisDirty || estimateDirty || decisionDirty;
  useWorkspaceLeaveGuard(dirty, text("لديك تغييرات غير محفوظة. مغادرة الصفحة؟", "You have unsaved changes. Leave this page?"));
  useMaintenanceLocalDraft(dirty, text("لديك تغييرات غير محفوظة. تبديل القسم يتجاهلها؟", "You have unsaved changes. Discard them and switch workspace?"), busy);
  const requestClose = () => {
    if (busy) return;
    if (dirty) {
      setConfirmClose(true);
      return;
    }
    onOpenChange(false);
  };

  // ---------------------------------------------------------------- step notes
  const workingStatus = working ? effectiveEstimateStatus(working, today) : null;
  const diagnosisNote = latestDiagnosis ? `${uiCopy("الإصدار ")}${latestDiagnosis.version}${uiCopy(" محفوظ")}` : uiCopy("لم يُسجَّل بعد");
  const estimateNote = working
    ? `${workingStatus === "expired" ? uiCopy("منتهي الصلاحية") : working.status === "sent" ? uiCopy("مرسل للزبون") : uiCopy("مسودة")}${uiCopy(" · الإصدار ")}${working.version}`
    : approved ? `${uiCopy("معتمد · الإصدار ")}${approved.version}` : estimates[0] ? `${ESTIMATE_STATUS_LABELS[estimates[0].status] ? uiCopy(ESTIMATE_STATUS_LABELS[estimates[0].status]) : estimates[0].status}${uiCopy(" · الإصدار ")}${estimates[0].version}` : uiCopy("لا يوجد عرض");
  const decisionNote = sent ? uiCopy("بانتظار التوثيق") : latestDecided ? (latestDecided.status === "approved" ? uiCopy("وافق الزبون") : uiCopy("رفض الزبون")) : uiCopy("بعد إرسال العرض");

  return (
    <Dialog open onOpenChange={(next) => { if (!next) requestClose(); }}>
      <DialogContent
        dir={isRtl ? "rtl" : "ltr"}
        showCloseButton={false}
        data-dialog-size="workspace"
        className="flex h-[calc(100dvh-2rem)] w-[min(1800px,calc(100vw-2rem))] max-w-none flex-col gap-0 overflow-hidden rounded-2xl p-0 sm:max-w-none max-sm:h-dvh max-sm:w-screen max-sm:rounded-none max-sm:border-0"
        data-testid="maintenance-diagnosis-dialog"
      >
        <DialogHeader className="shrink-0 border-b border-[var(--milon-line)] bg-[var(--milon-header)] px-4 py-3 text-start text-[var(--milon-ink)] pt-[max(0.75rem,env(safe-area-inset-top))] sm:px-6 sm:py-4 lg:px-8">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <DialogTitle className="flex items-center gap-2 text-[1.0625rem] font-bold leading-7 text-[var(--milon-ink)] sm:text-xl lg:text-[1.375rem]">
                <ClipboardCheck className="h-5 w-5 shrink-0 text-[var(--milon-action)]" aria-hidden="true" />
                {text("التشخيص وعرض السعر", "Diagnosis and estimate")}
              </DialogTitle>
              <DialogDescription className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[0.875rem] text-[var(--milon-muted)] lg:text-[0.9375rem]">
                <span className="font-semibold text-[var(--milon-ink)]" dir="auto">{deviceModel || record?.deviceModel || text("جهاز الزبون", "Customer device")}</span>
                {ownerName && <><span aria-hidden="true">·</span><span>{ownerName}</span></>}
                <span aria-hidden="true" className="hidden sm:inline">·</span>
                <span className="hidden sm:inline">{text("كل تعديل ينشئ إصداراً جديداً ويحفظ السابق", "Each change creates a new version and preserves the previous one")}</span>
              </DialogDescription>
            </div>
            <Button type="button" variant="ghost" size="icon" aria-label={text("إغلاق", "Close")} className="shrink-0 text-[var(--milon-ink)] hover:bg-[var(--milon-hover)]" onClick={requestClose} disabled={busy}>
              <X className="h-5 w-5" />
            </Button>
          </div>
        </DialogHeader>

        <ContextStrip status={liveStatus} complaint={complaint} intake={intakeInfo} className="hidden sm:block" />

        {!listsReady ? (
          <div className="flex min-h-64 flex-1 items-center justify-center p-6">
            {diagnosesQuery.isError || estimatesQuery.isError ? (
              <div className="max-w-sm text-center" role="alert">
                <AlertTriangle className="mx-auto h-8 w-8 text-amber-600" aria-hidden="true" />
                <p className="mt-3 font-bold text-foreground">{uiCopy("تعذر تحميل التشخيص وعروض السعر")}</p>
                <p className="mt-1 text-sm text-muted-foreground">{messageOf(diagnosesQuery.error || estimatesQuery.error)}</p>
                <Button type="button" variant="outline" className="mt-4" onClick={() => { void diagnosesQuery.refetch(); void estimatesQuery.refetch(); }}>
                  <RotateCcw className="ms-0 me-2 h-4 w-4" />{uiCopy(" إعادة المحاولة")}</Button>
              </div>
            ) : (
              <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status"><Loader2 className="h-4 w-4 animate-spin" />{uiCopy(" جاري تحميل سجل الجهاز…")}</p>
            )}
          </div>
        ) : (
          <Tabs value={tab || "diagnosis"} onValueChange={(value) => setTab(value as StepKey)} className="flex min-h-0 flex-1 flex-col gap-0" dir="rtl">
            <div className="shrink-0 border-b border-[var(--counter-line)] bg-[var(--counter-bar)] px-2 py-2 sm:px-6 sm:pb-3 sm:pt-2 lg:px-8">
              <TabsList aria-label={uiCopy("مراحل التشخيص وعرض السعر")} className="grid h-auto w-full grid-cols-3 gap-1 rounded-none bg-white p-1 max-[359px]:grid-cols-[1.2fr_1fr_1fr]">
                <StepTrigger value="diagnosis" index={1} title={uiCopy("التشخيص")} shortTitle={uiCopy("التشخيص")} note={diagnosisNote} done={Boolean(latestDiagnosis)} icon={<Stethoscope className="h-4 w-4" />} />
                <StepTrigger value="estimate" index={2} title={uiCopy("عرض السعر")} shortTitle={uiCopy("العرض")} note={estimateNote} done={Boolean(working?.status === "sent" || approved)} icon={<ReceiptText className="h-4 w-4" />} />
                <StepTrigger value="decision" index={3} title={uiCopy("قرار الزبون")} shortTitle={uiCopy("القرار")} note={decisionNote} done={Boolean(!sent && latestDecided)} icon={<UserCheck className="h-4 w-4" />} />
              </TabsList>
            </div>

            <div className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain bg-background" data-testid="maintenance-diagnosis-scroll">
              <ContextStrip status={liveStatus} complaint={complaint} intake={intakeInfo} className="sm:hidden" />
              {isClosed && (
                <Notice tone="neutral" className="mx-4 mt-4 sm:mx-6 lg:mx-8">{uiCopy("سجل الصيانة مغلق (")}{MAINTENANCE_STATUS_LABELS[liveStatus] ? uiCopy(MAINTENANCE_STATUS_LABELS[liveStatus]) : liveStatus}{uiCopy(")؛ يمكن مراجعة التشخيص والعروض فقط.")}</Notice>
              )}

              {/* ------------------------------------------------ step 1 */}
              <TabsContent value="diagnosis" className="m-0">
                {showDiagnosisForm ? (
                  <DiagnosisForm
                    selection={selection}
                    setSelection={setSelection}
                    intakeSymptoms={intakeSymptoms}
                    showErrors={showDiagnosisErrors}
                    payload={diagnosisPayload}
                    errors={diagnosisErrorsList}
                    nextVersion={(latestDiagnosis?.version || 0) + 1}
                    unchanged={diagnosisUnchanged}
                    saving={recordDiagnosis.isPending}
                    disabled={busy}
                    onSave={saveDiagnosis}
                    onCancel={diagnoses.length > 0 ? cancelDiagnosisVersion : undefined}
                    willStartWork={liveStatus === "received"}
                  />
                ) : (
                  <div className="space-y-4 p-4 sm:p-6 lg:px-8">
                    {latestDiagnosis ? (
                      <DiagnosisCard diagnosis={latestDiagnosis} current />
                    ) : (
                      <EmptyStep icon={<Stethoscope className="h-6 w-6" />} title={uiCopy("لا يوجد تشخيص محفوظ")} text={permissions.maintenanceDiagnose ? "سجل الصيانة مغلق؛ لا يمكن إضافة تشخيص." : "صلاحية تسجيل التشخيص غير متاحة لهذا الحساب."} />
                    )}
                    {canDiagnose && latestDiagnosis && (
                      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-dashed border-border bg-card p-4">
                        <p className="text-sm text-muted-foreground">{uiCopy("تغيّر شيء بعد الفحص؟ أنشئ إصداراً جديداً يبدأ من اختيارات الإصدار ")}{latestDiagnosis.version}.</p>
                        <Button type="button" variant="outline" onClick={startDiagnosisVersion} disabled={busy}><FilePlus2 className="me-2 h-4 w-4" />{uiCopy(" إصدار تشخيص جديد")}</Button>
                      </div>
                    )}
                    {!permissions.maintenanceDiagnose && latestDiagnosis && <Notice tone="neutral">{uiCopy("عرض فقط: صلاحية تسجيل التشخيص غير متاحة لهذا الحساب.")}</Notice>}
                  </div>
                )}
                {diagnoses.length > (showDiagnosisForm ? 0 : 1) && (
                  <HistoryList title={uiCopy("إصدارات التشخيص السابقة")} className="px-4 pb-6 sm:px-6 lg:px-8">
                    {diagnoses.slice(showDiagnosisForm ? 0 : 1).map((diagnosis) => <DiagnosisCard key={diagnosis.id} diagnosis={diagnosis} current={diagnosis.id === latestDiagnosis?.id} compact />)}
                  </HistoryList>
                )}
              </TabsContent>

              {/* ------------------------------------------------ step 2 */}
              <TabsContent value="estimate" className="m-0">
                {!latestDiagnosis ? (
                  <div className="p-4 sm:p-6 lg:px-8">
                    <EmptyStep
                      icon={<ReceiptText className="h-6 w-6" />}
                      title={uiCopy("سجّل التشخيص أولاً")}
                      text="عرض السعر يُبنى على آخر إصدار تشخيص حتى يعرف الزبون ما الذي سيُصلح ولماذا."
                      action={<Button type="button" onClick={() => setTab("diagnosis")}><Stethoscope className="me-2 h-4 w-4" />{uiCopy(" الانتقال إلى التشخيص")}</Button>}
                    />
                  </div>
                ) : showEstimateForm && draft ? (
                  <EstimateForm
                    draft={draft}
                    setDraft={setDraft}
                    today={today}
                    diagnosisVersion={latestDiagnosis.version}
                    nextVersion={(estimates[0]?.version || 0) + 1}
                    inventoryOptions={inventoryOptions}
                    inventoryLoading={inventoryQuery.isLoading}
                    showErrors={showEstimateErrors}
                    saving={createEstimate.isPending}
                    disabled={busy}
                    onSave={saveEstimate}
                    onCancel={estimates.length > 0 ? cancelEstimateVersion : undefined}
                    onResetFromDiagnosis={() => { const next = draftFromDiagnosis(latestDiagnosis); setDraft(next); }}
                    replacesSent={Boolean(sent)}
                    replacesDraft={Boolean(working && working.status === "draft")}
                    keepsApproved={approved?.version}
                  />
                ) : (
                  <div className="space-y-4 p-4 sm:p-6 lg:px-8">
                    {working && (
                      <EstimateCard
                        estimate={working}
                        today={today}
                        label={working.status === "sent" ? uiCopy("العرض المرسل") : uiCopy("المسودة الحالية")}
                        footer={working.status === "draft" ? (
                          <DraftActions
                            estimate={working}
                            today={today}
                            liveStatus={liveStatus}
                            canPrice={canPrice}
                            sending={sendEstimate.isPending}
                            disabled={busy}
                            onSend={() => sendDraft(working)}
                            onRevise={startEstimateVersion}
                          />
                        ) : canPrice ? (
                          <div className="flex flex-wrap items-center justify-between gap-3">
                            <p className="text-sm text-muted-foreground">{workingStatus === "expired" ? uiCopy("انتهت صلاحية العرض؛ سجّل رفض الزبون أو أنشئ إصداراً جديداً.") : uiCopy("العرض عند الزبون الآن. وثّق قراره عند وصوله.")}</p>
                            <Button type="button" onClick={() => setTab("decision")}><UserCheck className="me-2 h-4 w-4" />{uiCopy(" توثيق قرار الزبون")}</Button>
                          </div>
                        ) : null}
                      />
                    )}
                    {approved && (
                      <EstimateCard
                        estimate={approved}
                        today={today}
                        label={uiCopy("العرض المعتمد الحالي")}
                        note={working ? `يبقى الإصدار ${approved.version} سارياً حتى يعتمد الزبون الإصدار ${working.version}.` : undefined}
                      />
                    )}
                    {!working && !approved && estimates[0] && <EstimateCard estimate={estimates[0]} today={today} label={uiCopy("آخر عرض")} />}
                    {canPrice && !working && (
                      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-dashed border-border bg-card p-4">
                        <p className="text-sm text-muted-foreground">
                          {approved ? uiCopy("تغيّر نطاق العمل أو السعر؟ أنشئ إصداراً جديداً يحتاج موافقة جديدة.") : "أنشئ إصداراً جديداً مبنياً على التشخيص الإصدار " + latestDiagnosis.version + "."}
                        </p>
                        <Button type="button" variant="outline" onClick={startEstimateVersion} disabled={busy}><FilePlus2 className="me-2 h-4 w-4" />{uiCopy(" إصدار عرض جديد")}</Button>
                      </div>
                    )}
                    {!permissions.maintenancePrice && <Notice tone="neutral">{uiCopy("عرض فقط: صلاحية التسعير غير متاحة لهذا الحساب.")}</Notice>}
                  </div>
                )}
                {(() => {
                  const shownIds = new Set([working?.id, approved?.id, !working && !approved ? estimates[0]?.id : undefined].filter(Boolean));
                  const history = showEstimateForm ? estimates : estimates.filter((estimate) => !shownIds.has(estimate.id));
                  return history.length > 0 ? (
                    <HistoryList title={uiCopy("سجل إصدارات العرض")} className="px-4 pb-6 sm:px-6 lg:px-8">
                      {history.map((estimate) => <EstimateCard key={estimate.id} estimate={estimate} today={today} compact />)}
                    </HistoryList>
                  ) : null;
                })()}
              </TabsContent>

              {/* ------------------------------------------------ step 3 */}
              <TabsContent value="decision" className="m-0">
                {sent ? (
                  <DecisionStep
                    estimate={sent}
                    today={today}
                    form={decisionForm}
                    setForm={setDecisionForm}
                    canDecide={canPrice}
                    liveStatus={liveStatus}
                    saving={decideEstimate.isPending}
                    disabled={busy}
                    onSave={saveDecision}
                  />
                ) : (
                  <div className="space-y-4 p-4 sm:p-6 lg:px-8">
                    {working?.status === "draft" ? (
                      <EmptyStep
                        icon={<Send className="h-6 w-6" />}
                        title={uiCopy("أرسل العرض أولاً")}
                        text={`المسودة الإصدار ${working.version} لم تُرسل للزبون بعد. القرار يُوثَّق على العرض المرسل فقط.`}
                        action={<Button type="button" onClick={() => setTab("estimate")}><ReceiptText className="me-2 h-4 w-4" />{uiCopy(" الانتقال إلى عرض السعر")}</Button>}
                      />
                    ) : latestDecided ? (
                      <EstimateCard estimate={latestDecided} today={today} label={latestDecided.status === "approved" ? uiCopy("آخر قرار: موافقة") : uiCopy("آخر قرار: رفض")} />
                    ) : (
                      <EmptyStep icon={<UserCheck className="h-6 w-6" />} title={uiCopy("لا يوجد عرض بانتظار القرار")} text="بعد إرسال عرض السعر للزبون تُسجَّل موافقته أو رفضه هنا مع قناة التوثيق." />
                    )}
                    {latestDecided?.status === "rejected" && liveStatus === "received" && canDiagnose && (
                      <Notice tone="info">{uiCopy("رفض الزبون العرض وعاد الجهاز إلى «مستلم». لعرض جديد: سجّل إصدار تشخيص جديد ثم أنشئ العرض وأرسله.")}</Notice>
                    )}
                  </div>
                )}
              </TabsContent>
            </div>
          </Tabs>
        )}
      </DialogContent>
      <UnsavedChangesDialog
        open={confirmClose}
        onCancel={() => setConfirmClose(false)}
        onConfirm={() => { setConfirmClose(false); onOpenChange(false); }}
      />
    </Dialog>
  );
}

// ==================================================================== layout parts

function StepTrigger({ value, index, title, shortTitle, note, done, icon }: { value: StepKey; index: number; title: string; shortTitle: string; note: string; done: boolean; icon: ReactNode }) {
  return (
    <TabsTrigger
      value={value}
      data-step={value}
      aria-label={`${index}. ${title} — ${note}`}
      className="group h-auto min-h-12 min-w-0 flex-col items-stretch justify-start gap-0.5 whitespace-normal rounded-none px-2 py-1.5 text-start max-[359px]:px-1.5 sm:min-h-14 sm:py-2 data-[state=active]:bg-[#112b4f] data-[state=active]:text-white sm:flex-row sm:items-center sm:gap-2.5 sm:px-3"
    >
      <span
        aria-hidden="true"
        className={cn(
          "hidden h-8 w-8 shrink-0 items-center justify-center rounded-full border text-[0.8125rem] font-bold sm:flex",
          done ? "border-emerald-600 bg-emerald-600 text-white" : "border-border bg-background text-muted-foreground group-data-[state=active]:border-primary group-data-[state=active]:bg-primary group-data-[state=active]:text-primary-foreground",
        )}
      >
        {done ? <CheckCircle2 className="h-4 w-4" /> : index}
      </span>
      <span className="min-w-0">
        <span className="flex items-center gap-1 whitespace-nowrap text-[0.875rem] font-bold leading-5 text-foreground max-[359px]:gap-0.5 max-[359px]:text-[0.8125rem] sm:gap-1.5 sm:text-[0.9375rem]">
          <span className={cn("sm:hidden", done ? "text-emerald-700" : "")}>{done ? "✓" : `${index}.`}</span>
          <span className="hidden text-muted-foreground group-data-[state=active]:text-[#b65422] sm:inline">{icon}</span>
          <span className="sm:hidden">{shortTitle}</span>
          <span className="hidden sm:inline">{title}</span>
        </span>
        <span className="line-clamp-2 text-[0.75rem] font-medium leading-[1.125rem] text-muted-foreground max-[359px]:text-[0.6875rem] sm:block sm:truncate sm:leading-5">{note}</span>
      </span>
    </TabsTrigger>
  );
}

function ContextStrip({ status, complaint, intake, className }: { status: string; complaint: string; intake: MaintenanceDiagnosisIntake; className?: string }) {
  const uiCopy = useDisplayCopy();
  const facts = [
    intake.screenCondition ? `${uiCopy("الشاشة: ")}${INTAKE_SCREEN_LABELS[intake.screenCondition] ? uiCopy(INTAKE_SCREEN_LABELS[intake.screenCondition]) : intake.screenCondition}` : null,
    intake.bodyCondition ? `${uiCopy("الهيكل: ")}${INTAKE_BODY_LABELS[intake.bodyCondition] ? uiCopy(INTAKE_BODY_LABELS[intake.bodyCondition]) : intake.bodyCondition}` : null,
    intake.powersOn === true ? uiCopy("يعمل عند الاستلام") : intake.powersOn === false ? uiCopy("لا يعمل عند الاستلام") : null,
    intake.liquidDamage ? uiCopy("آثار سوائل") : null,
  ].filter(Boolean) as string[];
  return (
    <div className={cn("shrink-0 border-b border-border bg-[#fbfaf7] px-4 py-3 dark:bg-card sm:px-6", className)} data-testid="maintenance-diagnosis-context">
      <div className="flex flex-wrap items-center gap-2">
        <span className="inline-flex items-center rounded-full border border-[#112b4f]/15 bg-[#112b4f]/[0.06] px-2.5 py-0.5 text-[0.75rem] font-bold text-[#112b4f] dark:text-foreground">{uiCopy("الحالة: ")}{MAINTENANCE_STATUS_LABELS[status] ? uiCopy(MAINTENANCE_STATUS_LABELS[status]) : status || "—"}
        </span>
        {facts.map((fact) => <span key={fact} className="inline-flex rounded-full border border-border bg-background px-2.5 py-0.5 text-[0.75rem] font-medium text-muted-foreground">{fact}</span>)}
      </div>
      {complaint && (
        <p className="mt-2 line-clamp-2 text-[0.875rem] leading-6 text-foreground">
          <span className="font-bold text-muted-foreground">{uiCopy("شكوى الزبون: ")}</span>{complaint}
        </p>
      )}
    </div>
  );
}

function Notice({ tone, children, className }: { tone: "info" | "warning" | "danger" | "neutral" | "success"; children: ReactNode; className?: string }) {
  const tones = {
    info: "border-sky-200 bg-sky-50 text-sky-900 dark:border-sky-900 dark:bg-sky-950/30 dark:text-sky-200",
    warning: "border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-200",
    danger: "border-red-200 bg-red-50 text-red-800 dark:border-red-900 dark:bg-red-950/30 dark:text-red-200",
    neutral: "border-border bg-muted/60 text-foreground",
    success: "border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-200",
  } as const;
  const Icon = tone === "danger" || tone === "warning" ? AlertTriangle : tone === "success" ? CheckCircle2 : Info;
  return (
    <div className={cn("flex items-start gap-2 rounded-xl border px-3 py-2.5 text-[0.875rem] leading-6", tones[tone], className)} role={tone === "danger" ? "alert" : undefined}>
      <Icon className="mt-1 h-4 w-4 shrink-0" aria-hidden="true" />
      <div className="min-w-0">{children}</div>
    </div>
  );
}

function EmptyStep({ icon, title, text, action }: { icon: ReactNode; title: string; text: string; action?: ReactNode }) {
  return (
    <div className="rounded-2xl border border-dashed border-border bg-card px-5 py-8 text-center">
      <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[#f4ede4] text-[#8e551f]" aria-hidden="true">{icon}</span>
      <p className="mt-3 text-base font-bold text-foreground">{title}</p>
      <p className="mx-auto mt-1 max-w-md text-sm leading-6 text-muted-foreground">{text}</p>
      {action && <div className="mt-4 flex justify-center">{action}</div>}
    </div>
  );
}

function HistoryList({ title, children, className }: { title: string; children: ReactNode; className?: string }) {
  const uiCopy = useDisplayCopy();
  return (
    <details className={cn("group", className)}>
      <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-xl px-1 text-[0.9375rem] font-bold text-foreground marker:hidden focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/45">
        <History className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
        {title}
        <span className="text-xs font-medium text-muted-foreground group-open:hidden">{uiCopy("(اضغط للعرض)")}</span>
      </summary>
      <div className="mt-2 space-y-3">{children}</div>
    </details>
  );
}

function StickyBar({ children }: { children: ReactNode }) {
  return (
    <div className="sticky bottom-0 z-10 border-t border-border bg-card/95 px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] shadow-[0_-10px_24px_-22px_rgb(17_43_79/0.7)] backdrop-blur supports-[backdrop-filter]:bg-card/85 sm:px-6 lg:px-8">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">{children}</div>
    </div>
  );
}

function Field({ label, value, className }: { label: string; value: ReactNode; className?: string }) {
  return (
    <div className={cn("min-w-0", className)}>
      <dt className="text-[0.75rem] font-semibold text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 whitespace-pre-line break-words text-[0.875rem] leading-6 text-foreground">{value}</dd>
    </div>
  );
}

// ==================================================================== step 1: diagnosis

function DiagnosisForm({ selection, setSelection, intakeSymptoms, showErrors, payload, errors, nextVersion, unchanged, saving, disabled, onSave, onCancel, willStartWork }: {
  selection: DiagnosisSelection;
  setSelection: (updater: (current: DiagnosisSelection) => DiagnosisSelection) => void;
  intakeSymptoms: string[];
  showErrors: boolean;
  payload: ReturnType<typeof composeDiagnosisPayload>;
  errors: string[];
  nextVersion: number;
  unchanged: boolean;
  saving: boolean;
  disabled: boolean;
  onSave: () => void;
  onCancel?: () => void;
  willStartWork: boolean;
}) {
  const uiCopy = useDisplayCopy();
  const checks = summarizeChecks(selection.beforeChecks);
  const setCheck = (key: DeviceCheckKey, value: CheckValue) => setSelection((current) => ({ ...current, beforeChecks: { ...current.beforeChecks, [key]: value } }));
  const setAllChecks = (value: CheckValue) => setSelection((current) => ({ ...current, beforeChecks: Object.fromEntries(DEVICE_CHECK_KEYS.map((key) => [key, value])) as DiagnosisSelection["beforeChecks"] }));
  const fieldError = (condition: boolean, message: string) => (showErrors && condition ? message : null);
  return (
    <>
      <div className="grid gap-4 p-4 sm:p-6 lg:grid-cols-[minmax(0,1fr)_20rem] lg:gap-5 lg:px-8 2xl:grid-cols-[minmax(0,1fr)_24rem]">
        <div className="grid min-w-0 content-start gap-3 xl:grid-cols-2" data-testid="diagnosis-choices">
          <div className="flex flex-wrap items-end justify-between gap-2 px-1 xl:col-span-2">
            <div>
              <h3 className="text-base font-bold text-foreground">{uiCopy("التشخيص الفني المنظم")}</h3>
              <p className="mt-0.5 text-[0.8125rem] text-muted-foreground">{uiCopy("اختر من القوائم؛ يُكتب التشخيص تلقائياً بصيغة موحدة يفهمها الزبون والفني.")}</p>
            </div>
            <span className="text-[0.75rem] font-semibold text-muted-foreground">{uiCopy("الحقول المعلّمة ")}<span className="text-[#b65422]">*</span>{uiCopy(" مطلوبة")}</span>
          </div>
          <ChoiceGroup id="dx-symptoms" title={uiCopy("الأعراض الظاهرة")} required hint={uiCopy("اختر كل ما ينطبق. المعلَّم «من الاستلام» مأخوذ من فحص الاستلام.")} error={fieldError(selection.symptoms.length === 0, "اختر عَرَضاً واحداً على الأقل")} className="min-w-0">
            <ChoiceChips name="dx-symptoms" choices={SYMPTOM_CHOICES} values={selection.symptoms} autoValues={intakeSymptoms} disabled={disabled} onToggle={(value) => setSelection((current) => ({ ...current, symptoms: toggleChoice(current.symptoms, value) }))} />
          </ChoiceGroup>

          <ChoiceGroup id="dx-parts" title={uiCopy("القطع المتأثرة")} hint={uiCopy("القطع التي ثبت فيها الخلل بعد الفحص.")} className="min-w-0">
            <ChoiceChips name="dx-parts" choices={AFFECTED_PART_CHOICES} values={selection.affectedParts} disabled={disabled} onToggle={(value) => setSelection((current) => ({ ...current, affectedParts: toggleChoice(current.affectedParts, value) }))} />
          </ChoiceGroup>

          <div className="grid gap-3 md:grid-cols-2 xl:col-span-2">
            <ChoiceGroup id="dx-severity" title={uiCopy("شدة العطل")} required error={fieldError(!selection.severity, "حدّد شدة العطل")}>
              <RadioCards
                name="dx-severity"
                columns={3}
                choices={SEVERITY_CHOICES}
                value={selection.severity}
                disabled={disabled}
                onChange={(value) => setSelection((current) => ({ ...current, severity: value as DiagnosisSelection["severity"] }))}
              />
            </ChoiceGroup>
            <ChoiceGroup id="dx-cause" title={uiCopy("السبب المرجح")} required error={fieldError(!selection.rootCause, "اختر السبب المرجح")}>
              <ChoiceRadios name="dx-cause" choices={ROOT_CAUSE_CHOICES} value={selection.rootCause} disabled={disabled} onChange={(value) => setSelection((current) => ({ ...current, rootCause: value }))} />
            </ChoiceGroup>
          </div>

          <ChoiceGroup
            id="dx-checks"
            className="xl:col-span-2"
            title={uiCopy("فحوص ما قبل الإصلاح")}
            required
            hint={uiCopy("سجّل حالة كل وظيفة قبل فتح الجهاز؛ تُقارن لاحقاً بفحص QA.")}
            aside={
              <div className="flex flex-wrap gap-1.5">
                <Button type="button" size="sm" variant="outline" className="h-8 text-[0.8125rem]" onClick={() => setAllChecks("pass")} disabled={disabled}>{uiCopy("الكل سليم")}</Button>
                <Button type="button" size="sm" variant="ghost" className="h-8 text-[0.8125rem]" onClick={() => setAllChecks("not_tested")} disabled={disabled}><RotateCcw className="me-1 h-3.5 w-3.5" />{uiCopy(" إعادة الضبط")}</Button>
              </div>
            }
          >
            <CheckMatrix idPrefix="dx-check" checks={selection.beforeChecks} onChange={setCheck} disabled={disabled} />
            <p className="mt-3 text-[0.8125rem] text-muted-foreground" aria-live="polite">{uiCopy("سليم ")}{checks.pass}{uiCopy(" · خلل ")}{checks.fail}{uiCopy(" · لم يُفحص ")}{checks.not_tested}
            </p>
          </ChoiceGroup>

          <ChoiceGroup id="dx-work" title={uiCopy("العمل المقترح")} required hint={uiCopy("يُستخدم لاقتراح بنود عرض السعر تلقائياً.")} error={fieldError(selection.proposedWork.length === 0, "اختر العمل المقترح")} className="min-w-0">
            <ChoiceChips name="dx-work" choices={PROPOSED_WORK_CHOICES} values={selection.proposedWork} disabled={disabled} onToggle={(value) => setSelection((current) => ({ ...current, proposedWork: toggleChoice(current.proposedWork, value) }))} />
          </ChoiceGroup>

          <ChoiceGroup id="dx-risks" title={uiCopy("مخاطر يجب إبلاغ الزبون بها")} hint={uiCopy("تظهر للزبون مع عرض السعر.")} className="min-w-0">
            <ChoiceChips name="dx-risks" choices={RISK_CHOICES} values={selection.risks} disabled={disabled} onToggle={(value) => setSelection((current) => ({ ...current, risks: toggleChoice(current.risks, value, NO_RISK_VALUE) }))} />
          </ChoiceGroup>

          <div className="rounded-2xl border border-border bg-card p-4 sm:p-5 xl:col-span-2">
            <div className="flex items-baseline justify-between gap-2">
              <Label htmlFor="dx-note" className="text-[0.9375rem] font-bold">{uiCopy("ملاحظة الفني ")}<span className="ms-1 text-xs font-medium text-muted-foreground">{uiCopy("اختياري")}</span></Label>
              <span className={cn("text-xs tabular-nums", selection.technicianNote.length > DIAGNOSIS_NOTE_MAX ? "font-bold text-red-600" : "text-muted-foreground")} dir="ltr">{selection.technicianNote.length}/{DIAGNOSIS_NOTE_MAX}</span>
            </div>
            <Textarea
              id="dx-note"
              className="mt-2 min-h-20"
              value={selection.technicianNote}
              maxLength={DIAGNOSIS_NOTE_MAX + 200}
              placeholder={uiCopy("تفصيل لا تغطيه الاختيارات، مثل رقم القطعة أو قراءة جهاز القياس.")}
              disabled={disabled}
              onChange={(event) => { const value = event.target.value; setSelection((current) => ({ ...current, technicianNote: value })); }}
            />
          </div>
        </div>

        <aside className="min-w-0 lg:sticky lg:top-4 lg:self-start" aria-label={uiCopy("ملخص التشخيص قبل الحفظ")} data-testid="diagnosis-preview">
          <div className="rounded-2xl border border-border bg-card p-4">
            <p className="text-[0.9375rem] font-bold text-foreground">{uiCopy("ما سيُسجَّل في الإصدار ")}{nextVersion}</p>
            <dl className="mt-3 space-y-3">
              <Field label={uiCopy("الأعراض")} value={payload.symptomSummary.replace(/^الأعراض: /, "") || "—"} />
              <Field label={uiCopy("النتائج")} value={payload.findings} />
              <Field label={uiCopy("السبب المرجح")} value={payload.rootCause || "—"} />
              <Field label={uiCopy("العمل المقترح")} value={selection.proposedWork.length ? payload.proposedWork : "—"} />
              <Field label={uiCopy("المخاطر")} value={payload.riskNotes || "—"} />
            </dl>
          </div>
          {showErrors && errors.length > 0 && (
            <Notice tone="warning" className="mt-3">
              <p className="font-bold">{uiCopy("أكمل قبل الحفظ:")}</p>
              <ul className="mt-1 list-disc ps-4">{errors.map((error) => <li key={error}>{error}</li>)}</ul>
            </Notice>
          )}
          {willStartWork && <Notice tone="info" className="mt-3">{uiCopy("حفظ أول تشخيص ينقل الجهاز من «مستلم» إلى «قيد العمل».")}</Notice>}
        </aside>
      </div>
      <StickyBar>
        <p className="text-[0.8125rem] text-muted-foreground">
          {unchanged ? uiCopy("الاختيارات مطابقة للإصدار الحالي؛ غيّر شيئاً لإنشاء إصدار جديد.") : errors.length > 0 ? uiCopy`متبقٍ ${errors.length} من الحقول المطلوبة` : uiCopy("جاهز للحفظ. لا يمكن تعديل إصدار بعد حفظه.")}
        </p>
        <div className="flex gap-2">
          {onCancel && <Button type="button" variant="outline" className="flex-1 sm:flex-none" onClick={onCancel} disabled={disabled}>{uiCopy("إلغاء")}</Button>}
          <Button type="button" className="flex-1 sm:flex-none" onClick={onSave} disabled={disabled || unchanged} data-testid="save-diagnosis">
            {saving ? <Loader2 className="me-2 h-4 w-4 animate-spin" /> : <FilePlus2 className="me-2 h-4 w-4" />}{uiCopy("حفظ التشخيص · الإصدار ")}{nextVersion}
          </Button>
        </div>
      </StickyBar>
    </>
  );
}

function DiagnosisCard({ diagnosis, current, compact }: { diagnosis: DiagnosisRow; current?: boolean; compact?: boolean }) {
  const uiCopy = useDisplayCopy();
  const checks = parseChecks(diagnosis.beforeChecks);
  const summary = checks ? summarizeChecks(checks) : null;
  return (
    <article className={cn("rounded-2xl border bg-card p-4 sm:p-5", current && !compact ? "border-[#112b4f]/25 shadow-[0_10px_30px_-26px_rgb(17_43_79/0.9)]" : "border-border")} data-testid="diagnosis-card" data-version={diagnosis.version}>
      <header className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Stethoscope className="h-4 w-4 text-[#b65422]" aria-hidden="true" />
          <h3 className="text-[0.9375rem] font-bold text-foreground">{uiCopy("التشخيص · الإصدار ")}{diagnosis.version}</h3>
          {current && <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[0.75rem] font-bold text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300">{uiCopy("الحالي")}</span>}
        </div>
        <span className="text-[0.8125rem] text-muted-foreground" dir="ltr">{formatBaghdadDateTime(diagnosis.createdAt)}</span>
      </header>
      <dl className={cn("mt-3 grid gap-3", !compact && "sm:grid-cols-2")}>
        <Field label={uiCopy("الأعراض")} value={diagnosis.symptomSummary} className={!compact ? "sm:col-span-2" : undefined} />
        <Field label={uiCopy("النتائج")} value={diagnosis.findings} className={!compact ? "sm:col-span-2" : undefined} />
        <Field label={uiCopy("السبب المرجح")} value={diagnosis.rootCause || "—"} />
        <Field label={uiCopy("العمل المقترح")} value={diagnosis.proposedWork} />
        {diagnosis.riskNotes && <Field label={uiCopy("المخاطر")} value={diagnosis.riskNotes} className={!compact ? "sm:col-span-2" : undefined} />}
      </dl>
      {checks && (
        <div className="mt-3 border-t border-border pt-3">
          <p className="mb-2 text-[0.75rem] font-semibold text-muted-foreground">{uiCopy("فحوص ما قبل الإصلاح · سليم ")}{summary!.pass}{uiCopy(" · خلل ")}{summary!.fail}{uiCopy(" · لم يُفحص ")}{summary!.not_tested}</p>
          <CheckResultList checks={checks} />
        </div>
      )}
    </article>
  );
}

// ==================================================================== step 2: estimate

function EstimateForm({ draft, setDraft, today, diagnosisVersion, nextVersion, inventoryOptions, inventoryLoading, showErrors, saving, disabled, onSave, onCancel, onResetFromDiagnosis, replacesSent, replacesDraft, keepsApproved }: {
  draft: EstimateDraft;
  setDraft: (updater: (current: EstimateDraft | null) => EstimateDraft | null) => void;
  today: string;
  diagnosisVersion: number;
  nextVersion: number;
  inventoryOptions: InventoryOption[];
  inventoryLoading: boolean;
  showErrors: boolean;
  saving: boolean;
  disabled: boolean;
  onSave: () => void;
  onCancel?: () => void;
  onResetFromDiagnosis: () => void;
  replacesSent: boolean;
  replacesDraft: boolean;
  keepsApproved?: number;
}) {
  const uiCopy = useDisplayCopy();
  const totals = estimateTotals(draft.items, draft.discountAmount);
  const errors = estimateDraftErrors(draft, today);
  const shortages = inventoryShortages(draft.items, inventoryOptions);
  const patch = (value: Partial<EstimateDraft>) => setDraft((current) => (current ? { ...current, ...value } : current));
  const patchItem = (key: string, value: Partial<EstimateDraftItem>) => setDraft((current) => (current ? { ...current, items: current.items.map((item) => (item.key === key ? { ...item, ...value } : item)) } : current));
  const removeItem = (key: string) => setDraft((current) => (current ? { ...current, items: current.items.filter((item) => item.key !== key) } : current));
  const addItem = (itemType: EstimateItemType) => setDraft((current) => (current ? { ...current, items: [...current.items, { key: newItemKey(), itemType, description: itemType === "labor" ? uiCopy("أجور عمل") : "", quantity: 1, unitPrice: 0 }] } : current));
  const validityDays = Math.round((Date.parse(`${draft.validUntil}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
  const discountError = draft.discountAmount > totals.subtotal ? "الخصم أكبر من إجمالي البنود" : null;

  return (
    <>
      <div className="grid gap-4 p-4 sm:p-6 lg:grid-cols-[minmax(0,1fr)_20rem] lg:gap-5 lg:px-8 2xl:grid-cols-[minmax(0,1fr)_24rem]">
        <div className="min-w-0 space-y-3" data-testid="estimate-form">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-[0.875rem] text-muted-foreground">{uiCopy("مبني على ")}<strong className="text-foreground">{uiCopy("التشخيص الإصدار ")}{diagnosisVersion}</strong></p>
            <Button type="button" variant="ghost" size="sm" className="h-8 text-[0.8125rem]" onClick={onResetFromDiagnosis} disabled={disabled}><RotateCcw className="me-1 h-3.5 w-3.5" />{uiCopy(" اقتراح البنود من التشخيص")}</Button>
          </div>
          {replacesSent && <Notice tone="warning">{uiCopy("يوجد عرض مرسل للزبون. حفظ هذا الإصدار يلغي العرض المرسل ويعيد الجهاز إلى «قيد العمل»، ثم ترسل الإصدار الجديد.")}</Notice>}
          {!replacesSent && replacesDraft && <Notice tone="info">{uiCopy("المسودة السابقة غير المرسلة تصبح «إصداراً سابقاً» عند الحفظ.")}</Notice>}
          {keepsApproved && <Notice tone="info">{uiCopy("العرض المعتمد الإصدار ")}{keepsApproved}{uiCopy(" يبقى سارياً حتى يوافق الزبون على هذا الإصدار.")}</Notice>}

          <div className="rounded-2xl border border-border bg-card p-4 sm:p-5">
            <div className="flex items-baseline justify-between gap-2">
              <Label htmlFor="estimate-scope" className="text-[0.9375rem] font-bold">{uiCopy("نطاق العمل للزبون ")}<span className="text-[#b65422]" aria-hidden="true">*</span></Label>
              <span className="text-xs tabular-nums text-muted-foreground" dir="ltr">{draft.scopeSummary.trim().length}/4000</span>
            </div>
            <Textarea id="estimate-scope" className="mt-2 min-h-20" value={draft.scopeSummary} maxLength={4000} disabled={disabled} onChange={(event) => patch({ scopeSummary: event.target.value })} aria-invalid={showErrors && draft.scopeSummary.trim().length < 3} />
            {showErrors && draft.scopeSummary.trim().length < 3 && <p className="mt-1.5 text-[0.8125rem] font-medium text-amber-800">{uiCopy("اكتب نطاق العمل (3 أحرف على الأقل)")}</p>}
          </div>

          <div className="rounded-2xl border border-border bg-card p-4 sm:p-5">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <p className="text-[0.9375rem] font-bold text-foreground">{uiCopy("بنود العرض ")}<span className="text-[#b65422]" aria-hidden="true">*</span></p>
              <div className="flex flex-wrap gap-1.5">
                <Button type="button" size="sm" variant="outline" className="h-8 text-[0.8125rem]" onClick={() => addItem("part")} disabled={disabled || draft.items.length >= 100}><Plus className="me-1 h-3.5 w-3.5" />{uiCopy(" قطعة")}</Button>
                <Button type="button" size="sm" variant="outline" className="h-8 text-[0.8125rem]" onClick={() => addItem("labor")} disabled={disabled || draft.items.length >= 100}><Plus className="me-1 h-3.5 w-3.5" />{uiCopy(" أجور عمل")}</Button>
                <Button type="button" size="sm" variant="ghost" className="h-8 text-[0.8125rem]" onClick={() => addItem("other")} disabled={disabled || draft.items.length >= 100}><Plus className="me-1 h-3.5 w-3.5" />{uiCopy(" أخرى")}</Button>
              </div>
            </div>
            <ol className="space-y-2.5">
              {draft.items.map((item, index) => (
                <EstimateItemRow
                  key={item.key}
                  item={item}
                  index={index}
                  options={inventoryOptions}
                  optionsLoading={inventoryLoading}
                  showErrors={showErrors}
                  disabled={disabled}
                  canRemove={draft.items.length > 1}
                  onChange={(value) => patchItem(item.key, value)}
                  onRemove={() => removeItem(item.key)}
                />
              ))}
            </ol>
          </div>

          <div className="grid gap-3 md:grid-cols-2">
            <ChoiceGroup id="estimate-validity" title={uiCopy("صالح لغاية")} required hint={validityDays >= 0 ? uiCopy`ينتهي ${arabicDaysFromNow(validityDays)} — ${formatYmd(draft.validUntil)} (بتوقيت بغداد)` : undefined} error={showErrors && (!draft.validUntil || draft.validUntil < today) ? "تاريخ الصلاحية يجب أن يكون اليوم أو بعده" : null}>
              <ChoiceRadios
                name="estimate-validity"
                choices={VALIDITY_PRESET_DAYS.map((days) => ({ value: addBusinessDays(today, days), label: arabicDays(days) }))}
                value={draft.validUntil}
                disabled={disabled}
                onChange={(value) => patch({ validUntil: value })}
              />
              <Label htmlFor="estimate-valid-until" className="mt-3 block text-[0.8125rem] text-muted-foreground">{uiCopy("أو تاريخ محدد")}</Label>
              <Input id="estimate-valid-until" type="date" dir="ltr" className="mt-1 text-start" min={today} value={draft.validUntil} disabled={disabled} onChange={(event) => patch({ validUntil: event.target.value })} />
            </ChoiceGroup>
            <ChoiceGroup id="estimate-duration" title={uiCopy("مدة الإنجاز المتوقعة")} required hint={uiCopy("بعد موافقة الزبون وتوفر القطع.")} error={showErrors && (!Number.isInteger(draft.expectedDurationDays) || draft.expectedDurationDays < 1 || draft.expectedDurationDays > 365) ? "المدة من 1 إلى 365 يوماً" : null}>
              <ChoiceRadios
                name="estimate-duration"
                choices={DURATION_PRESET_DAYS.map((days) => ({ value: String(days), label: arabicDays(days) }))}
                value={String(draft.expectedDurationDays)}
                disabled={disabled}
                onChange={(value) => patch({ expectedDurationDays: Number(value) })}
              />
              <Label htmlFor="estimate-duration-days" className="mt-3 block text-[0.8125rem] text-muted-foreground">{uiCopy("أو عدد أيام")}</Label>
              <Input id="estimate-duration-days" type="number" inputMode="numeric" dir="ltr" className="mt-1 text-start" min={1} max={365} step={1} value={Number.isFinite(draft.expectedDurationDays) ? draft.expectedDurationDays : ""} disabled={disabled} onChange={(event) => patch({ expectedDurationDays: Math.trunc(Number(event.target.value)) })} />
            </ChoiceGroup>
          </div>
        </div>

        <aside className="min-w-0 space-y-3 lg:sticky lg:top-4 lg:self-start" aria-label={uiCopy("إجماليات العرض")} data-testid="estimate-totals">
          <div className="rounded-2xl border border-border bg-card p-4">
            <p className="text-[0.9375rem] font-bold text-foreground">{uiCopy("إجمالي الإصدار ")}{nextVersion}</p>
            <dl className="mt-3 space-y-2 text-[0.875rem]">
              <TotalRow label={uiCopy("القطع")} value={formatIqd(totals.parts)} />
              <TotalRow label={uiCopy("أجور العمل")} value={formatIqd(totals.labor)} />
              {totals.other > 0 && <TotalRow label={uiCopy("أخرى")} value={formatIqd(totals.other)} />}
              <TotalRow label={uiCopy("المجموع قبل الخصم")} value={formatIqd(totals.subtotal)} strong />
            </dl>
            <div className="mt-3 border-t border-border pt-3">
              <Label htmlFor="estimate-discount" className="text-[0.8125rem] font-semibold">{uiCopy("الخصم (د.ع)")}</Label>
              <Input
                id="estimate-discount"
                type="number"
                inputMode="numeric"
                dir="ltr"
                className={cn("mt-1 text-start", discountError && "border-red-400 focus-visible:ring-red-300")}
                min={0}
                max={totals.subtotal}
                step={1}
                value={Number.isFinite(draft.discountAmount) ? draft.discountAmount : ""}
                disabled={disabled}
                aria-invalid={Boolean(discountError)}
                aria-describedby={discountError ? "estimate-discount-error" : undefined}
                onChange={(event) => patch({ discountAmount: event.target.value === "" ? 0 : Math.trunc(Number(event.target.value)) })}
              />
              {discountError && <p id="estimate-discount-error" className="mt-1 text-[0.8125rem] font-medium text-red-700">{discountError} ({formatIqd(totals.subtotal)})</p>}
            </div>
            <div className="mt-3 flex items-baseline justify-between gap-2 rounded-xl bg-[#112b4f] px-3 py-2.5 text-white">
              <span className="text-[0.875rem] font-semibold">{uiCopy("الإجمالي للزبون")}</span>
              <strong className="text-lg tabular-nums" dir="ltr" data-testid="estimate-total">{discountError ? "—" : formatIqd(totals.total)}</strong>
            </div>
          </div>
          {shortages.length > 0 && (
            <Notice tone="warning">
              <p className="font-bold">{uiCopy("الكمية المتاحة لا تكفي")}</p>
              <ul className="mt-1 list-disc ps-4">{shortages.map((shortage) => <li key={shortage.inventoryId}>{shortage.name}{uiCopy(": مطلوب ")}{shortage.requested}{uiCopy("، متاح ")}{shortage.available}</li>)}</ul>
              <p className="mt-1">{uiCopy("الاعتماد يحجز القطع من المخزون وقد يُرفض إن لم تكفِ الكمية غير المحجوزة.")}</p>
            </Notice>
          )}
          {totals.zeroPricedCount > 0 && <Notice tone="info">{arabicItems(totals.zeroPricedCount)}{uiCopy(" بسعر صفر. تأكد أنه مقصود قبل الإرسال.")}</Notice>}
          {showErrors && errors.length > 0 && (
            <Notice tone="warning">
              <p className="font-bold">{uiCopy("أكمل قبل الحفظ:")}</p>
              <ul className="mt-1 list-disc ps-4">{errors.map((error) => <li key={error}>{error}</li>)}</ul>
            </Notice>
          )}
        </aside>
      </div>
      <StickyBar>
        <p className="text-[0.8125rem] text-muted-foreground">{uiCopy("يُحفظ كمسودة. الإرسال للزبون خطوة منفصلة بعد المراجعة.")}</p>
        <div className="flex gap-2">
          {onCancel && <Button type="button" variant="outline" className="flex-1 sm:flex-none" onClick={onCancel} disabled={disabled}>{uiCopy("إلغاء")}</Button>}
          <Button type="button" className="flex-1 sm:flex-none" onClick={onSave} disabled={disabled} data-testid="save-estimate">
            {saving ? <Loader2 className="me-2 h-4 w-4 animate-spin" /> : <FilePlus2 className="me-2 h-4 w-4" />}{uiCopy("حفظ مسودة العرض · الإصدار ")}{nextVersion}
          </Button>
        </div>
      </StickyBar>
    </>
  );
}

function TotalRow({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className={cn("flex items-baseline justify-between gap-2", strong && "font-bold text-foreground")}>
      <dt className={strong ? undefined : "text-muted-foreground"}>{label}</dt>
      <dd className="tabular-nums" dir="ltr">{value}</dd>
    </div>
  );
}

const EXTERNAL_PART = "external";

function EstimateItemRow({ item, index, options, optionsLoading, showErrors, disabled, canRemove, onChange, onRemove }: {
  item: EstimateDraftItem;
  index: number;
  options: InventoryOption[];
  optionsLoading: boolean;
  showErrors: boolean;
  disabled: boolean;
  canRemove: boolean;
  onChange: (value: Partial<EstimateDraftItem>) => void;
  onRemove: () => void;
}) {
  const uiCopy = useDisplayCopy();
  const n = index + 1;
  const linked = item.inventoryId ? options.find((option) => option.id === item.inventoryId) : undefined;
  const lineTotal = Math.max(0, Math.trunc(item.quantity || 0)) * Math.max(0, Math.trunc(item.unitPrice || 0));
  const descriptionError = showErrors && !item.description.trim();
  const quantityError = showErrors && (!Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > 1000);
  const priceError = showErrors && (!Number.isInteger(item.unitPrice) || item.unitPrice < 0);
  return (
    <li className="rounded-xl border border-border bg-background p-3" data-testid="estimate-item" data-item-type={item.itemType}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div role="radiogroup" aria-label={uiCopy`نوع البند ${n}`} className="inline-flex rounded-lg border border-border bg-muted/60 p-0.5">
          {(["part", "labor", "other"] as EstimateItemType[]).map((type) => (
            <label key={type} className={cn("relative inline-flex min-h-9 cursor-pointer select-none items-center rounded-md px-2.5 text-[0.8125rem] font-semibold transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring/45", item.itemType === type ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-background hover:text-foreground")}>
              <input type="radio" className="sr-only" name={`item-type-${item.key}`} value={type} checked={item.itemType === type} disabled={disabled} onChange={() => onChange({ itemType: type, inventoryId: type === "part" ? item.inventoryId : undefined })} />
              {uiCopy(ESTIMATE_ITEM_TYPE_LABELS[type])}
            </label>
          ))}
        </div>
        <Button type="button" variant="ghost" size="icon" className="h-8 w-8 text-muted-foreground hover:text-red-600" aria-label={uiCopy`حذف البند ${n}`} disabled={disabled || !canRemove} onClick={onRemove}><Trash2 className="h-4 w-4" /></Button>
      </div>

      {item.itemType === "part" && (
        <div className="mt-2.5">
          <Label htmlFor={`item-source-${item.key}`} className="text-[0.8125rem] text-muted-foreground">{uiCopy("مصدر القطعة")}</Label>
          <Select
            value={item.inventoryId || EXTERNAL_PART}
            disabled={disabled}
            onValueChange={(value) => {
              if (value === EXTERNAL_PART) return onChange({ inventoryId: undefined });
              const option = options.find((candidate) => candidate.id === value);
              onChange({
                inventoryId: value,
                description: option ? inventoryOptionLabel(option) : item.description,
                unitPrice: option?.salePriceDinar ? Math.trunc(option.salePriceDinar) : item.unitPrice,
              });
            }}
          >
            <SelectTrigger id={`item-source-${item.key}`} className="mt-1 w-full"><SelectValue placeholder={uiCopy("اختر المصدر")} /></SelectTrigger>
            <SelectContent>
              <SelectItem value={EXTERNAL_PART}>{uiCopy("طلب خاص — قطعة غير موجودة في المخزون")}</SelectItem>
              {item.inventoryId && !linked && <SelectItem value={item.inventoryId}>{uiCopy("صنف مرتبط سابقاً — غير متاح حالياً")}</SelectItem>}
              {options.map((option) => (
                <SelectItem key={option.id} value={option.id}>
                  {inventoryOptionLabel(option)}{uiCopy(" · متاح ")}{Number(option.quantity || 0)}{option.salePriceDinar ? ` · ${formatIqd(option.salePriceDinar)}` : ""}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <p className="mt-1 flex items-start gap-1.5 text-[0.75rem] leading-5 text-muted-foreground">
            <PackageSearch className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            {item.inventoryId
              ? linked ? uiCopy`تُحجز من المخزون عند موافقة الزبون (المتاح غير المحجوز: ${Number(linked.quantity || 0)}).` : uiCopy("الصنف غير متاح الآن؛ اختر مصدراً آخر أو سيُرفض الاعتماد.")
              : optionsLoading ? uiCopy("جاري تحميل أصناف المخزون…") : uiCopy("تُسجَّل كطلب قطعة خاص عند الموافقة ويصبح الجهاز «بانتظار القطع».")}
          </p>
        </div>
      )}

      <div className="mt-2.5">
        <Label htmlFor={`item-desc-${item.key}`} className="text-[0.8125rem] text-muted-foreground">{uiCopy("الوصف")}</Label>
        <Input id={`item-desc-${item.key}`} className={cn("mt-1", descriptionError && "border-amber-400")} value={item.description} maxLength={500} disabled={disabled} aria-invalid={descriptionError} onChange={(event) => onChange({ description: event.target.value })} placeholder={item.itemType === "part" ? uiCopy("اسم القطعة") : uiCopy("وصف البند")} />
      </div>
      <div className="mt-2.5 grid grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)] gap-2 sm:grid-cols-[6rem_minmax(0,1fr)_minmax(0,1fr)] sm:items-end">
        <div>
          <Label htmlFor={`item-qty-${item.key}`} className="text-[0.8125rem] text-muted-foreground">{uiCopy("الكمية")}</Label>
          <Input id={`item-qty-${item.key}`} type="number" inputMode="numeric" dir="ltr" className={cn("mt-1 text-start", quantityError && "border-amber-400")} min={1} max={1000} step={1} value={Number.isFinite(item.quantity) ? item.quantity : ""} disabled={disabled} aria-invalid={quantityError} onChange={(event) => onChange({ quantity: Math.trunc(Number(event.target.value)) })} />
        </div>
        <div>
          <Label htmlFor={`item-price-${item.key}`} className="text-[0.8125rem] text-muted-foreground">{uiCopy("سعر الوحدة (د.ع)")}</Label>
          <Input id={`item-price-${item.key}`} type="number" inputMode="numeric" dir="ltr" className={cn("mt-1 text-start", priceError && "border-amber-400")} min={0} step={1} value={Number.isFinite(item.unitPrice) ? item.unitPrice : ""} disabled={disabled} aria-invalid={priceError} onChange={(event) => onChange({ unitPrice: event.target.value === "" ? 0 : Math.trunc(Number(event.target.value)) })} />
        </div>
        <div className="col-span-2 flex min-h-10 items-center justify-between rounded-lg bg-muted/60 px-3 sm:col-span-1">
          <span className="text-[0.75rem] font-semibold text-muted-foreground">{uiCopy("المجموع")}</span>
          <strong className="tabular-nums text-foreground" dir="ltr">{formatIqd(lineTotal)}</strong>
        </div>
      </div>
    </li>
  );
}

function DraftActions({ estimate, today, liveStatus, canPrice, sending, disabled, onSend, onRevise }: {
  estimate: EstimateRow;
  today: string;
  liveStatus: string;
  canPrice: boolean;
  sending: boolean;
  disabled: boolean;
  onSend: () => void;
  onRevise: () => void;
}) {
  const uiCopy = useDisplayCopy();
  if (!canPrice) return <p className="text-sm text-muted-foreground">{uiCopy("المسودة بانتظار مراجعة من يملك صلاحية التسعير.")}</p>;
  const expired = effectiveEstimateStatus(estimate, today) === "expired";
  const blocked = expired ? `انتهت صلاحية المسودة في ${formatYmd(estimate.validUntil)}. أنشئ إصداراً جديداً بتاريخ صلاحية جديد.` : sendBlockReason(liveStatus);
  return (
    <div className="space-y-3">
      {blocked && <Notice tone={expired ? "danger" : "warning"}>{blocked}</Notice>}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-end">
        <Button type="button" variant="outline" onClick={onRevise} disabled={disabled}><FilePlus2 className="me-2 h-4 w-4" />{uiCopy(" تعديل كإصدار جديد")}</Button>
        <Button type="button" onClick={onSend} disabled={disabled || Boolean(blocked)} data-testid="send-estimate">
          {sending ? <Loader2 className="me-2 h-4 w-4 animate-spin" /> : <Send className="me-2 h-4 w-4" />}{uiCopy("إرسال للزبون للموافقة")}</Button>
      </div>
    </div>
  );
}

function EstimateCard({ estimate, today, label, note, footer, compact }: { estimate: EstimateRow; today: string; label?: string; note?: string; footer?: ReactNode; compact?: boolean }) {
  const uiCopy = useDisplayCopy();
  const status = effectiveEstimateStatus(estimate, today);
  const subtotal = estimate.partsTotal + estimate.laborTotal + estimate.otherTotal;
  const daysLeft = Math.round((Date.parse(`${estimate.validUntil}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
  const openEstimate = estimate.status === "draft" || estimate.status === "sent";
  return (
    <article className={cn("rounded-2xl border bg-card", compact ? "border-border p-4" : "border-[#112b4f]/20 p-4 shadow-[0_10px_30px_-26px_rgb(17_43_79/0.9)] sm:p-5")} data-testid="estimate-card" data-version={estimate.version} data-status={status}>
      <header className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          {label && <p className="text-[0.75rem] font-bold text-[#b65422]">{label}</p>}
          <div className="mt-0.5 flex flex-wrap items-center gap-2">
            <h3 className="text-[0.9375rem] font-bold text-foreground">{uiCopy("عرض السعر · الإصدار ")}{estimate.version}</h3>
            <span className={cn("rounded-full border px-2 py-0.5 text-[0.75rem] font-bold", ESTIMATE_STATUS_TONES[status] || ESTIMATE_STATUS_TONES.draft)} data-testid="estimate-status">{ESTIMATE_STATUS_LABELS[status] ? uiCopy(ESTIMATE_STATUS_LABELS[status]) : status}</span>
          </div>
        </div>
        <strong className="text-lg tabular-nums text-foreground" dir="ltr">{formatIqd(estimate.totalAmount)}</strong>
      </header>
      {note && <p className="mt-2 text-[0.8125rem] text-muted-foreground">{note}</p>}
      <p className="mt-3 whitespace-pre-line text-[0.875rem] leading-6 text-foreground">{estimate.scopeSummary}</p>

      {!compact || estimate.items.length <= 4 ? (
        <ul className="mt-3 divide-y divide-border rounded-xl border border-border" aria-label={uiCopy`بنود الإصدار ${estimate.version}`}>
          {estimate.items.map((item) => (
            <li key={item.id} className="flex items-start justify-between gap-3 px-3 py-2">
              <div className="min-w-0">
                <p className="break-words text-[0.875rem] font-semibold text-foreground">{item.description}</p>
                <p className="text-[0.75rem] text-muted-foreground">
                  {ESTIMATE_ITEM_TYPE_LABELS[item.itemType as EstimateItemType] ? uiCopy(ESTIMATE_ITEM_TYPE_LABELS[item.itemType as EstimateItemType]) : item.itemType}
                  {item.itemType === "part" ? (item.inventoryId ? uiCopy(" · من المخزون") : uiCopy(" · طلب خاص")) : ""}
                  {" · "}<bdi dir="ltr" className="whitespace-nowrap">{item.quantity} × {formatIqd(item.unitPrice)}</bdi>
                </p>
              </div>
              <span className="shrink-0 text-[0.875rem] font-bold tabular-nums text-foreground" dir="ltr">{formatIqd(item.lineTotal)}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-2 text-[0.8125rem] text-muted-foreground">{arabicItems(estimate.items.length)}</p>
      )}

      <dl className={cn("mt-3 grid grid-cols-2 gap-x-4 gap-y-2", !compact && "sm:grid-cols-4")}>
        <Field label={uiCopy("قبل الخصم")} value={<span dir="ltr">{formatIqd(subtotal)}</span>} />
        <Field label={uiCopy("الخصم")} value={<span dir="ltr">{formatIqd(estimate.discountAmount)}</span>} />
        <Field
          label={uiCopy("صالح لغاية")}
          value={
            <span className={cn("block", status === "expired" && "font-bold text-orange-700")}>
              <CalendarClock className="me-1 inline h-3.5 w-3.5 align-[-2px]" aria-hidden="true" />
              <bdi dir="ltr">{formatYmd(estimate.validUntil)}</bdi>
              {openEstimate && status !== "expired" && <span className="block text-[0.75rem] font-medium text-muted-foreground">{uiCopy("ينتهي ")}{arabicDaysFromNow(daysLeft)}</span>}
            </span>
          }
        />
        <Field label={uiCopy("مدة الإنجاز")} value={<span><Timer className="me-1 inline h-3.5 w-3.5 align-[-2px]" aria-hidden="true" />{arabicDays(estimate.expectedDurationDays)}</span>} />
        <Field label={uiCopy("أُنشئ")} value={<span dir="ltr">{formatBaghdadDateTime(estimate.createdAt)}</span>} />
        {estimate.sentAt && <Field label={uiCopy("أُرسل")} value={<span dir="ltr">{formatBaghdadDateTime(estimate.sentAt)}</span>} />}
        {estimate.decidedAt && <Field label={uiCopy("تاريخ القرار")} value={<span dir="ltr">{formatBaghdadDateTime(estimate.decidedAt)}</span>} />}
      </dl>

      {(estimate.decisionCustomerName || estimate.decisionEvidence || estimate.rejectionReason) && (
        <div className={cn("mt-3 rounded-xl border px-3 py-2.5", estimate.status === "rejected" ? "border-red-200 bg-red-50/70 dark:border-red-900 dark:bg-red-950/20" : "border-emerald-200 bg-emerald-50/70 dark:border-emerald-900 dark:bg-emerald-950/20")}>
          <dl className="grid gap-2 sm:grid-cols-2">
            {estimate.decisionCustomerName && <Field label={uiCopy("صاحب القرار")} value={estimate.decisionCustomerName} />}
            {estimate.decisionEvidence && <Field label={uiCopy("التوثيق")} value={estimate.decisionEvidence} />}
            {estimate.rejectionReason && <Field label={uiCopy("سبب الرفض")} value={estimate.rejectionReason} className="sm:col-span-2" />}
          </dl>
        </div>
      )}
      {footer && <div className="mt-4 border-t border-border pt-3">{footer}</div>}
    </article>
  );
}

// ==================================================================== step 3: decision

function DecisionStep({ estimate, today, form, setForm, canDecide, liveStatus, saving, disabled, onSave }: {
  estimate: EstimateRow;
  today: string;
  form: DecisionForm;
  setForm: (updater: (current: DecisionForm) => DecisionForm) => void;
  canDecide: boolean;
  liveStatus: string;
  saving: boolean;
  disabled: boolean;
  onSave: () => void;
}) {
  const uiCopy = useDisplayCopy();
  const expired = effectiveEstimateStatus(estimate, today) === "expired";
  const errors = decisionErrors(form);
  const statusMismatch = liveStatus !== "awaiting_approval";
  const nextStatus = form.decision ? statusAfterDecision(form.decision, estimate.items) : null;
  const reservedParts = estimate.items.filter((item) => item.itemType === "part" && item.inventoryId).length;
  const specialParts = estimate.items.filter((item) => item.itemType === "part" && !item.inventoryId).length;
  const patch = (value: Partial<DecisionForm>) => setForm((current) => ({ ...current, ...value }));
  const blocked = (form.decision === "approved" && expired) || statusMismatch;

  return (
    <>
      <div className="grid gap-4 p-4 sm:p-6 lg:grid-cols-[minmax(0,1fr)_22rem] lg:gap-5 lg:px-8 2xl:grid-cols-[minmax(0,1fr)_26rem]">
        <div className="min-w-0 space-y-3" data-testid="decision-form">
          {expired && <Notice tone="danger">{uiCopy("انتهت صلاحية العرض في ")}{formatYmd(estimate.validUntil)}{uiCopy("؛ لا يمكن اعتماده. سجّل رفض الزبون أو أنشئ إصداراً جديداً من خطوة «عرض السعر».")}</Notice>}
          {statusMismatch && <Notice tone="warning">{uiCopy("حالة الجهاز الآن «")}{MAINTENANCE_STATUS_LABELS[liveStatus] ? uiCopy(MAINTENANCE_STATUS_LABELS[liveStatus]) : liveStatus}{uiCopy("» وليست «بانتظار موافقة الزبون»؛ أعد فتح النافذة لتحديث البيانات.")}</Notice>}
          {!canDecide ? (
            <Notice tone="neutral">{uiCopy("توثيق قرار الزبون يحتاج صلاحية التسعير.")}</Notice>
          ) : (
            <>
              <ChoiceGroup id="decision-choice" title={uiCopy("قرار الزبون")} required>
                <RadioCards
                  name="decision-choice"
                  columns={2}
                  value={form.decision}
                  disabled={disabled}
                  onChange={(value) => patch({ decision: value as DecisionForm["decision"] })}
                  tone={(value) => (value === "approved" ? "border-emerald-600 bg-emerald-50/70 ring-emerald-600 dark:bg-emerald-950/20" : "border-red-600 bg-red-50/70 ring-red-600 dark:bg-red-950/20")}
                  choices={[
                    { value: "approved", label: uiCopy("وافق الزبون"), disabled: expired, hint: expired ? uiCopy("غير متاح: العرض منتهي الصلاحية") : uiCopy("يبدأ الإصلاح بالسعر والنطاق المعروضين"), icon: <CheckCircle2 className="h-4 w-4 text-emerald-600" aria-hidden="true" /> },
                    { value: "rejected", label: uiCopy("رفض الزبون"), hint: uiCopy("يعود الجهاز إلى «مستلم» ويُحفظ سبب الرفض"), icon: <XCircle className="h-4 w-4 text-red-600" aria-hidden="true" /> },
                  ]}
                />
              </ChoiceGroup>

              <div className="rounded-2xl border border-border bg-card p-4 sm:p-5">
                <Label htmlFor="decision-customer" className="text-[0.9375rem] font-bold">{uiCopy("صاحب القرار ")}<span className="text-[#b65422]" aria-hidden="true">*</span></Label>
                <Input id="decision-customer" className="mt-2" value={form.customerName} maxLength={255} disabled={disabled} onChange={(event) => patch({ customerName: event.target.value })} placeholder={uiCopy("اسم الزبون أو من يمثله")} />
                <p className="mt-1 text-[0.75rem] text-muted-foreground">{uiCopy("يُملأ تلقائياً باسم الزبون؛ غيّره إن قرر شخص آخر نيابة عنه.")}</p>
              </div>

              <ChoiceGroup id="decision-channel" title={uiCopy("قناة التوثيق")} required>
                <ChoiceRadios name="decision-channel" choices={DECISION_CHANNELS} value={form.channel} disabled={disabled} onChange={(value) => patch({ channel: value })} />
                <Label htmlFor="decision-reference" className="mt-3 block text-[0.8125rem] text-muted-foreground">{uiCopy("مرجع الإثبات (اختياري)")}</Label>
                <Input id="decision-reference" className="mt-1" value={form.reference} maxLength={300} disabled={disabled} onChange={(event) => patch({ reference: event.target.value })} placeholder={uiCopy("مثل وقت المكالمة أو رقم المحادثة")} />
              </ChoiceGroup>

              {form.decision === "rejected" && (
                <ChoiceGroup id="decision-reason" title={uiCopy("سبب الرفض")} required error={!form.rejectionReason ? null : form.rejectionReason === OTHER_REJECTION_VALUE && form.rejectionNote.trim().length < 3 ? "اكتب السبب الآخر للرفض" : null}>
                  <ChoiceRadios name="decision-reason" choices={REJECTION_REASON_CHOICES} value={form.rejectionReason} disabled={disabled} onChange={(value) => patch({ rejectionReason: value })} />
                  <Label htmlFor="decision-reason-note" className="mt-3 block text-[0.8125rem] text-muted-foreground">{form.rejectionReason === OTHER_REJECTION_VALUE ? uiCopy("اكتب السبب") : uiCopy("تفصيل إضافي (اختياري)")}</Label>
                  <Textarea id="decision-reason-note" className="mt-1 min-h-16" value={form.rejectionNote} maxLength={900} disabled={disabled} onChange={(event) => patch({ rejectionNote: event.target.value })} />
                </ChoiceGroup>
              )}
            </>
          )}
        </div>

        <aside className="min-w-0 space-y-3 lg:sticky lg:top-4 lg:self-start" aria-label={uiCopy("العرض المطلوب قراره")}>
          <EstimateCard estimate={estimate} today={today} label={uiCopy("العرض المرسل للزبون")} compact />
          {canDecide && form.decision && (
            <Notice tone={form.decision === "approved" ? "success" : "neutral"}>
              <p className="font-bold">{uiCopy("بعد التسجيل")}</p>
              <ul className="mt-1 list-disc ps-4">
                <li>{uiCopy("تصبح حالة الجهاز «")}{MAINTENANCE_STATUS_LABELS[nextStatus!] ? uiCopy(MAINTENANCE_STATUS_LABELS[nextStatus!]) : nextStatus}».</li>
                {form.decision === "approved" && reservedParts > 0 && <li>{uiCopy("تُحجز ")}{arabicParts(reservedParts)}{uiCopy(" من المخزون.")}</li>}
                {form.decision === "approved" && specialParts > 0 && <li>{uiCopy("يُنشأ طلب قطعة خاص لـ")}{arabicItems(specialParts)}.</li>}
                <li>{uiCopy("يُحفظ التوثيق: ")}{composeDecisionEvidence(form)}</li>
              </ul>
            </Notice>
          )}
        </aside>
      </div>
      {canDecide && (
        <StickyBar>
          <p className="text-[0.8125rem] text-muted-foreground">{form.decision ? (errors.length ? errors[0] : uiCopy("راجع البيانات ثم سجّل القرار. لا يمكن تعديله بعد التسجيل.")) : uiCopy("اختر قرار الزبون أولاً.")}</p>
          <Button
            type="button"
            className={cn("w-full sm:w-auto", form.decision === "rejected" && "bg-red-600 text-white hover:bg-red-700")}
            onClick={onSave}
            disabled={disabled || !form.decision || errors.length > 0 || blocked}
            data-testid="save-decision"
          >
            {saving ? <Loader2 className="me-2 h-4 w-4 animate-spin" /> : form.decision === "rejected" ? <XCircle className="me-2 h-4 w-4" /> : <CheckCircle2 className="me-2 h-4 w-4" />}
            {form.decision === "rejected" ? uiCopy("تسجيل رفض الزبون") : form.decision === "approved" ? uiCopy("تسجيل موافقة الزبون") : uiCopy("تسجيل القرار")}
          </Button>
        </StickyBar>
      )}
    </>
  );
}
