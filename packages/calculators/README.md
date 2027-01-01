# @pfo/calculators

## Overview

This package contains deterministic, reusable, and unit-testable financial calculations for PFO OS. Financial calculations belong here rather than inside application or presentation code.

## Implemented

### Compound annual growth rate (CAGR)

```typescript
import { calculateCagr } from '@pfo/calculators';

const annualizedRate = calculateCagr({
    beginningValue: 1000,
    endingValue: 1331,
    periods: 3
});

// 0.1 means 10% per period (typically per year).
```

CAGR requires finite, strictly positive beginning and ending values and a finite, positive period count. It returns a decimal rate. It does not account for deposits, withdrawals, taxes, fees, inflation, or interim cash flows.

### Compound-growth projection

```typescript
import { projectCompoundGrowth } from '@pfo/calculators';

const projectedValue = projectCompoundGrowth({
    initialValue: 1000,
    annualRate: 0.07,
    periods: 10,
    contributionPerPeriod: 100,
    contributionTiming: 'end'
});
```

The projection compounds annually. The annual rate is a decimal, periods are whole years, and recurring contributions are annual. The caller must supply and disclose assumptions. The result is a mathematical scenario—not a forecast or guarantee—and excludes taxes, fees, inflation, volatility, and changing contributions.

### FIRE readiness scenario

```typescript
import { calculateFireReadiness } from '@pfo/calculators';

const readiness = calculateFireReadiness({
    currentPortfolio: 1_000_000,
    annualContribution: 100_000,
    yearsToRetirement: 10,
    expectedAnnualReturn: 0.07,
    annualInflationRate: 0.04,
    annualRetirementSpendingToday: 300_000,
    withdrawalRate: 0.04,
    contributionTiming: 'end'
});
```

The calculator estimates projected portfolio value using a nominal annual return and constant nominal annual contributions. It inflates annual retirement spending from today's money to the retirement year, then calculates the target corpus as that spending divided by the caller-supplied withdrawal rate. A positive `surplusOrShortfall` means the projected value exceeds the target; a negative value means a shortfall.

This is a deterministic screening scenario, not a probability model, financial recommendation, or guarantee. It excludes taxes, fees, volatility, sequence-of-returns risk, changing contributions, pension/benefit income, and longevity adjustments. The withdrawal rate and all return/inflation assumptions must be chosen and disclosed by the caller.

### FIRE scenario comparison

```typescript
import { compareFireReadinessScenarios } from '@pfo/calculators';

const comparison = compareFireReadinessScenarios([
    {
        id: 'base',
        name: 'Base case',
        input: {
            currentPortfolio: 1_000_000,
            annualContribution: 100_000,
            yearsToRetirement: 10,
            expectedAnnualReturn: 0.07,
            annualInflationRate: 0.04,
            annualRetirementSpendingToday: 300_000,
            withdrawalRate: 0.04,
            contributionTiming: 'end'
        }
    },
    {
        id: 'lower-return',
        name: 'Lower return',
        input: {
            currentPortfolio: 1_000_000,
            annualContribution: 100_000,
            yearsToRetirement: 10,
            expectedAnnualReturn: 0.04,
            annualInflationRate: 0.04,
            annualRetirementSpendingToday: 300_000,
            withdrawalRate: 0.04,
            contributionTiming: 'end'
        }
    }
]);
```

Each comparison scenario supplies its own complete assumptions. Results preserve input order and return the scenario ID/name, the original inputs, and the existing FIRE readiness result. IDs must be non-empty and unique; names must be non-empty. Invalid financial assumptions are rejected by the underlying calculator. The function does not rank scenarios or recommend an assumption set. This is a deterministic comparison, not a probability model or a guarantee.

### Required annual FIRE contribution

```typescript
import { calculateRequiredFireContribution } from '@pfo/calculators';

const required = calculateRequiredFireContribution({
    currentPortfolio: 1_000_000,
    yearsToRetirement: 10,
    expectedAnnualReturn: 0.07,
    annualInflationRate: 0.04,
    annualRetirementSpendingToday: 300_000,
    withdrawalRate: 0.04,
    contributionTiming: 'end'
});

console.log(required.requiredAnnualContribution);
```

The solver calculates the inflation-adjusted target corpus and solves for the constant nominal annual contribution that reaches it under the supplied return and contribution-timing assumptions. It returns both the required annual contribution and the existing FIRE readiness result. Contribution timing supports `beginning` and `end`, and defaults to `end`. If the current portfolio already meets the target, the required contribution is zero. If a shortfall remains and retirement is now (zero years remaining), it throws because future contributions cannot close that shortfall in this model.

This is deterministic scenario math, not a recommendation or guarantee. It excludes taxes, fees, volatility, sequence-of-returns risk, changing contributions, pension/benefit income, and longevity adjustments. The contribution is held constant in nominal terms; assumptions should be disclosed and tested for sensitivity.

### FIRE lifecycle simulation, sensitivity and Monte Carlo

`simulateFireLifecycle`, `fireSensitivityTable`, `compareFireSimulationScenarios` and `simulateFireMonteCarlo` (in `FireSimulator.ts`) are simulations under caller-supplied assumptions only — never forecasts, recommendations or guarantees. No return, inflation, withdrawal-rate or volatility default exists in the module; every assumption must be supplied and is echoed in the result. The return assumption is an **effective** annual rate (monthly rate `(1 + r)^(1/12) - 1`, not `r/12`); inflation, expenses and contributions follow deterministic stated paths, and taxes/fees are excluded.

Sensitivity rows vary **one assumption at a time** around the caller's base (deltas are caller-supplied) and carry the absolute return/inflation/contribution each row used. They are directional variations, not adverse/base/best cases, not bounds on outcomes and not a combined stress. A variation that would leave the valid range (return ≤ −100%, inflation < 0%) is omitted rather than clamped, so a table can be asymmetric near those bounds; each omitted variation is named in the result (`omittedVariations` on every FIRE sensitivity row, `omittedScenarios` plus the `disclosure` text in planning sensitivity, whose `onTrackCount`/`scenarioCount` count only evaluated rows), and a contribution delta above 100% is refused. Rows whose run ended before the target age flag `balanceAtTargetAgeIsEndingBalance` instead of presenting an ending balance as a target-age balance, and rows cut short by the 1200-month cap flag `simulationTruncated`, so a null depletion/FI age reads as "not depleted/reached by `simulationEndAgeYears`", never as survival to life expectancy.

Monte Carlo requires caller-supplied trials, seed and volatility, and echoes all three plus the return/inflation assumptions. Monthly returns are independent normal draws whose **arithmetic** mean comes from the effective annual return (standard deviation `annualVolatility/sqrt(12)`) — not a geometric/compound (CAGR-style) rate, so with volatility above zero the median path is expected to lag the deterministic path at the same return (volatility drag), as `returnModel` states — floored at −99%/month; the floor truncates the left tail and raises the effective mean whenever it binds, so floored draws are counted (`flooredMonthlyDraws`) and warned. Percentiles are nearest-rank over sorted ending balances (median averages the two middle balances for an even trial count); the exact model and percentile definitions travel in `returnModel`/`percentileMethod`. `survivedShare` is a share of simulated paths, not a probability of real outcomes, and is explicitly "not depleted by the cap" when the 1200-month truncation binds.

Persisted runs are stale for the monthly report after the existing 45-day limit; that threshold is implemented policy still pending owner ruling (AUDIT-01 OD-04) and is disclosed wherever it applies rather than treated as settled.

### XIRR (irregular cash-flow return)

```typescript
import { calculateXirr } from '@pfo/calculators';

const annualizedReturn = calculateXirr([
    { date: new Date('2021-01-01T00:00:00.000Z'), amount: -1000 },
    { date: new Date('2022-01-01T00:00:00.000Z'), amount: 1210 }
]);
```

Amounts must be finite; negative values represent outflows and positive values represent inflows. Dates must be valid Date objects. The solver uses ACT/365 day fractions and bisection. To avoid silently selecting among multiple possible roots, the current implementation requires exactly one sign change after netting cash flows on the same date. Cash-flow streams with multiple sign changes are rejected rather than assigned a potentially ambiguous return.

### Return-series risk-adjusted metrics

```typescript
import { analyzeReturnSeriesRiskMath, calculateTurnoverRatio } from '@pfo/calculators';

const risk = analyzeReturnSeriesRiskMath({
    dailyReturns: [0.01, -0.02, 0.03, -0.01, 0.02],
    tradingDaysPerYear: 252,
    riskFreeRateAnnual: 0.06,
    minimumAcceptableReturnAnnual: 0,
    benchmarkDailyReturns: [0.005, -0.01, 0.02, -0.005, 0.015]
});

const turnover = calculateTurnoverRatio({
    grossTradedMinorUnits: 190_000,
    averagePortfolioValueMinorUnits: 997_500
});
```

Volatility is the annualised sample standard deviation (divisor n-1) of the daily simple returns, scaled by sqrt(tradingDaysPerYear). Sharpe divides the mean daily excess return over the daily risk-free rate by the daily volatility; Sortino divides the mean daily excess over the daily minimum acceptable return by the downside deviation below that target (population mean of squared downside deviations). Annual rates convert to daily rates by compounding: (1 + annual) ^ (1 / tradingDaysPerYear) - 1. Tracking error is the annualised sample standard deviation of the daily active returns (strategy minus benchmark); the information ratio is the annualised mean active return divided by it. Turnover is total gross traded value (buys plus sells, before costs) divided by average portfolio value — a per-run ratio, not annualised.

No risk-free rate, minimum acceptable return or trading-days-per-year is defaulted: Sharpe/Sortino are reported unavailable when their explicit rate is missing, and every metric that cannot be computed (fewer than two returns, zero variance for Sharpe, zero downside deviation for Sortino, zero tracking error for the information ratio) is reported unavailable with its reason, never guessed. All ratios are floating-point reports only, never used for cash accounting.

### Net worth

```typescript
import { calculateNetWorth } from '@pfo/calculators';
import { Currency, Money } from '@pfo/models';

const result = calculateNetWorth({
    currency: Currency.INR,
    positions: [
        { id: 'cash-account-1', kind: 'asset', category: 'Cash', value: new Money(100_000) },
        { id: 'home-loan-1', kind: 'liability', category: 'Loans', value: new Money(25_000) }
    ]
});
```

Net worth returns total assets, total liabilities, and net worth as `Money` values. Every position must have a unique, stable canonical ID, a non-empty category, a non-negative value, and the requested currency. The calculator does not convert currencies or infer whether different source records represent the same economic holding. The caller must map each holding once and explicitly convert amounts before aggregation.

### Asset allocation

```typescript
import { calculateAssetAllocation } from '@pfo/calculators';
import { Currency, Money } from '@pfo/models';

const allocation = calculateAssetAllocation({
    currency: Currency.INR,
    positions: [
        { id: 'cash-account-1', kind: 'asset', category: 'Cash', value: new Money(25_000) },
        { id: 'equity-fund-1', kind: 'asset', category: 'Equity', value: new Money(75_000) }
    ]
});
```

Asset allocation groups asset positions by their supplied category and returns each category's value and weight as a fraction from 0 to 1. Liability positions are validated but excluded from allocation. Category names are trimmed and output is sorted deterministically. No asset positions returns an empty allocation; asset positions with a zero total are rejected because weights would be undefined.

## Implemented: loan amortization

`calculateLoanAmortization` builds a fixed-payment monthly schedule from a validated `Loan` and an explicit first payment date. It uses the nominal annual rate divided by 12, calculates interest from each period's opening balance, applies payment at period end, caps the final payment at the amount due, and returns period-level opening balance, interest, payment, principal paid, and closing balance. It also reports total interest/payments/principal paid, remaining balance, and whether the loan is fully paid off.

The schedule preserves the first payment's UTC day-of-month where possible (for example, January 31 → February 28 → March 31). There is no currency-specific rounding, fees, taxes, rate changes, or daily-interest accrual. A payment that does not exceed initial period interest is rejected; reaching the maximum schedule length returns the remaining balance with `paidOff=false`. These are explicit calculation assumptions, not lender quotes.

## Implemented: caller-defined progressive tax estimation

`estimateProgressiveTax` applies caller-supplied marginal tax brackets to an explicit taxable income. Brackets must be ordered by strictly increasing upper bounds, the final bracket must be unbounded, currencies must match, and marginal rates must be non-decreasing. The result includes estimated tax, after-tax income, effective tax rate (null for zero income), and the rate used for the final occupied bracket.

No jurisdiction-specific rates or tax rules are embedded. Deductions, credits, exemptions, surcharges, cess, filing status, and other local rules are outside this calculator and must be handled explicitly by the caller. The result is a mathematical estimate, not tax advice.

### Needs-based coverage gap (WP30-12)

```typescript
import { analyzeCoverageGap } from '@pfo/calculators';

const result = analyzeCoverageGap({
    needs: {
        incomeReplacementAnnualPaise: 1_200_000,
        incomeReplacementYears: 10,
        outstandingLiabilitiesPaise: 3_000_000,
        goalEducationProvisionsPaise: 2_000_000,
        finalExpensesPaise: 500_000
    },
    policies: [
        {
            id: 'term-1',
            policyType: 'term-life',
            status: 'active',
            insuredLabel: 'Asha',
            sumAssuredPaise: 10_000_000
        }
    ],
    earmarkedAssets: [{ id: 'cash-1', label: 'Cash', valuePaise: 500_000 }],
    ownerHealthTargetPaise: null
});

result.gapPaise; // totalNeeds - existingLifeCover - earmarkedAssets
```

Every needs line and the health target are owner-entered; there is no income multiple, human-life-value formula, adequacy band, or prefilled amount. A blank (`null`) line, a counted policy without a sum assured, or a selected-but-unvalued asset makes the affected figure `null` (cannot compute, named) — missing is never zero, and an explicit owner-entered zero is honoured. Only active life/term-life policies net the life gap and only active health policies count toward recorded health cover, which is compared with the owner-set target as arithmetic only; every other policy is listed as excluded with its reason. The result is advisory only, carries a professional-validation-required disclaimer, and contains no verdict or recommendation field. Dashboard UI and persistence are follow-up slices.

## Shared pure numeric adapters

The package also exports pure numeric calculation adapters used by the local dashboard. `estimateProgressiveTaxMath` accepts caller-defined marginal brackets; `calculateLoanAmortizationMath` accepts an explicit outstanding balance, nominal annual rate, monthly payment, and first due date; and `analyzeInvestmentPerformanceMath` accepts dated investor-perspective cash flows and uses the existing XIRR solver. These adapters share the same calculation logic as the domain-facing wrappers and contain no jurisdiction-specific tax rules, currency conversion, market-data lookup, or investment recommendations. They are calculation primitives, not substitutes for validating the inputs and assumptions appropriate to a real financial decision.

## Planned capabilities

- Portfolio performance analytics

Planned capabilities must not be represented as implemented until code and tests exist.

## Package Structure

```text
src/
    Cagr.ts
    CompoundGrowth.ts
    Xirr.ts
    FinancialPosition.ts
    NetWorth.ts
    AssetAllocation.ts
    FireReadiness.ts
    FireScenarioComparison.ts
    RequiredFireContribution.ts
    LoanAmortization.ts
    ProgressiveTax.ts
    index.ts
tests/
    Cagr.test.ts
    CompoundGrowth.test.ts
    Xirr.test.ts
    NetWorth.test.ts
    AssetAllocation.test.ts
    FireReadiness.test.ts
    FireScenarioComparison.test.ts
    RequiredFireContribution.test.ts
    LoanAmortization.test.ts
    ProgressiveTax.test.ts
```

## Development

```bash
pnpm --filter @pfo/calculators build
pnpm --filter @pfo/calculators typecheck
pnpm --filter @pfo/calculators lint
pnpm test
```

## Design Guidelines

- Calculations must be deterministic and side-effect free.
- Validate inputs explicitly and reject invalid numeric values.
- Keep units, timing, date conventions, and currency assumptions visible in the API.
- Use immutable inputs and strongly typed results.
- Cover normal cases, boundary cases, and invalid input with tests.
- Do not mix calculations with market-data acquisition, persistence, or UI behavior.
