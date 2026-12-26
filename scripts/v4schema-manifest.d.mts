export type CompatibilityEntry = Readonly<{ file: string; sha256: string; feature?: string; r0: boolean; source?: string; tables: readonly string[]; requirement: "required" | "optional" | "development"; application: "completion" | "manual-review" | "none"; flag?: string; capability?: string }>;
export const COMPATIBILITY_MANIFEST: readonly CompatibilityEntry[];
export const COMPLETION_STAGE: readonly CompatibilityEntry[];
export function selectCompletionManifest(env?: Record<string, string | undefined>, options?: { r0Only?: boolean; all?: boolean }): CompatibilityEntry[];
export function requiredManifestTables(present: Set<string>, env?: Record<string, string | undefined>, options?: { includeExtensions?: boolean }): Set<string>;
