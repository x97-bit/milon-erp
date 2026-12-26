declare const gates: {
  readonly requiredNativeCases: readonly string[];
  compatible(shell: unknown, web: unknown): { compatible: boolean; reason?: string };
  compatibilityMatrix(shells: unknown, webs: unknown): Array<{ shellId: string; webBuildId: string; compatible: boolean; reason?: string; verifiedLatest: false }>;
  upgradeGate(plan: unknown): { allowed: boolean; errors: string[]; nativeUpgradeVerified?: false; signingVerified?: false };
  acceptanceGate(evidence: unknown): { accepted: boolean; failures: string[]; signingVerified: false };
};
export = gates;
