# Reports Tab (ProfitReport.tsx) Audit Findings

## Structure
- 10 tabs: sales, purchases, inventory, maintenance, daily, expenses, installments, sellers, debts, turnover
- Global filter: period (all/today/week/month/year/custom) with dateFrom/dateTo
- Summary cards at top: net profit, profit margin, sales count, maintenance profit
- Charts: daily revenue trend + income sources pie chart
- Export: comprehensive PDF/Excel + individual per-tab exports

## Data Flow Consistency Check

### Sales Tab
- Uses `filteredSales` (frontend filtering by saleDate) ✓
- Shows by-seller breakdown ✓
- Respects global date filter ✓

### Purchases Tab
- Uses `filteredPurchases` (frontend filtering by purchaseDate) ✓
- Shows by-supplier breakdown ✓
- Respects global date filter ✓

### Inventory Tab
- Shows current stock (NOT date-filtered) - this is correct behavior (snapshot, not period)
- Shows stock value, by-type breakdown ✓

### Maintenance Tab
- Uses `MaintenanceMonthlyReport` component with its OWN month selector
- Has `maintenanceCalc` passed as prop (respects global filter via periodReport)
- BUT: `monthlyProfitReport` query uses its own `selectedMonth` state - INDEPENDENT of global filter
- **ISSUE**: The maintenance tab has its own month filter that is separate from the global period filter
- This is actually OK because the maintenance tab is designed to show monthly breakdown independently

### Daily Report Tab
- Has its own date picker (dailyReportDate state)
- Calls `trpc.accounting.reports.daily.useQuery({ date: dailyReportDate })`
- Independent of global filter - this is correct (daily report is for a specific day)

### Expenses Tab
- Uses `expensesChartData` which comes from `expensesSummary` query
- `expensesSummary` uses `periodStartDate`/`periodEndDate` ✓
- Also receives `periodReport` for additional data ✓
- Respects global date filter ✓

### Installments Tab
- Uses `installmentStats` from `trpc.installments.stats.useQuery()` - NO date filter
- Shows all-time installment stats
- **POTENTIAL ISSUE**: Does not respect global date filter

### Sellers Tab
- Uses `salesCalc.bySeller` which is computed from `filteredSales` ✓
- Respects global date filter ✓

### Debts Tab
- Uses `DebtInstallmentSummary` component - calls its own queries internally
- Does NOT respect global date filter (shows all debts)
- This is acceptable - debts are ongoing, not period-bound

### Turnover Tab
- Uses `ProductTurnoverSection` with `dateFrom`/`dateTo` props
- Only passes custom date range (not period-based dates)
- **ISSUE**: When period is "month" or "week", dateFrom/dateTo are empty strings
- The turnover section only gets dates when period="custom"

## Issues Found

1. **Turnover tab doesn't respect non-custom period filters** - dateFrom/dateTo are only set for "custom" period
2. **Installments tab doesn't respect global date filter** - shows all-time stats always
3. **Maintenance tab has independent filter** - acceptable design choice (monthly breakdown)

## Recommendations
- Fix turnover tab to receive the computed filterFrom/filterTo instead of raw dateFrom/dateTo
- Installments: either add date filter or note that it's all-time (acceptable as-is since installments are ongoing)
