import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const root = process.cwd();
const router = readFileSync(resolve(root, "server/maintenanceRouter.ts"), "utf8");
const workflow = readFileSync(resolve(root, "server/maintenanceWorkflow.ts"), "utf8");
const page = readFileSync(resolve(root, "client/src/pages/LegacyExternalMaintenanceTab.tsx"), "utf8");
const panel = readFileSync(resolve(root, "client/src/components/maintenance/MaintenanceDiagnosisEstimatePanel.tsx"), "utf8");
const logic = readFileSync(resolve(root, "client/src/lib/maintenanceDiagnosis.ts"), "utf8");
const choices = readFileSync(resolve(root, "client/src/components/maintenance/MaintenanceChoiceControls.tsx"), "utf8");
const workspaceCss = readFileSync(resolve(root, "client/src/styles/workspace.css"), "utf8");
const migration = readFileSync(resolve(root, "drizzle/migrations/0051_tired_cobalt_man.sql"), "utf8");

describe("maintenance diagnosis and estimate contract", () => {
  it("persists versioned diagnosis and estimate history with per-repair uniqueness", () => {
    expect(migration).toContain("maintenance_diagnoses");
    expect(migration).toContain("maintenance_estimates");
    expect(migration).toContain("maintenance_estimate_items");
    expect(migration).toContain("maintenance_diagnoses_record_version_uq");
    expect(migration).toContain("maintenance_estimates_record_version_uq");
  });

  it("uses strict server-owned pricing and completion contracts", () => {
    const createEstimateSection = router.slice(router.indexOf("createEstimate:"), router.indexOf("sendEstimate:"));
    const completionSection = router.slice(router.indexOf("complete: protectedProcedure.use(requirePermission(\"maintenancePrice\""), router.indexOf("deliver: protectedProcedure"));
    expect(createEstimateSection).toContain("calculateMaintenanceEstimateTotals");
    expect(createEstimateSection).toContain(").strict())");
    expect(completionSection).toContain("assertApprovedEstimateMatchesCompletion");
    expect(completionSection).toContain("}).strict())");
    expect(completionSection).not.toContain("partsCost: z.number");
  });

  it("keeps the approved quote active while drafting and supersedes it only after replacement approval", () => {
    const createEstimateSection = router.slice(router.indexOf("createEstimate:"), router.indexOf("sendEstimate:"));
    const decisionSection = router.slice(router.indexOf("decideEstimate:"), router.indexOf("uploadIntakePhoto:"));
    expect(createEstimateSection).toContain('["draft", "sent"]');
    expect(createEstimateSection).not.toContain('["draft", "sent", "approved"]');
    expect(decisionSection).toContain('eq(schema.maintenanceEstimates.status, "approved")');
    expect(decisionSection).toContain("ne(schema.maintenanceEstimates.id, estimate.id)");
  });

  it("exposes the controlled workflow and estimate-backed inventory scope in the Arabic UI", () => {
    expect(panel).toContain("التشخيص الفني المنظم");
    expect(panel).toContain("فحوص ما قبل الإصلاح");
    expect(panel).toContain("trpc.externalMaintenance.estimateInventoryOptions.useQuery");
    expect(panel).toContain("تسجيل القرار");
    expect(page).toContain("approvedInventoryParts");
    expect(page).toContain("maintenanceStatus={workflowTarget?.status}");
    expect(page).not.toContain("completeForm.partsCost");
    expect(workflow).toContain('awaiting_approval: ["received", "in_progress", "waiting_for_parts", "cancelled"]');
  });

  it("records the technical diagnosis from fixed choices, not free-text fields", () => {
    // The old free-text fields are gone; only an optional technician note remains.
    for (const removed of ["diagnosis-symptoms", "diagnosis-findings", "diagnosis-root-cause", "diagnosis-proposed-work", "diagnosis-risk-notes"]) expect(panel).not.toContain(removed);
    expect(panel).toContain('<ChoiceChips name="dx-symptoms"');
    expect(panel).toContain("<RadioCards");
    expect(panel).toContain('<ChoiceRadios name="dx-cause"');
    expect(panel).toContain("<CheckMatrix");
    expect(panel).toContain("composeDiagnosisPayload(selection");
    expect(panel).toContain("recordDiagnosis.mutateAsync({ id: maintenanceId, ...diagnosisPayload })");
    expect(choices).toContain('type="checkbox" className="sr-only"');
    expect(choices).toContain('type="radio" className="sr-only"');
    expect(logic).toContain("export function composeDiagnosisPayload");
    expect(logic).toContain("export function parseDiagnosisSelection");
  });

  it("resets per device, uses Baghdad dates and blocks requests the server would refuse", () => {
    expect(panel).toContain("key={props.maintenanceId}");
    expect(panel).toContain("businessDate()");
    expect(panel).not.toContain("toISOString");
    expect(logic).toContain("addBusinessDays(today, days)");
    expect(logic).toContain("الخصم لا يمكن أن يتجاوز إجمالي البنود");
    expect(panel).toContain("sendBlockReason(liveStatus)");
    expect(panel).toContain('effectiveEstimateStatus(sent, today) === "expired"');
    expect(logic).toContain('case "in_progress": return null;');
    // Live status comes from the record, not the stale queue row.
    expect(panel).toContain("trpc.externalMaintenance.documentBundle.useQuery({ id: maintenanceId })");
  });

  it("documents the customer decision next to the sent quote with explicit choices", () => {
    expect(logic).toContain("decision: null, customerName: customerName.trim()");
    expect(logic).toContain("DECISION_CHANNELS");
    expect(logic).toContain("REJECTION_REASON_CHOICES");
    expect(panel).toContain("<DecisionStep");
    expect(panel).toContain("estimateId: sent.id");
    expect(panel).toContain("<UnsavedChangesDialog");
    expect(page).toContain("customerName={workflowTarget?.customerName}");
    expect(page).toContain("issueDescription={workflowTarget?.issueDescription}");
    // Server rules stay owned by the server.
    const sendSection = router.slice(router.indexOf("sendEstimate:"), router.indexOf("decideEstimate:"));
    expect(sendSection).toContain('assertMaintenanceTransition("external", record.status, "awaiting_approval")');
    expect(sendSection).toContain("assertEstimateValidityDate(estimate.validUntil)");
  });

  it("opens the dialog from a labelled queue action that names the next step", () => {
    expect(page).toContain("function WorkflowCueButton(");
    expect(page).toContain("maintenanceWorkflowCue(status, estimate)");
    expect(page).toContain('<WorkflowCueButton status={device.status} estimate={device.currentEstimate}');
    expect(page).toContain('<WorkflowCueButton compact status={item.status} estimate={item.currentEstimate}');
    expect(page).not.toContain('className="h-8 w-8 p-0 text-violet-600"');
    expect(logic).toContain("export function maintenanceWorkflowCue(");
  });

  it("cannot pick approval for a quote past its validity date", () => {
    expect(panel).toContain('{ value: "approved", label: uiCopy("وافق الزبون"), disabled: expired,');
    expect(panel).toContain('const blocked = (form.decision === "approved" && expired) || statusMismatch;');
  });

  it("opens as a large workspace dialog: near full screen on desktop, full screen on phones", () => {
    expect(panel).toContain('data-dialog-size="workspace"');
    expect(panel).toContain("w-[min(1800px,calc(100vw-2rem))]");
    expect(panel).toContain("max-sm:h-dvh max-sm:w-screen");
    expect(panel).not.toContain("sm:max-w-5xl");
    // the unlayered generic [role=dialog] caps (95vh/85vw/80vh) must not shrink it
    expect(workspaceCss).toContain('[role="dialog"][data-dialog-size="workspace"]');
    expect(workspaceCss).toMatch(/\[role="dialog"\]\[data-dialog-size="workspace"\] \{[^}]*max-height: none;[^}]*max-width: none;/);
  });

  it("writes day, item and part counts with Arabic number agreement", () => {
    expect(panel).not.toMatch(/\$\{[a-zA-Z.]+\} يوم[`"<]/);
    expect(panel).not.toContain("`${days} أيام`");
    expect(panel).toContain("arabicDaysFromNow(validityDays)");
    expect(panel).toContain("inventoryOptionLabel(option)");
  });
});
