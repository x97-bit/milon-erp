/** Schema/identity-read contract. Keep enabled permanently after the first profile posting. */
export function customerDirectoryEnabled(): boolean {
  return process.env.MILON_CUSTOMER_DIRECTORY_ENABLED === "1";
}

/** Operational rollback retains identity-aware reads; it does not emulate an old binary. */
export function customerDirectoryDegraded(): boolean {
  return process.env.MILON_CUSTOMER_DIRECTORY_DEGRADED === "1";
}

export function customerDirectoryWritesEnabled(): boolean {
  return customerDirectoryEnabled() && !customerDirectoryDegraded();
}

/** Fail before connecting when an operator requests degraded mode without safe reads. */
export function assertCustomerDirectoryConfiguration(): void {
  if (customerDirectoryDegraded() && !customerDirectoryEnabled()) {
    throw new Error("MILON_CUSTOMER_DIRECTORY_DEGRADED=1 requires MILON_CUSTOMER_DIRECTORY_ENABLED=1; retain identity-aware reads after profile postings");
  }
}
