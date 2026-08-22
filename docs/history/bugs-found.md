# Bugs Found During System Review

## BUG 1: Double-counting totalEarnings in settle commission (CRITICAL)
**Location:** `server/superAdminRouter.ts` line 1466-1467
**Issue:** When agent creates a store, `totalEarnings` is incremented by `commissionAmount`. Then when admin settles, `totalEarnings` is incremented AGAIN by the settle amount. This causes double-counting.
**Semantics confusion:**
- In `agentRouter.ts`: `totalEarnings += commissionAmount` (agent's commission earned)
- In `agentRouter.ts`: `pendingBalance += ownerAmount` (what agent owes admin)
- In `superAdminRouter.ts` settle: `totalEarnings += settleAmount` AND `pendingBalance -= settleAmount`

The settle logic is WRONG because:
- `totalEarnings` already tracks the agent's total commission earned (set on createStore)
- `pendingBalance` tracks what the agent owes the admin (ownerAmount)
- When admin settles (receives cash from agent), only `pendingBalance` should decrease
- `totalEarnings` should NOT increase again on settle

**Fix:** In settle, only decrease pendingBalance. Don't touch totalEarnings.

## BUG 2: Settle commission settles by commissionAmount but should settle by ownerAmount (CRITICAL)
**Location:** `server/superAdminRouter.ts` line 1475-1487
**Issue:** The settle loop iterates pending commissions and compares `commissionAmount` to remaining settle amount. But the settle is about the OWNER's share (what agent owes admin), not the agent's commission. Should compare `ownerAmount` instead.

## BUG 3: Agent cookie conflict potential
**Location:** `server/agentRouter.ts` line 134
**Issue:** Agent uses cookie "milon-agent-session" which is different from user cookie "milon_session". This is CORRECT - no bug here. But the agent's `getAgentFromRequest` also checks `req.headers.authorization` which could conflict if a user is also logged in with Bearer token. Low risk.

## BUG 4: Trial referral records commission with amount 0
**Location:** `server/trialRouter.ts` line 159-172
**Issue:** When a store registers via referral link (trial), a commission record is created with saleAmount=0, commissionAmount=0, ownerAmount=0, status="pending". This creates a misleading "pending" commission that will never be settled. Should use status="referral" or not create a commission record at all until the trial converts to paid.

## BUG 5: Missing maxExpiry on agent JWT cookie
**Location:** `server/agentRouter.ts` line 134-139
**Issue:** The agent cookie has no `maxAge` set, making it a session cookie that expires when browser closes. This may be intentional but differs from the 12h JWT expiry. The token will expire but the cookie won't be cleared, causing confusing "unauthorized" errors.

## BUG 6: Agent dashboard ownerShare query uses wrong column name in raw SQL
**Location:** `server/agentRouter.ts` line 233-238
**Issue:** Uses `sql<string>\`COALESCE(SUM(owner_amount), 0)\`` - need to verify this matches the actual DB column name. Schema shows `ownerAmount: decimal("owner_amount"...)` - this is CORRECT, the raw SQL column name IS `owner_amount`.

## BUG 7: SuperAdmin agents list doesn't show referralCode
**Location:** `server/superAdminRouter.ts` agents list procedure
**Issue:** Need to verify the admin can see each agent's referral code to share it. Check if it's included in the response.

## BUG 8: No transaction wrapping for createStore in agentRouter
**Location:** `server/agentRouter.ts` createStore procedure
**Issue:** The createStore procedure does multiple inserts (store, subscription, user, storeMember, commission, update agent balance) without a database transaction. If any step fails mid-way, data will be inconsistent (e.g., store created but no subscription, or commission recorded but store failed).
