> **Refresh head (2027-01-01, WP30-04):** inventory snapshot as of
> the Sprint 3 baseline integrated through #671 (main
> `4649cbaa8a7dd53b98404a1261dfa7c584269e60`). Counts and per-module
> rows below were not regenerated in this docs-only refresh; treat
> them as the snapshot they state, and regenerate before citing
> them against a later main. No module's check status is changed
> by this head.

# Dashboard and security JavaScript inventory

Sprint 3 counts 11 strict and 175 pending. The envelope parser narrows unknown JSON. The full restore coordinator remains unchecked.

Tracked non-test modules, grouped by filename and fetch usage for triage. Dependencies are literal import specifiers. Generated copies are excluded. Strict checks run in pnpm typecheck. Next priorities are workspace persistence, session parsing and API validation.

| Module | Review area | Check | Direct imports |
| --- | --- | --- | --- |
| apps/dashboard/account-connections-workspace.js | other | pending | ./account-connections.js, ./storage.js, ./workspace-snapshot.js |
| apps/dashboard/account-connections.js | other | pending | none detected |
| apps/dashboard/account-linking-workspace.js | API boundary | pending | ./account-linking.js, ./family-registry.js, ./investment-ledger.js, ./storage.js, ./workspace-snapshot.js |
| apps/dashboard/account-linking.js | other | pending | none detected |
| apps/dashboard/ai-command-centre.js | API boundary | pending | ./ai-provider-selection.js, ./ai-research-records.js, ./workforce-command-centre.js, ./workspace-snapshot.js |
| apps/dashboard/ai-explanation-producer.js | other | pending | ./ai-research-records.js |
| apps/dashboard/ai-explanation-workspace.js | other | pending | ./ai-command-centre.js, ./ai-explanation-producer.js, ./ai-provider-selection.js, ./ai-research-records.js, ./investment-corporate-actions.js, ./investment-ledger.js, ./investment-portfolio.js, ./workforce-command-centre.js, ./workspace-snapshot.js |
| apps/dashboard/ai-provider-selection.js | other | pending | ./storage.js |
| apps/dashboard/ai-research-records.js | other | pending | ./storage.js, ./workspace-snapshot.js |
| apps/dashboard/annual-financial-review.js | financial logic | pending | ./monthly-financial-review.js |
| apps/dashboard/app.js | API boundary | pending | ./account-connections.js, ./account-linking.js, ./ai-provider-selection.js, ./ai-research-records.js, ./analytics-runtime/DiversificationAnalysis.js, ./analytics-runtime/FinancialRatios.js, ./annual-financial-review.js, ./asset-allocation-report.js, ./backup.js, ./cagr.js, ./calculators-runtime/FireReadiness.js, ./calculators-runtime/FireScenarioComparison.js, ./calculators-runtime/GoalProgress.js, ./calculators-runtime/RequiredFireContribution.js, ./cashflow-ledger.js, ./cashflow.js, ./confirm-dialog.js, ./consolidated-performance.js, ./csv-export.js, ./csv-import.js, ./exact-paise.js, ./family-registry.js, ./family-shared-ownership.js, ./financial-health-report.js, ./financial-health.js, ./financial-planning-report.js, ./financial-ratios-report.js, ./financial-report.js, ./financial-totals.js, ./fire-simulation-records.js, ./goal-progress-export.js, ./goal-progress-report.js, ./goals-storage.js, ./growth-projection.js, ./historical-snapshots-report.js, ./historical-snapshots.js, ./home-visualisations.js, ./illiquid-assets.js, ./import-history.js, ./instrument-classification.js, ./investment-allocation.js, ./investment-cash-ledger.js, ./investment-concentration.js, ./investment-corporate-actions.js, ./investment-drawdown-calendar-workspace.js, ./investment-drawdown-calendars.js, ./investment-drawdown-report-workspace.js, ./investment-drawdown-snapshot-workspace.js, ./investment-drawdown-snapshots.js, ./investment-exposure-policy.js, ./investment-exposure.js, ./investment-ledger.js, ./investment-performance.js, ./investment-period-comparison-workspace.js, ./investment-statement-reconciliation.js, ./investment-workspace.js, ./ledger-correction-proposals.js, ./ledger-import-templates.js, ./ledger-pending-review.js, ./ledger-reconciliation-findings-log.js, ./ledger-reconciliation-history.js, ./ledger-workspace-collections.js, ./loan-amortization.js, ./market-intelligence-lab.js, ./monthly-financial-review.js, ./obligations-register.js, ./record-filter.js, ./record-sort.js, ./reports-runtime/FireScenarioReport.js, ./restore-drill-record.js, ./restore-preview-dialog.js, ./return-risk.js, ./storage.js, ./tax-estimator.js, ./workspace-security.js, ./workspace-snapshot.js |
| apps/dashboard/asset-allocation-report.js | other | pending | ./analytics-runtime/DiversificationAnalysis.js |
| apps/dashboard/asset-class-views-data.js | other | pending | none detected |
| apps/dashboard/asset-class-views.js | API boundary | pending | ./asset-class-views-data.js, ./investment-corporate-actions.js, ./investment-ledger.js, ./investment-portfolio.js, ./ux-toolkit.js, ./workspace-snapshot.js |
| apps/dashboard/audit-backup.js | access and storage | pending | ./restore-drill-record.js |
| apps/dashboard/backtesting-quant-screen.js | other | pending | none detected |
| apps/dashboard/backtesting-run-history.js | API boundary | pending | ./backtesting-quant-screen.js |
| apps/dashboard/backtesting-run-report.js | other | pending | none detected |
| apps/dashboard/backtesting-run.js | API boundary | pending | ./backtesting-quant-screen.js, ./backtesting-run-report.js |
| apps/dashboard/backtesting-workspace.js | API boundary | pending | ./import-history.js |
| apps/dashboard/backup.js | access and storage | pending | ./account-connections.js, ./account-linking.js, ./ai-provider-selection.js, ./ai-research-records.js, ./cashflow-ledger.js, ./exact-paise.js, ./family-registry.js, ./family-shared-ownership.js, ./financial-totals.js, ./fire-simulation-records.js, ./goals-storage.js, ./historical-snapshots.js, ./illiquid-assets.js, ./import-history.js, ./instrument-classification.js, ./investment-allocation.js, ./investment-cash-ledger.js, ./investment-concentration.js, ./investment-corporate-actions.js, ./investment-drawdown-calendars.js, ./investment-drawdown-snapshots.js, ./investment-exposure-policy.js, ./investment-exposure.js, ./investment-ledger.js, ./investment-statement-reconciliation.js, ./ledger-import-templates.js, ./ledger-pending-review.js, ./ledger-reconciliation-history.js, ./ledger-workspace-collections.js, ./market-intelligence-lab.js, ./obligations-register.js, ./restore-drill-record.js |
| apps/dashboard/budget-overrun-insights.js | other | pending | none detected |
| apps/dashboard/cagr-export.js | financial logic | pending | ./calculators-runtime/Cagr.js |
| apps/dashboard/cagr-report.js | financial logic | pending | ./calculators-runtime/Cagr.js |
| apps/dashboard/cagr.js | financial logic | pending | ./cagr-export.js, ./cagr-report.js, ./calculators-runtime/Cagr.js, ./workspace-security.js |
| apps/dashboard/canonical-timestamp.js | other | strict | none detected |
| apps/dashboard/cashflow-ledger.js | financial logic | pending | ./exact-paise.js, ./workspace-snapshot.js |
| apps/dashboard/cashflow.js | financial logic | pending | ./cashflow-ledger.js, ./confirm-dialog.js, ./exact-paise.js, ./render-window.js, ./storage.js, ./workspace-snapshot.js |
| apps/dashboard/confirm-dialog.js | other | pending | none detected |
| apps/dashboard/consolidated-holdings.js | other | pending | none detected |
| apps/dashboard/consolidated-performance.js | other | pending | ./analytics-runtime/ConsolidatedPerformance.js, ./investment-corporate-actions.js, ./investment-ledger.js, ./investment-portfolio.js, ./workspace-snapshot.js |
| apps/dashboard/csv-export.js | other | strict | none detected |
| apps/dashboard/csv-import.js | other | pending | ./exact-paise.js |
| apps/dashboard/exact-paise.js | financial logic | strict | none detected |
| apps/dashboard/family-registry.js | other | pending | none detected |
| apps/dashboard/family-setup-data.js | other | pending | ./ux-toolkit.js |
| apps/dashboard/family-setup.js | API boundary | pending | ./account-linking.js, ./confirm-dialog.js, ./family-registry.js, ./family-setup-data.js, ./investment-ledger.js, ./storage.js, ./ux-toolkit.js, ./workspace-security.js, ./workspace-snapshot.js |
| apps/dashboard/family-shared-ownership-workspace.js | other | pending | ./family-shared-ownership.js, ./storage.js, ./ux-toolkit.js, ./workspace-snapshot.js |
| apps/dashboard/family-shared-ownership.js | other | pending | ./workspace-snapshot.js |
| apps/dashboard/financial-health-report.js | financial logic | pending | none detected |
| apps/dashboard/financial-health.js | financial logic | pending | none detected |
| apps/dashboard/financial-intelligence-workspace.js | financial logic | pending | ./financial-intelligence.js |
| apps/dashboard/financial-intelligence.js | financial logic | pending | ./ux-toolkit.js |
| apps/dashboard/financial-planning-report.js | financial logic | pending | ./calculators-runtime/FinancialPlanning.js, ./reports-runtime/FinancialPlanningReport.js |
| apps/dashboard/financial-ratios-report.js | financial logic | pending | ./analytics-runtime/FinancialRatios.js |
| apps/dashboard/financial-report.js | financial logic | pending | none detected |
| apps/dashboard/financial-totals.js | financial logic | strict | ./exact-paise.js |
| apps/dashboard/fire-simulation-records.js | financial logic | pending | ./calculators-runtime/FireSimulator.js, ./storage.js, ./workspace-snapshot.js |
| apps/dashboard/fire-simulator-input.js | financial logic | strict | ./exact-paise.js |
| apps/dashboard/fire-simulator-workspace.js | financial logic | pending | ./calculators-runtime/FireSimulator.js, ./fire-simulation-records.js, ./fire-simulator-input.js, ./workspace-snapshot.js |
| apps/dashboard/goal-progress-export.js | other | pending | none detected |
| apps/dashboard/goal-progress-report.js | other | pending | none detected |
| apps/dashboard/goals-storage.js | access and storage | pending | ./exact-paise.js, ./storage.js |
| apps/dashboard/growth-projection-report.js | other | pending | ./calculators-runtime/CompoundGrowth.js |
| apps/dashboard/growth-projection.js | other | pending | ./calculators-runtime/CompoundGrowth.js, ./growth-projection-report.js, ./workspace-security.js |
| apps/dashboard/historical-snapshots-report.js | other | pending | ./historical-snapshots.js |
| apps/dashboard/historical-snapshots.js | other | pending | ./exact-paise.js, ./financial-totals.js |
| apps/dashboard/home-visualisations.js | other | pending | none detected |
| apps/dashboard/illiquid-assets-workspace.js | other | pending | ./illiquid-assets.js, ./storage.js, ./workspace-snapshot.js |
| apps/dashboard/illiquid-assets.js | other | pending | ./family-shared-ownership.js, ./workspace-snapshot.js |
| apps/dashboard/import-history.js | other | pending | ./storage.js |
| apps/dashboard/instrument-classification-workspace.js | other | pending | ./instrument-classification.js, ./investment-ledger.js, ./storage.js, ./workspace-snapshot.js |
| apps/dashboard/instrument-classification.js | other | pending | none detected |
| apps/dashboard/intelligence-providers-workspace.js | other | pending | ./ai-research-records.js, ./analytics-runtime/ConsolidatedPerformance.js, ./fire-simulation-records.js, ./intelligence-providers.js, ./investment-corporate-actions.js, ./investment-ledger.js, ./investment-portfolio.js, ./investment-tax-lots.js, ./obligations-register.js, ./portfolio-risk.js, ./reports-runtime/MonthlyFamilyOfficeReport.js, ./workspace-snapshot.js |
| apps/dashboard/intelligence-providers.js | other | pending | none detected |
| apps/dashboard/investment-allocation-workspace.js | financial logic | pending | ./confirm-dialog.js, ./instrument-classification.js, ./investment-allocation.js, ./investment-corporate-actions.js, ./investment-ledger.js, ./investment-portfolio.js, ./storage.js, ./workspace-snapshot.js |
| apps/dashboard/investment-allocation.js | financial logic | pending | ./analytics-runtime/PortfolioRiskSummary.js, ./instrument-classification.js |
| apps/dashboard/investment-cash-correction-picker.js | financial logic | pending | none detected |
| apps/dashboard/investment-cash-ledger.js | financial logic | pending | ./canonical-timestamp.js, ./exact-paise.js, ./workspace-snapshot.js |
| apps/dashboard/investment-cash-render-window.js | financial logic | pending | ./render-window.js |
| apps/dashboard/investment-cash-workspace.js | financial logic | pending | ./investment-cash-correction-picker.js, ./investment-cash-ledger.js, ./investment-cash-render-window.js, ./investment-ledger.js, ./storage.js, ./workspace-snapshot.js |
| apps/dashboard/investment-concentration-workspace.js | financial logic | pending | ./confirm-dialog.js, ./instrument-classification.js, ./investment-concentration.js, ./investment-corporate-actions.js, ./investment-ledger.js, ./investment-portfolio.js, ./storage.js, ./workspace-snapshot.js |
| apps/dashboard/investment-concentration.js | financial logic | pending | ./instrument-classification.js |
| apps/dashboard/investment-corporate-actions-workspace.js | financial logic | pending | ./investment-corporate-actions.js, ./investment-ledger.js, ./investment-portfolio.js, ./storage.js, ./workspace-snapshot.js |
| apps/dashboard/investment-corporate-actions.js | financial logic | pending | ./workspace-snapshot.js |
| apps/dashboard/investment-csv-workspace.js | financial logic | pending | ./import-history.js, ./investment-allocation.js, ./investment-csv.js, ./storage.js, ./workspace-snapshot.js |
| apps/dashboard/investment-csv.js | financial logic | pending | ./investment-cash-ledger.js, ./investment-ledger.js |
| apps/dashboard/investment-drawdown-acquisition.js | financial logic | pending | ./investment-cash-ledger.js, ./investment-corporate-actions.js, ./investment-drawdown-snapshots.js, ./investment-ledger.js, ./investment-portfolio.js |
| apps/dashboard/investment-drawdown-calendar-workspace.js | financial logic | pending | ./workspace-snapshot.js |
| apps/dashboard/investment-drawdown-calendars.js | financial logic | pending | none detected |
| apps/dashboard/investment-drawdown-report-workspace.js | financial logic | pending | ./calculators-runtime/InvestmentDrawdownMath.js, ./investment-drawdown-report.js, ./investment-drawdown-series.js |
| apps/dashboard/investment-drawdown-report.js | financial logic | pending | none detected |
| apps/dashboard/investment-drawdown-series.js | financial logic | pending | ./investment-drawdown-acquisition.js, ./investment-drawdown-calendars.js, ./investment-drawdown-snapshots.js |
| apps/dashboard/investment-drawdown-snapshot-workspace.js | financial logic | pending | ./investment-drawdown-acquisition.js, ./workspace-snapshot.js |
| apps/dashboard/investment-drawdown-snapshots.js | financial logic | pending | ./investment-cash-ledger.js, ./investment-ledger.js |
| apps/dashboard/investment-exposure-policy-workspace.js | financial logic | pending | ./investment-corporate-actions.js, ./investment-exposure-policy.js, ./investment-exposure.js, ./investment-ledger.js, ./investment-portfolio.js, ./storage.js, ./workspace-snapshot.js |
| apps/dashboard/investment-exposure-policy.js | financial logic | pending | none detected |
| apps/dashboard/investment-exposure-workspace.js | financial logic | pending | ./investment-corporate-actions.js, ./investment-exposure.js, ./investment-ledger.js, ./investment-portfolio.js, ./storage.js, ./workspace-snapshot.js |
| apps/dashboard/investment-exposure.js | financial logic | pending | none detected |
| apps/dashboard/investment-ledger.js | financial logic | pending | ./canonical-timestamp.js, ./exact-paise.js, ./workspace-snapshot.js |
| apps/dashboard/investment-performance-export.js | financial logic | pending | none detected |
| apps/dashboard/investment-performance.js | financial logic | pending | ./calculators-runtime/InvestmentPerformanceMath.js, ./confirm-dialog.js, ./investment-performance-export.js, ./workspace-security.js |
| apps/dashboard/investment-period-comparison-report.js | financial logic | pending | none detected |
| apps/dashboard/investment-period-comparison-workspace.js | financial logic | pending | ./calculators-runtime/InvestmentDrawdownMath.js, ./investment-drawdown-series.js, ./investment-period-comparison-report.js, ./investment-period-comparison.js |
| apps/dashboard/investment-period-comparison.js | financial logic | pending | none detected |
| apps/dashboard/investment-portfolio-overview.js | financial logic | pending | ./consolidated-holdings.js, ./investment-cash-ledger.js, ./investment-corporate-actions.js, ./investment-ledger.js, ./investment-portfolio.js, ./workspace-snapshot.js |
| apps/dashboard/investment-portfolio-report.js | financial logic | pending | none detected |
| apps/dashboard/investment-portfolio-snapshot-workspace.js | financial logic | pending | ./account-linking.js, ./analytics-runtime/PortfolioSnapshot.js, ./family-registry.js, ./investment-corporate-actions.js, ./investment-portfolio-snapshot.js, ./models-runtime/index.js, ./reports-runtime/PortfolioSnapshotReport.js, ./storage.js, ./ux-toolkit.js, ./workspace-snapshot.js |
| apps/dashboard/investment-portfolio-snapshot.js | financial logic | pending | ./account-linking.js, ./family-registry.js, ./investment-cash-ledger.js, ./investment-exposure.js, ./investment-ledger.js, ./investment-portfolio.js |
| apps/dashboard/investment-portfolio-xirr.js | financial logic | pending | ./investment-cash-ledger.js, ./investment-ledger.js, ./investment-portfolio.js |
| apps/dashboard/investment-portfolio.js | financial logic | pending | ./analytics-runtime/InvestmentLedgerAnalysis.js, ./investment-cash-ledger.js, ./investment-corporate-actions.js, ./investment-ledger.js, ./investment-portfolio-report.js, ./models-runtime/index.js, ./workspace-snapshot.js |
| apps/dashboard/investment-statement-reconciliation-workspace.js | financial logic | pending | ./investment-ledger.js, ./investment-statement-reconciliation.js, ./render-window.js, ./storage.js, ./workspace-snapshot.js |
| apps/dashboard/investment-statement-reconciliation.js | financial logic | pending | ./canonical-timestamp.js, ./investment-corporate-actions.js, ./investment-ledger.js, ./investment-portfolio.js |
| apps/dashboard/investment-tax-lots-workspace.js | financial logic | pending | ./investment-corporate-actions.js, ./investment-ledger.js, ./investment-tax-lots.js, ./render-window.js, ./workspace-snapshot.js |
| apps/dashboard/investment-tax-lots.js | financial logic | pending | ./analytics-runtime/TaxLotAnalysis.js, ./models-runtime/index.js |
| apps/dashboard/investment-workspace.js | financial logic | pending | ./account-linking.js, ./calculators-runtime/InvestmentPerformanceMath.js, ./family-registry.js, ./investment-allocation-workspace.js, ./investment-cash-ledger.js, ./investment-cash-workspace.js, ./investment-ledger.js, ./investment-portfolio-overview.js, ./investment-portfolio.js, ./render-window.js, ./storage.js, ./workspace-snapshot.js |
| apps/dashboard/ledger-correction-proposals-workspace.js | financial logic | pending | ./ledger-correction-proposals.js, ./render-window.js, ./workspace-snapshot.js |
| apps/dashboard/ledger-correction-proposals.js | financial logic | pending | none detected |
| apps/dashboard/ledger-finding-evidence-workspace.js | financial logic | pending | ./ledger-finding-evidence.js, ./storage.js, ./workspace-snapshot.js |
| apps/dashboard/ledger-finding-evidence.js | financial logic | pending | none detected |
| apps/dashboard/ledger-import-templates-workspace.js | financial logic | pending | ./ledger-import-templates.js, ./storage.js, ./workspace-snapshot.js |
| apps/dashboard/ledger-import-templates.js | financial logic | pending | none detected |
| apps/dashboard/ledger-import-workspace.js | financial logic | pending | ./ledger-import-templates.js, ./ledger-import.js, ./render-window.js, ./workspace-snapshot.js |
| apps/dashboard/ledger-import.js | financial logic | pending | none detected |
| apps/dashboard/ledger-pending-review-workspace.js | financial logic | pending | ./investment-ledger.js, ./ledger-pending-review.js, ./ledger-review-operations.js, ./render-window.js, ./storage.js, ./workspace-snapshot.js |
| apps/dashboard/ledger-pending-review.js | financial logic | pending | none detected |
| apps/dashboard/ledger-reconciliation-findings-log-workspace.js | financial logic | pending | ./ledger-reconciliation-findings-log.js, ./render-window.js, ./storage.js, ./workspace-snapshot.js |
| apps/dashboard/ledger-reconciliation-findings-log.js | financial logic | pending | none detected |
| apps/dashboard/ledger-reconciliation-history-workspace.js | financial logic | pending | ./investment-statement-reconciliation.js, ./ledger-reconciliation-history.js, ./ledger-review-operations.js, ./storage.js, ./workspace-snapshot.js |
| apps/dashboard/ledger-reconciliation-history.js | financial logic | pending | none detected |
| apps/dashboard/ledger-review-operations.js | financial logic | pending | ./investment-ledger.js, ./ledger-pending-review.js, ./ledger-reconciliation-history.js |
| apps/dashboard/ledger-workspace-collections.js | financial logic | pending | ./canonical-timestamp.js, ./ledger-correction-proposals.js, ./ledger-finding-evidence.js, ./ledger-reconciliation-findings-log.js, ./storage.js, ./workspace-snapshot.js |
| apps/dashboard/loan-amortization-report.js | other | pending | ./calculators-runtime/LoanAmortizationMath.js |
| apps/dashboard/loan-amortization.js | other | pending | ./calculators-runtime/LoanAmortizationMath.js, ./loan-amortization-report.js, ./workspace-security.js |
| apps/dashboard/market-intelligence-lab.js | other | pending | none detected |
| apps/dashboard/market-intelligence-workspace.js | other | pending | ./market-intelligence-lab.js, ./workspace-snapshot.js |
| apps/dashboard/mission6-view-data.js | other | pending | ./financial-totals.js, ./historical-snapshots.js |
| apps/dashboard/mission6-views.js | API boundary | pending | ./confirm-dialog.js, ./goals-storage.js, ./historical-snapshots.js, ./import-history.js, ./mission6-view-data.js, ./storage.js, ./workspace-snapshot.js |
| apps/dashboard/monthly-financial-review.js | financial logic | pending | ./cashflow-ledger.js |
| apps/dashboard/obligations-register-workspace.js | other | pending | ./obligations-register.js, ./storage.js, ./workspace-snapshot.js |
| apps/dashboard/obligations-register.js | other | pending | ./workspace-snapshot.js |
| apps/dashboard/onboarding-workspace.js | API boundary | pending | ./cashflow-ledger.js, ./exact-paise.js, ./goals-storage.js, ./investment-ledger.js, ./onboarding.js, ./storage.js, ./workspace-security.js |
| apps/dashboard/onboarding.js | other | pending | none detected |
| apps/dashboard/operator-auth.js | access and storage | pending | none detected |
| apps/dashboard/paper-portfolio-report.js | financial logic | pending | none detected |
| apps/dashboard/paper-portfolio.js | financial logic | pending | ./backtesting-quant-screen.js, ./paper-portfolio-report.js |
| apps/dashboard/planning-workspace.js | other | pending | ./analytics-runtime/PlanningAnalysis.js, ./cashflow-ledger.js, ./goals-storage.js, ./storage.js, ./workspace-security.js, ./workspace-snapshot.js |
| apps/dashboard/portfolio-risk-workspace.js | financial logic | pending | ./investment-corporate-actions.js, ./investment-ledger.js, ./investment-portfolio.js, ./portfolio-risk.js, ./workspace-snapshot.js |
| apps/dashboard/portfolio-risk.js | financial logic | pending | ./analytics-runtime/PortfolioRiskSummary.js, ./exact-paise.js, ./instrument-classification.js |
| apps/dashboard/record-filter.js | other | strict | none detected |
| apps/dashboard/record-sort.js | other | strict | none detected |
| apps/dashboard/render-window.js | other | pending | none detected |
| apps/dashboard/restore-drill-record.js | other | pending | ./canonical-timestamp.js |
| apps/dashboard/restore-preview-dialog.js | other | pending | ./confirm-dialog.js |
| apps/dashboard/return-risk-report.js | financial logic | pending | ./analytics-runtime/RiskAnalysis.js |
| apps/dashboard/return-risk.js | financial logic | pending | ./analytics-runtime/RiskAnalysis.js, ./return-risk-report.js, ./workspace-security.js |
| apps/dashboard/storage.js | access and storage | pending | none detected |
| apps/dashboard/tax-estimate-export.js | financial logic | pending | ./calculators-runtime/ProgressiveTaxMath.js |
| apps/dashboard/tax-estimator.js | financial logic | pending | ./calculators-runtime/ProgressiveTaxMath.js, ./tax-estimate-export.js, ./workspace-security.js |
| apps/dashboard/ux-toolkit.js | other | pending | none detected |
| apps/dashboard/workforce-command-centre.js | API boundary | pending | none detected |
| apps/dashboard/workspace-security.js | access and storage | strict | none detected |
| apps/dashboard/workspace-snapshot.js | other | pending | none detected |
| scripts/dashboard/backtesting-backup-browser-smoke.mjs | access and storage | pending | ./serve.mjs, ./smoke-harness.mjs, node:assert/strict, node:events, node:fs/promises, node:module, node:os, node:path |
| scripts/dashboard/backtesting-run-fixture.mjs | other | pending | none detected |
| scripts/dashboard/backtesting-run.mjs | other | pending | ../../packages/backtesting/dist/index.js, node:crypto |
| scripts/dashboard/committee-automation-service.mjs | other | pending | ../../packages/ai/dist/index.js, ../../packages/automation/dist/index.js, node:path, node:process |
| scripts/dashboard/e2e-http-journey.mjs | API boundary | pending | ../../packages/backtesting/dist/index.js, ./serve.mjs, ./smoke-harness.mjs, node:assert/strict, node:buffer, node:crypto, node:events, node:fs/promises, node:os, node:path, node:process |
| scripts/dashboard/e2e-product-journey.mjs | API boundary | pending | ../../packages/backtesting/dist/index.js, ./serve.mjs, ./smoke-harness.mjs, node:assert/strict, node:buffer, node:crypto, node:events, node:fs/promises, node:module, node:os, node:path, node:process |
| scripts/dashboard/fire-planner-browser-smoke.mjs | financial logic | pending | ./serve.mjs, ./smoke-harness.mjs, node:assert/strict, node:buffer, node:events, node:fs/promises, node:module, node:os, node:path, node:url |
| scripts/dashboard/graceful-shutdown.mjs | other | pending | node:timers |
| scripts/dashboard/ledger-persistence.mjs | access and storage | pending | ../../apps/dashboard/account-linking.js, ../../apps/dashboard/investment-corporate-actions.js, ../../apps/dashboard/investment-statement-reconciliation.js, ../../apps/dashboard/ledger-correction-proposals.js, ../../apps/dashboard/ledger-finding-evidence.js, ../../apps/dashboard/ledger-workspace-collections.js, ../../packages/analytics/dist/index.js, ../../packages/core/dist/index.js, ../../packages/models/dist/index.js, node:buffer, node:crypto |
| scripts/dashboard/ollama-proxy.mjs | other | pending | node:process, node:url, node:util |
| scripts/dashboard/operator-auth.mjs | access and storage | strict | node:crypto, node:process |
| scripts/dashboard/operator-session.mjs | access and storage | pending | node:crypto |
| scripts/dashboard/paper-portfolio-persistence.mjs | access and storage | pending | ../security/private-file.mjs, ./backtesting-run.mjs, node:buffer, node:crypto, node:fs, node:os, node:path, node:process |
| scripts/dashboard/paper-portfolio.mjs | financial logic | pending | ../../packages/backtesting/dist/index.js, ./backtesting-run.mjs |
| scripts/dashboard/prepare-calculators.mjs | other | pending | ../core-runtime/index.js, ./common/Currency.js, ./common/Money.js, ./domain/Entity.js, ./domain/Identifier.js, ./domain/ValueObject.js, ./errors/DomainError.js, ./family-wealth/FamilyAccount.js, ./family-wealth/FamilyInstitution.js, ./family-wealth/FamilyMember.js, ./family-wealth/InvestmentTaxonomy.js, ./family-wealth/ManualAssetHolding.js, ./guard/Guard.js, ./investments/CorporateActionCollection.js, ./investments/InvestmentAccountType.js, ./investments/InvestmentTransaction.js, ./investments/InvestmentTransactionType.js, node:fs/promises, node:path, node:process, node:url |
| scripts/dashboard/research-provenance.mjs | other | pending | ../../packages/market-intelligence/dist/index.js, ../../packages/research/dist/index.js, ./backtesting-run.mjs, node:buffer, node:crypto, node:fs, node:path |
| scripts/dashboard/serve.mjs | access and storage | pending | ../../packages/backtesting/dist/index.js, ../../packages/models/dist/index.js, ./backtesting-run.mjs, ./committee-automation-service.mjs, ./graceful-shutdown.mjs, ./ledger-persistence.mjs, ./ollama-proxy.mjs, ./operator-auth.mjs, ./operator-session.mjs, ./paper-portfolio-persistence.mjs, ./paper-portfolio.mjs, ./research-provenance.mjs, ./server-audit.mjs, ./server-health.mjs, ./server-integrations.mjs, ./server-log.mjs, ./server-metrics.mjs, ./server-monitoring.mjs, ./side-store-backup.mjs, ./workforce-service.mjs, ./workspace-database.mjs, node:buffer, node:crypto, node:fs, node:fs/promises, node:http, node:path, node:process, node:url |
| scripts/dashboard/server-audit.mjs | access and storage | pending | node:fs, node:path, node:process |
| scripts/dashboard/server-health.mjs | access and storage | pending | none detected |
| scripts/dashboard/server-integrations.mjs | access and storage | pending | none detected |
| scripts/dashboard/server-log.mjs | access and storage | pending | node:crypto, node:process |
| scripts/dashboard/server-metrics.mjs | access and storage | pending | none detected |
| scripts/dashboard/server-monitoring.mjs | access and storage | pending | node:fs |
| scripts/dashboard/store-envelope.mjs | persisted backup validation | strict | node:buffer, node:crypto |
| scripts/dashboard/side-store-backup.mjs | access and storage | pending | ../security/private-file.mjs, ./backtesting-run.mjs, node:buffer, node:crypto, node:fs, node:path, node:process, ./store-envelope.mjs |
| scripts/dashboard/smoke-harness.mjs | other | pending | node:process |
| scripts/dashboard/statement-reconciliation-browser-smoke.mjs | API boundary | pending | ./serve.mjs, ./smoke-harness.mjs, node:assert/strict, node:events, node:fs/promises, node:module, node:os, node:path |
| scripts/dashboard/workforce-service.mjs | other | pending | ../../packages/ai/dist/index.js, node:crypto, node:path, node:process |
| scripts/dashboard/workspace-database.mjs | access and storage | pending | ../../apps/dashboard/backup.js, ../security/private-file.mjs, node:buffer, node:crypto, node:fs, node:os, node:path, node:process, node:sqlite |
| scripts/security/Generate-LicenseInventory.mjs | access and storage | pending | ./Inspect-PackedLicenseArtifacts.mjs, node:crypto, node:fs/promises, node:path, node:process, node:url |
| scripts/security/Inspect-PackedLicenseArtifacts.mjs | access and storage | pending | node:child_process, node:crypto, node:fs/promises, node:os, node:path, node:process, node:url |
| scripts/security/private-file.mjs | access and storage | strict | node:child_process, node:crypto, node:fs, node:path, node:process |
| apps/dashboard/review-desk.js | API boundary | pending | browser fetch, FormData and local file input |
