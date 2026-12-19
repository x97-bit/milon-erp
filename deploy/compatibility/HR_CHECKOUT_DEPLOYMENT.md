# HR-only compatibility deployment

Base: d3dc474003eefb990312ddb75e23356e1e1c4ccb. HR fixes selectively backported from d2bec5a37428b3c166d49131865b74556bf36db4. No ledger, shipment, inventory, role, secret, hosting, or DNS changes.

Apply only the reviewed CREATE attendance_checkout_corrections and ADD nullable hr_payroll.calculation_snapshot statements after backup and metadata validation. This is a standalone schema compatibility operation, not a run or advancement of the Drizzle journal. Pending broad 0066/0067 migrations are not applied or marked applied. Future integrated migration runners must inspect existing HR metadata and never blindly reapply the 0068 CREATE/ADD operations.

New corrections are immutable administrative overlays, not biometric punches. Old raw punches and salary records are not backfilled. Confirmed/paid wages remain locked. Legacy/manual draft recalculation requires explicit manager review; no review is performed by deployment.

Before accepting new business writes, keep the old release available and verify health/assets. Preserve both additive schema objects on rollback; never drop them. Once real correction records exist, reverting to a version that ignores them is not an accounting-safe rollback: stop correction/recalculation, retain all evidence, and require a separate reviewed recovery.
