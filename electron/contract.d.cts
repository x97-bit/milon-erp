declare const contract: {
  readonly protocolVersion: 1;
  readonly minimumShellVersion: string;
  readonly requiredCapabilities: readonly string[];
  readonly reconciliationChecks: readonly string[];
  metadata(value: unknown): string | null;
  versionAtLeast(version: unknown, minimum: unknown): boolean;
  validRecoveryArchive(value: unknown): boolean;
  validRecoveryTarget(target: unknown, archive: unknown): boolean;
  validRecoveryReceipt(receipt: unknown, requestId: string, archive: unknown): boolean;
  validReconciliation(proof: unknown, receipt: unknown): boolean;
};
export = contract;
