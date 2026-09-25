# Milon ERP documentation

[English overview](../README.md) · [نظرة عامة بالعربية](../README.ar.md)

## Start here

| Guide                                     | Purpose                                                                                                                 |
| ----------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| [Product walkthrough](PORTFOLIO.md)       | A source-linked journey from purchase to invoice and collection, engineering tradeoffs, and an Arabic interview outline |
| [Architecture](ARCHITECTURE.md)           | Active request flow, store/role boundaries, data relationships and transaction scope                                    |
| [Local development](LOCAL_DEVELOPMENT.md) | Pinned tools, safe environment configuration, commands and operational cautions                                         |
| [Validation](VALIDATION.md)               | Recorded results, exact service-free test selection, exclusions and remaining evidence gaps                             |
| [Contributing](../CONTRIBUTING.md)        | Focused changes, testing requirements and review expectations                                                           |
| [Security policy](../SECURITY.md)         | Private reporting and existing project policy                                                                           |

## Retained reference material

The following directories are preserved for traceability. Their contents include design proposals, historical investigations and point-in-time reports. **Do not treat a historical claim, checklist or success count as proof of the current implementation or a live deployment.** Resolve differences by following the active imports and collecting fresh test evidence.

| Directory                      | Contents and reading guidance                                                                                                 |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------- |
| [architecture/](architecture/) | Earlier inventory and infrastructure design references; some proposed status names or service wiring differ from current code |
| [audits/](audits/)             | Prior security, accounting and system audit records; not a current certification                                              |
| [operations/](operations/)     | Verification notes, feature reports and performance plans; claims require independent reproduction                            |
| [history/](history/)           | Historical debugging and refactoring notes retained without rewriting their original context                                  |

Maintenance utilities live in [scripts/maintenance/](../scripts/maintenance/). They are operational tools, **not onboarding steps**. Review each script, its target and data provenance before any separately approved use. Database-changing work requires a disposable development target or an explicitly authorized operational plan and backup; none of these utilities was run during repository polishing.

## دليل القراءة بالعربية

ابدأ بالجولة لفهم المشكلة ومسار العمل، ثم المعمارية لتتبع التنفيذ الفعلي، ودليل الإعداد للفصل بين الفحوصات الآمنة والتشغيل المرتبط بقاعدة البيانات. ملف التحقق يوضح ما نجح وما لم يُشغّل. احتُفظ بالوثائق القديمة كما هي للرجوع التاريخي، ولا ينبغي تقديمها بوصفها ضمانًا لحالة النظام الحالية.
