# X-Milon | فهرس الوثائق

[الدليل العربي](../README.ar.md) · [English](../README.md) · [الفروع والمساهمة](../CONTRIBUTING.md)

| المطلوب | المرجع |
| --- | --- |
| معرفة النسخة المنشورة ومعرّفها في GitHub | [سجل الإصدارات](RELEASES.md) |
| تتبع إصلاحات التطبيق | [سجل التغييرات](../CHANGELOG.md) و[جرد ملفات RC2](RC2_FILES.md) |
| مراجعة نتائج المختبر قبل النشر | [تقرير RC2](RC2_AR.md) و[الأدلة الرقمية](RC2_EVIDENCE.json) |
| إعداد مختبر MySQL منفصل | [دليل التشغيل](RC_RUNBOOK_AR.md) و[حدود الترقية والتراجع](R0_SCHEMA_UPGRADE_AND_ROLLBACK.md) |
| فهم الربط بين الوحدات | [خريطة التكامل](ERP_INTEGRATION_MAP.md) و[منطق المخزون](architecture/INVENTORY_LOGIC.md) |

## Historical references

The [architecture](architecture/), [audit](audits/), [operations](operations/) and [history](history/) folders preserve earlier design decisions and measurements. Check their dates and source references before applying them to a newer version. For a release decision, start with the [release register](RELEASES.md).

[Maintenance utilities](../scripts/maintenance/) can change data. They are not setup steps. Review each script and use a separate authorized environment, never a live store for testing.
