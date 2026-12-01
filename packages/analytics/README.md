# @pfo/analytics

## Overview

`@pfo/analytics` composes existing domain models and deterministic calculators into higher-level financial analysis. It contains no UI, persistence, market-data acquisition, foreign-exchange service, or AI-generated decision logic.

## Implemented: explicit portfolio analysis

The initial analysis API calculates net worth and asset allocation from explicitly selected portfolio records.

```typescript
import { Identifier } from '@pfo/core';
import { analyzePortfolio } from '@pfo/analytics';
import {
    Asset,
    AssetType,
    Currency,
    Liability,
    LiabilityType,
    Money,
    Portfolio
} from '@pfo/models';

const portfolio = new Portfolio(
    Identifier.create('household'),
    'Household',
    [
        new Asset(
            Identifier.create('cash-account'),
            'Cash account',
            AssetType.Cash,
            new Money(100_000, Currency.INR)
        )
    ],
    [],
    [
        new Liability(
            Identifier.create('home-loan'),
            'Home loan',
            LiabilityType.HomeLoan,
            new Money(25_000, Currency.INR)
        )
    ],
    []
);

const result = analyzePortfolio({
    portfolio,
    currency: Currency.INR,
    selections: [
        {
            source: 'asset',
            sourceId: 'cash-account',
            canonicalId: 'cash-account',
            category: 'Cash'
        },
        {
            source: 'liability',
            sourceId: 'home-loan',
            canonicalId: 'home-loan',
            category: 'Loans'
        }
    ]
});

result.netWorth.netWorth.amount; // 75_000
result.assetAllocation.allocations; // Cash category, weight 1
```

### Why selection is explicit

The current domain model allows the same economic holding to appear as an `Asset`, `Investment`, or `Property`. Automatically aggregating every collection could silently double-count a holding. The caller therefore selects source records explicitly and supplies:

- `source` and `sourceId`: the domain collection and record to read.
- `canonicalId`: a stable identity for the real-world economic position.
- `category`: the reporting/allocation category.

The mapper rejects missing source records, duplicate source selections, and duplicate canonical IDs. Use the same canonical ID for records known to represent the same holding so the analysis fails rather than silently double-counting them. The caller remains responsible for selecting a complete and non-duplicated set of positions.

### Currency and valuation rules

All selected positions must already be valued in the requested currency. Mixed currencies are rejected; no FX rate is inferred or fetched. The analysis uses the values stored in the supplied domain entities and does not fetch current market prices.

## Implemented: balance-sheet financial ratios

`calculateFinancialRatios` derives three descriptive ratios from a validated `NetWorthResult` and is also included in the `analyzePortfolio` result:

- `liabilitiesToAssets`: total liabilities / total assets.
- `netWorthToAssets`: net worth / total assets.
- `assetsToLiabilities`: total assets / total liabilities.

Ratios are returned as dimensionless numbers (for example, `0.25` means 25% for a share ratio, while `2` means assets are twice liabilities). A ratio is `null` when its denominator is zero. All values must use the same currency, asset and liability totals must be non-negative, and net worth must reconcile to assets minus liabilities. These are descriptive balance-sheet measures, not investment recommendations or a guarantee of financial health.

## Implemented: category concentration and diversification metrics

`analyzeDiversification` summarizes caller-supplied asset-allocation weights using:

- `concentrationIndex`: the Herfindahl–Hirschman Index, `sum(weight²)`.
- `effectiveCategoryCount`: `1 / concentrationIndex`, a mathematical equivalent of the number of equally weighted categories.
- `largestCategoryShare`: the highest category weight.
- `categoryCount`: the number of supplied categories.

The analysis validates that category values and weights reconcile to the allocation total. Empty allocations return zero categories and `null` concentration/share metrics. This measures concentration only within the caller-supplied categories; it does not model correlations, asset-class risk, liquidity, or true economic diversification and does not make recommendations.

## Implemented: cash-flow analysis and monthly trends

`analyzeCashFlow` accepts explicitly dated, caller-supplied income and expense transactions whose amounts are represented as `Money`. It requires one explicit currency and rejects mixed currencies, duplicate IDs, invalid dates, unsupported transaction types, empty categories, non-positive amounts, and numeric overflow.

The result includes total income, expenses, net cash flow, savings rate, monthly summaries in chronological order, and a category breakdown sorted by total activity. Savings rate is `null` when income is zero and can be negative when expenses exceed income. Only months containing transactions are returned; missing months are not synthesized. This is deterministic historical bookkeeping analysis, not a forecast or recommendation.

## Implemented: goal progress analysis

`analyzeGoalProgress` accepts a domain `Goal`, an explicit current accumulated `Money` amount, and a reference `Date`. It returns progress percentage (not capped at 100%), remaining amount (clamped to zero once the target is reached), signed calendar days until the deadline, target-reached status, and whether an unachieved goal is overdue. Current and target amounts must use the same currency; target must be positive and current amount non-negative. Deadline comparisons use UTC calendar days, not elapsed hours.

This is a point-in-time progress calculation only. It does not infer contribution schedules, investment returns, probability of success, or recommended actions.

## Implemented: investment performance analysis

`analyzeInvestmentPerformance` accepts dated investor-perspective cash flows in one explicit currency and calculates annualized money-weighted return through the existing XIRR calculator. Negative amounts represent contributions; positive amounts represent proceeds, distributions, or a terminal valuation supplied by the caller. The output also reports gross contributions, gross proceeds, net gain, simple net return on contributions (not annualized), and the first/last cash-flow timestamps.

The underlying XIRR validation is preserved: cash flows need positive and negative values and exactly one sign change after same-date amounts are netted. Ambiguous streams are rejected rather than selecting an arbitrary IRR. The caller must supply any terminal valuation; no current market price, FX conversion, taxes, fees, or recommendations are inferred.

## Implemented: benchmark comparison

`compareToBenchmark` accepts caller-supplied portfolio and benchmark period returns over exactly the same dates, an explicit `periodsPerYear`, and a caller-supplied benchmark name. No benchmark is defaulted and no market data is fetched. The two series must carry identical date sequences: a missing, extra or misaligned benchmark date rejects the comparison instead of silently aligning, interpolating or dropping observations. It reports the compounded return of each series, alpha as the arithmetic difference of those compounded returns (descriptive, not a regression alpha; no beta is estimated), annualised mean active return, annualised tracking error (sample standard deviation of active returns), and the information ratio. With fewer than two observations the annualised metrics are `null` with a reason; with no observations every metric is `null`. A zero tracking error makes the information ratio `null` (undefined), never zero.

## Implemented: unified portfolio performance

`analyzePortfolioPerformance` composes the existing pieces into one actual-performance result: money-weighted return (XIRR) and net gain from investment cash flows, absolute and annualised (CAGR) return from caller-supplied start/end valuations, descriptive risk from the period-return series, and an optional benchmark comparison over the same dates. The two return families answer different questions and must not be conflated: XIRR reflects when cash moved in and out, while absolute/annualised return compares two valuations only and does NOT adjust for contributions or withdrawals between them — the result says so in its `assumptionsAndLimitations`, which travel with every figure. A figure that cannot be computed (no benchmark, no valuation endpoints, a zero starting valuation) is reported unavailable with a reason, never guessed. A zero ending valuation is a total loss and annualises to −100%.

## Planned responsibilities

- Financial health metrics, pending explicit metric and interpretation requirements
- Risk analysis and forecasting support, subject to explicit assumptions and validation

## Implemented: return-series risk analysis

`analyzeReturnSeries` accepts caller-supplied dated simple returns and an explicit `periodsPerYear` value. It reports annualized sample volatility, maximum peak-to-trough drawdown, worst period return, observation count, and negative-period count. If the caller also supplies an explicit `riskFreeRatePerPeriod`, it calculates the annualized Sharpe ratio from excess returns; the ratio is `null` when no risk-free rate is supplied, fewer than two observations exist, or excess-return volatility is zero. An explicit `minimumAcceptableReturnPerPeriod` enables the annualized Sortino ratio; it is `null` when the target is omitted, no observations exist, or there are no below-target returns. No risk-free rate or minimum acceptable return is assumed. Fewer than two observations produce `null` annualized volatility; no observations produce `null` drawdown and worst-return metrics.

Returns use decimal fractions (`0.05` means +5%), must be at least -1, and must have unique ascending calendar dates. The caller must supply regular observations consistent with the annualization frequency. No market data is fetched; these historical metrics are not forecasts, risk ratings, or recommendations.

## Package Structure

```text
src/
    PortfolioPositionMapper.ts
    PortfolioAnalysis.ts
    FinancialRatios.ts
    DiversificationAnalysis.ts
    RiskAnalysis.ts
    CashFlowAnalysis.ts
    GoalProgressAnalysis.ts
    InvestmentPerformanceAnalysis.ts
    index.ts
tests/
    PortfolioAnalysis.test.ts
    FinancialRatios.test.ts
    DiversificationAnalysis.test.ts
    RiskAnalysis.test.ts
```

## Development

```bash
pnpm --filter @pfo/analytics build
pnpm --filter @pfo/analytics typecheck
pnpm --filter @pfo/analytics lint
pnpm test
```

## Design Guidelines

- Analytics must be deterministic and side-effect free.
- Separate calculation logic from composition and mapping.
- Keep source selection, currency, and valuation assumptions explicit.
- Use immutable inputs and strongly typed results.
- Test missing data, duplicate records, mixed currencies, and boundary conditions.
- Do not provide investment recommendations without a separate, explainable, and appropriately reviewed design.

## Investment ledger projection

`analyzeInvestmentLedger` derives account/instrument positions from immutable investment transaction events using FIFO cost basis. It reports open quantity and lots, remaining cost basis, realised gain, dividend/interest income, and separately recorded fees/taxes. Sales exceeding the available position are rejected.

Valuations are explicit observations with source type/name, valuation date and recorded date. The latest observation on or before the requested as-of date is selected. Future observations are ignored; absent observations produce null market value and unrealised gain rather than an invented zero. All account, instrument, transaction and valuation currencies must match; FX conversion is not performed.

This is a deterministic ledger projection, not a tax engine. FIFO is the selected cost-basis method for this initial implementation; jurisdiction-specific tax treatment, corporate actions, fees embedded in broker statements and accounting policy must be validated before tax reporting.
