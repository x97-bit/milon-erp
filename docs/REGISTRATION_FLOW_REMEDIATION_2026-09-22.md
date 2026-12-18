# Milon registration-flow remediation

**Date:** 22 September 2026  
**Author:** Manus AI

## Conclusion

The registration service was able to provision a store, but the visitor experience made successful registration unnecessarily difficult. The old form exposed eight fields at once, required a separate Latin username, lived deep inside the landing page, and could return a non-tRPC rate-limit response before the client's CSRF retry completed. These problems made a working backend look unreliable.

Milon now provides a dedicated Arabic RTL registration page at `/register`. The page uses three focused steps: owner details, store details, then email and password. New users sign in with the email and password they chose. Existing username-based accounts remain supported.

## What changed

The landing page, About page, and referral links now open the dedicated registration flow. The embedded landing form was replaced with a short explanation and a direct action. Referral codes survive the redirect, while history replacement prevents the browser Back button from entering a redirect loop.

The server normalizes email casing and Arabic or Persian phone digits. It validates the final sanitized owner and store names, enforces an eight-character password containing a letter and number, and rejects mismatched passwords. Email becomes the unique login identifier for new accounts. Login also normalizes email casing, so `Owner@Example.com` and `owner@example.com` resolve consistently.

Provisioning remains atomic. The store, owner account, owner membership, 14-day subscription, trial record, optional referral evidence, and audit record must all commit before the server issues the HttpOnly session cookie. A failure leaves no partial account and no authenticated session.

Registration throttling now runs after field validation, so correcting a typo does not consume the account-creation quota. Counters are isolated by operation, retain their full configured window, and use the production Cloudflare client identity only under the existing edge-ingress contract. Direct and development traffic uses the socket address.

## User experience and accessibility

Each step has large labelled controls, inline Arabic validation, focus transfer to the first invalid field, visible keyboard focus, and preserved values when the server rejects a duplicate email. Email, phone, and password inputs use left-to-right entry while the surrounding interface remains RTL.

The registration request and workspace prewarm share one full-screen loading experience. This avoids consecutive spinners during the transition into the dashboard. At a 390×844 viewport, the complete final step—including all three fields, password guidance, both actions, legal links, and footer—fits without horizontal or vertical scrolling.

## Verification

| Check | Result |
|---|---|
| TypeScript | Passed |
| Vitest | 125 files and 752 tests passed |
| Production build | Passed |
| Production dependency audit | No known vulnerabilities |
| Desktop visual review | Passed at 1440×900 |
| Mobile fit-to-screen review | Passed at 390×844 with `scrollWidth=390` and `scrollHeight=844` |
| Registration contract tests | Passed for validation, normalization, duplicate email, uniqueness race, rollback safety, session handoff, referral handling, and legacy username compatibility |
| Rate-limit tests | Passed for window retention, operation isolation, proxy trust behavior, reset, and blocking |

No operational test account was created during browser verification. The browser checks stopped before submission; transaction behavior was exercised through the automated caller suite.

## References

[1]: https://x-milon.com/register "Milon guided registration page"
[2]: https://x-milon.com/login "Milon sign-in page"
