export interface StartWebVitalsOptions {
  bubble?: boolean;
  projectKey?: string | null;
  watchCalls?: boolean;
  countBodyErrors?: boolean;
}

export interface WebTelemetryOptions {
  installId: string;
  inviteKey?: string;
  endpoint?: string;
  appName?: string;
  issuesOnly?: boolean;
  shareMeterWithAI?: boolean;
  sendPageMap?: boolean;
  crashDetails?: boolean;
}

export interface WebTelemetryClient {
  consent(): Promise<number>;
}

export function startWebVitals(options?: StartWebVitalsOptions): void;
export function registerWebRoutes(routes: string[]): void;
export function enableTelemetry(options: WebTelemetryOptions): WebTelemetryClient;
