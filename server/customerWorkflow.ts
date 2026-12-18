import { customerDirectoryEnabled } from './customerProfileGate';

/** Schema-aware reads must stay enabled after the first v2 posting. Use directory degraded mode to freeze writes. */
export function customerWorkflowEnabled(): boolean {
  return customerDirectoryEnabled() && process.env.MILON_CUSTOMER_WORKFLOW_ENABLED === '1';
}
