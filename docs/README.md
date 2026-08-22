# Milon ERP Documentation

This directory contains project documentation that is intentionally separated from the application source code.

| Directory | Purpose |
| --- | --- |
| `architecture/` | Data-model, inventory, infrastructure, and technical design references. |
| `audits/` | Security, accounting, and system audit records. |
| `operations/` | Verification notes, operational reports, and performance plans. |
| `history/` | Historical debugging and refactoring notes retained for traceability. |

Maintenance utilities live in `scripts/maintenance/`. They are operational tools, not part of the production application runtime. Review the script and create a database backup before using any tool that changes data.
