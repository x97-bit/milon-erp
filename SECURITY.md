# Security Policy

## Reporting a vulnerability

Do not open a public issue for a suspected security vulnerability. Report the issue privately to the Milon repository owner with a concise description, reproduction steps, affected area, and potential impact.

The team will acknowledge the report, investigate it confidentially, and coordinate a fix before disclosure. Avoid including production credentials, customer records, or database exports in any report.

## Security baseline

Milon ERP uses tenant-scoped data access, permission checks, input validation, rate limiting, and audit logging. Contributors must preserve these controls when changing tRPC procedures, database queries, or financial workflows.
