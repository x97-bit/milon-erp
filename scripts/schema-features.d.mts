export type SchemaFeature = { id: string; flag: string; parent?: string; tables: string[] };
export const SCHEMA_FEATURES: SchemaFeature[];
export function schemaFeatureEnabled(id: string, env?: Record<string, string | undefined>): boolean;
export function assertSchemaFeatureConfiguration(env?: Record<string, string | undefined>): void;
