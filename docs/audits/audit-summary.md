# Accounting System Audit Summary

## Audit Date: July 6, 2026

## Issues Found & Fixed

### Issue 1: Date Field Inconsistency (FIXED)
- **Problem**: profitStats used `receivedDate` for filtering while accounting used `completedDate`
- **Fix**: Changed profitStats to filter by `completedDate` for consistency

### Issue 2: Accessories Cost Missing from COGS (FIXED)
- **Problem**: Overview and period reports didn't include accessories purchase cost in COGS
- **Fix**: Added accessories cost query to both overview and period report procedures

### Issue 3: ProfitReport Maintenance Not Date-Scoped (FIXED)
- **Problem**: When user selected a date range in Reports page, maintenance numbers stayed static
- **Fix**: Updated ProfitReport to use periodReport data when date filter is active

## Current Data Flow (Verified Consistent)

### Accounting Overview (accounting.overview)
- Revenue = Phone Sales + Accessories Sales + External Maintenance (chargeAmount)
- COGS = Phone Purchase Cost + Accessories Cost + Maintenance (partsCost + laborCost)
- Operating Expenses = All expenses by category
- Net Profit = Revenue - COGS - Operating Expenses
- Scoped by: completedDate for maintenance, saleDate for sales, expenseDate for expenses

### Period Report (accounting.reports.period)
- Same formula as overview but with custom date range
- Returns: revenue, costs, profit, counts, expensesByCategory, dailySales

### ProfitReport Page
- period="all": Uses backend profitStats (all-time accurate)
- period=filtered: Uses periodReport from backend (consistent with accounting)
- Maintenance tab: Has its own month selector via monthlyProfitReport

### Maintenance Page Cards
- Uses profitStats (now filtered by completedDate)
- Month filter applies to completedDate

## Navigation Links (All Verified)
| Source | Destination | Status |
|--------|-------------|--------|
| Accounting "إجمالي الإيرادات" | /stats?tab=sales | ✓ |
| Accounting "تكلفة البضاعة" | /stats?tab=purchases | ✓ |
| Accounting "المصروفات التشغيلية" | /stats?tab=expenses | ✓ |
| Accounting "صافي الربح" | /stats?tab=daily | ✓ |
| Accounting "موبايل" | /stats?tab=sales | ✓ |
| Accounting "إكسسوارات" | /stats?tab=sales | ✓ |
| Accounting "صيانة خارجية" | /stats?tab=maintenance | ✓ |
| Maintenance cards | /stats?tab=maintenance | ✓ |

## Consistency Matrix
| Metric | Accounting Overview | Period Report | ProfitReport | Maintenance Page |
|--------|-------------------|--------------|--------------|-----------------|
| Phone Revenue | ✓ saleDate | ✓ saleDate | ✓ saleDate | N/A |
| Accessories Revenue | ✓ saleDate | ✓ saleDate | ✓ saleDate | N/A |
| Maintenance Revenue | ✓ completedDate | ✓ completedDate | ✓ completedDate | ✓ completedDate |
| Phone COGS | ✓ saleDate | ✓ saleDate | ✓ via periodReport | N/A |
| Accessories COGS | ✓ saleDate | ✓ saleDate | ✓ via periodReport | N/A |
| Maintenance COGS | ✓ completedDate | ✓ completedDate | ✓ via periodReport | ✓ completedDate |
| Expenses | ✓ expenseDate | ✓ expenseDate | ✓ via periodReport | N/A |
