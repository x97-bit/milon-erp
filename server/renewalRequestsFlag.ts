/** Independent of all delegation, contact and subscription-access functionality. */
export function renewalRequestsEnabled(): boolean {
  return process.env.MILON_RENEWAL_REQUESTS === "1";
}
