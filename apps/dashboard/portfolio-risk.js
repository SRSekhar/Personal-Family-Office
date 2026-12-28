import { summarizePortfolioRisk } from './analytics-runtime/PortfolioRiskSummary.js';
import { parseExactPaiseText } from './exact-paise.js';
import {
    resolveInstrumentClassification,
    summarizeClassificationCoverage,
    toRiskHoldingClassification,
    validateInstrumentClassifications,
} from './instrument-classification.js';

/**
 * Mission 10 Workstream E — dashboard mapping + rendering for the
 * canonical portfolio risk summary. Sector, market-cap band and
 * fund/ETF asset class come only from the instrument classification
 * master (workstream R) when recorded; absent dimensions stay
 * unclassified and the summary reports that explicitly instead of
 * inferring them. A classification fills only absent fields: the
 * ledger instrument type keeps precedence for the bucket. Cash accounts are
 * not among open positions, so liquidity/emergency cover render as
 * unavailable rather than a structural ₹0.
 */
const BUCKET_BY_TYPE = {
    Equity: 'equity',
    Bond: 'debt',
    FixedDeposit: 'debt',
    PublicProvidentFund: 'debt',
    NationalPensionSystem: 'debt',
    EmployeesProvidentFund: 'debt',
    RealEstateInvestment: 'real-estate',
    Gold: 'other',
    Silver: 'other',
    Cryptocurrency: 'other',
    AlternativeInvestment: 'other',
    Other: 'other',
    // MutualFund / ETF: asset class depends on the fund; not inferred.
};
const STALE_AFTER_MS = 30 * 24 * 60 * 60 * 1000;

export function riskHoldingsFromPositions(positions, instruments, asOfDate, classifications = []) {
    const validated = validateInstrumentClassifications(classifications, { instruments });
    const asOfDay = asOfDate.toISOString().slice(0, 10);
    const typeById = new Map(instruments.map((i) => [i.id, i.type]));
    const byInstrument = new Map();
    for (const p of positions) {
        if (!(p.quantity > 0)) continue;
        const existing = byInstrument.get(p.instrumentId);
        if (existing) {
            existing.valueMinorUnits =
                existing.valueMinorUnits === null || p.marketValue === null
                    ? null
                    : existing.valueMinorUnits + Math.round(p.marketValue * 100);
            if (existing.valueMinorUnits === null) existing.valuationStatus = 'unavailable';
            continue;
        }
        const type = typeById.get(p.instrumentId);
        const classified =
            validated.length === 0
                ? {}
                : toRiskHoldingClassification(
                      resolveInstrumentClassification(validated, p.instrumentId, asOfDay),
                  );
        const stale = p.valuationAsOf && asOfDate - new Date(p.valuationAsOf) > STALE_AFTER_MS;
        byInstrument.set(p.instrumentId, {
            instrumentId: p.instrumentId,
            label: p.instrumentName,
            kind:
                type === 'Equity'
                    ? 'stock'
                    : type === 'MutualFund' || type === 'ETF'
                      ? 'fund'
                      : 'other',
            ...(BUCKET_BY_TYPE[type]
                ? { bucket: BUCKET_BY_TYPE[type] }
                : classified.bucket
                  ? { bucket: classified.bucket }
                  : {}),
            ...(classified.sector ? { sector: classified.sector } : {}),
            ...(classified.capBand ? { capBand: classified.capBand } : {}),
            valueMinorUnits: p.marketValue === null ? null : Math.round(p.marketValue * 100),
            valuationStatus:
                p.marketValue === null
                    ? 'unavailable'
                    : stale
                      ? 'stale'
                      : p.valuationSourceType === 'manual'
                        ? 'estimated'
                        : 'verified',
        });
    }
    return [...byInstrument.values()];
}

const escape = (v) =>
    String(v)
        .replaceAll('&', '&amp;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;')
        .replaceAll('"', '&quot;')
        .replaceAll("'", '&#39;');
const pct = (x) => (x * 100).toFixed(1) + '%';
const money = (minor, currency) =>
    new Intl.NumberFormat('en-IN', { style: 'currency', currency }).format(minor / 100);

export function renderPortfolioRiskHtml(summary, currency = 'INR') {
    if (summary.holdingCount === 0)
        return '<p class="form-note">No open positions. Record transactions and valuations to see risk and concentration.</p>';
    const warnFor = (subject) =>
        summary.warnings
            .filter((w) => w.subject === subject)
            .map(
                (w) =>
                    ' <span class="investment-reconciliation-warning">⚠ ' +
                    escape(w.explanation) +
                    '</span>',
            )
            .join('');
    // Instrument rows are keyed by instrumentId (same-name funds stay
    // distinct) and display their label; warnings attach by key.
    const rows = (list) =>
        list
            .map(
                (r) =>
                    '<tr><td>' +
                    escape(r.label ?? r.key) +
                    warnFor(r.key) +
                    '</td><td class="align-right">' +
                    money(r.valueMinorUnits, currency) +
                    '</td><td class="align-right">' +
                    pct(r.share) +
                    '</td></tr>',
            )
            .join('');
    const parts = [];
    parts.push(
        '<p class="form-note">Valued total ' +
            money(summary.valuedTotalMinorUnits, currency) +
            ' · stale ' +
            pct(summary.staleShare) +
            ' · estimated ' +
            pct(summary.estimatedShare) +
            (summary.unavailableCount
                ? ' · unavailable (excluded): ' + escape(summary.unavailableLabels.join(', '))
                : '') +
            (summary.effectiveInstrumentCount
                ? ' · effective instruments ' + summary.effectiveInstrumentCount.toFixed(1)
                : '') +
            '</p>',
    );
    parts.push(
        '<h4>Asset distribution</h4><div class="table-wrap"><table><thead><tr><th>Bucket</th><th>Value</th><th>Share</th></tr></thead><tbody>' +
            rows(summary.distribution) +
            '</tbody></table></div>',
    );
    parts.push(
        '<h4>Instrument exposure</h4><div class="table-wrap"><table><thead><tr><th>Instrument</th><th>Value</th><th>Share</th></tr></thead><tbody>' +
            rows(summary.instrumentExposure) +
            '</tbody></table></div>',
    );
    parts.push(
        summary.sectorExposure.length
            ? '<h4>Sector exposure</h4><div class="table-wrap"><table><thead><tr><th>Sector</th><th>Value</th><th>Share of classified</th></tr></thead><tbody>' +
                  rows(summary.sectorExposure) +
                  '</tbody></table></div>'
            : '<p class="form-note">' +
                  escape(
                      summary.sectorExposureUnavailableReason ??
                          'Sector exposure unavailable: no sector classification is recorded (' +
                              money(summary.valueWithoutSectorMinorUnits, currency) +
                              ' unclassified). Nothing is inferred.',
                  ) +
                  '</p>',
    );
    parts.push(
        summary.capExposure.length
            ? '<h4>Market-cap exposure (equity)</h4><div class="table-wrap"><table><thead><tr><th>Cap band</th><th>Value</th><th>Share of classified</th></tr></thead><tbody>' +
                  rows(summary.capExposure) +
                  '</tbody></table></div>'
            : '<p class="form-note">Market-cap exposure unavailable: no cap-band classification is recorded for equity holdings. Small/micro-cap warnings need that classification.</p>',
    );
    parts.push(
        summary.liquidMinorUnits === null
            ? '<p class="form-note">Liquidity unavailable — cash/liquid balances are not recorded among open positions, so no liquid total or emergency cover is shown (not zero).</p>'
            : '<p class="form-note">Liquidity: ' +
                  money(summary.liquidMinorUnits, currency) +
                  ' liquid' +
                  (summary.emergencyCoverMonths === null
                      ? ' · emergency cover unavailable — ' +
                        escape(summary.emergencyCoverUnavailableReason)
                      : ' · covers ' +
                        summary.emergencyCoverMonths.toFixed(1) +
                        ' months of expenses') +
                  warnFor('liquid cover') +
                  '</p>',
    );
    parts.push(
        summary.maximumDrawdown === null
            ? '<p class="form-note">Drawdown/volatility unavailable — ' +
                  escape(summary.historyUnavailableReason ?? '') +
                  '</p>'
            : '<p class="form-note">Historical maximum drawdown ' +
                  pct(summary.maximumDrawdown) +
                  (summary.maximumDrawdownPeakDate
                      ? ' (peak ' +
                        escape(summary.maximumDrawdownPeakDate) +
                        ' → trough ' +
                        escape(summary.maximumDrawdownTroughDate) +
                        (summary.maximumDrawdownRecoveryDate
                            ? ', recovered ' + escape(summary.maximumDrawdownRecoveryDate)
                            : ', not yet recovered in supplied history') +
                        ')'
                      : '') +
                  ' · annualized volatility ' +
                  (summary.annualizedVolatility === null
                      ? 'unavailable'
                      : pct(summary.annualizedVolatility)) +
                  ' (supplied history only, not a forecast)</p>' +
                  (summary.historySeries?.length
                      ? '<h4>History behind drawdown/volatility (flow-adjusted)</h4><div class="table-wrap"><table><thead><tr><th>Date</th><th>Value</th><th>Net external flow</th><th>Period return</th><th>Drawdown</th></tr></thead><tbody>' +
                        summary.historySeries
                            .map(
                                (point) =>
                                    '<tr><td>' +
                                    escape(point.date) +
                                    '</td><td class="align-right">' +
                                    money(point.valueMinorUnits, currency) +
                                    '</td><td class="align-right">' +
                                    money(point.netExternalFlowMinorUnits, currency) +
                                    '</td><td class="align-right">' +
                                    pct(point.periodReturn) +
                                    '</td><td class="align-right">' +
                                    pct(point.drawdown) +
                                    '</td></tr>',
                            )
                            .join('') +
                        '</tbody></table></div>'
                      : ''),
    );
    if (summary.classificationCoverage) {
        const parts2 = summary.classificationCoverage.dimensions
            .filter((d) => ['assetClass', 'sector', 'capBand'].includes(d.dimension))
            .map(
                (d) =>
                    d.dimension +
                    ' ' +
                    (d.classifiedShare === null ? 'n/a' : pct(d.classifiedShare) + ' classified') +
                    (d.unclassifiedValueMinorUnits
                        ? ' (' + money(d.unclassifiedValueMinorUnits, currency) + ' unclassified)'
                        : '') +
                    (d.staleValueMinorUnits
                        ? ' ⚠ ' +
                          money(d.staleValueMinorUnits, currency) +
                          ' stale classification (effective over ' +
                          summary.classificationCoverage.staleAfterDays +
                          ' days ago)'
                        : ''),
            );
        parts.push(
            '<p class="form-note">Classification coverage: ' +
                escape(parts2.join(' · ')) +
                '. Unclassified holdings are labelled, never inferred.</p>',
        );
    }
    if (summary.classificationConflicts?.length)
        parts.push(
            '<h4>Classification conflicts</h4><ul>' +
                summary.classificationConflicts
                    .map((c) => '<li>⚠ ' + escape(c.explanation) + '</li>')
                    .join('') +
                '</ul>',
        );
    if (summary.warnings.length)
        parts.push(
            '<h4>Warnings</h4><ul>' +
                summary.warnings.map((w) => '<li>⚠ ' + escape(w.explanation) + '</li>').join('') +
                '</ul>',
        );
    else parts.push('<p class="form-note">No guardrail warnings at current thresholds.</p>');
    parts.push(summary.notes.map((n) => '<p class="form-note">' + escape(n) + '</p>').join(''));
    return parts.join('');
}

/**
 * Classification-vs-ledger-type conflicts (gap wave U): where the
 * classification master's bucket disagrees with the ledger
 * instrument type's bucket, the ledger type keeps precedence for
 * the figures and the conflict is surfaced by name — never applied
 * silently and never hidden.
 */
export function classificationConflicts(positions, instruments, asOfDate, classifications = []) {
    const validated = validateInstrumentClassifications(classifications, { instruments });
    if (validated.length === 0) return [];
    const asOfDay = asOfDate.toISOString().slice(0, 10);
    const byId = new Map(instruments.map((i) => [i.id, i]));
    const conflicts = [];
    const seen = new Set();
    for (const position of positions) {
        if (!(position.quantity > 0) || seen.has(position.instrumentId)) continue;
        seen.add(position.instrumentId);
        const instrument = byId.get(position.instrumentId);
        const ledgerBucket = BUCKET_BY_TYPE[instrument?.type];
        if (!ledgerBucket) continue;
        const classified = toRiskHoldingClassification(
            resolveInstrumentClassification(validated, position.instrumentId, asOfDay),
        );
        if (classified.bucket && classified.bucket !== ledgerBucket) {
            conflicts.push({
                instrumentId: position.instrumentId,
                label: position.instrumentName ?? instrument.name ?? position.instrumentId,
                ledgerType: instrument.type,
                ledgerBucket,
                classificationBucket: classified.bucket,
                explanation: `${position.instrumentName ?? instrument.name ?? position.instrumentId}: ledger type ${instrument.type} counts as ${ledgerBucket}, but its recorded classification says ${classified.bucket}. Figures use the ledger type; correct whichever record is wrong.`,
            });
        }
    }
    return conflicts;
}

export function analyzePortfolioRisk(positions, instruments, asOfDate, options = {}) {
    const { classifications = [], ...summaryOptions } = options;
    // Positions carry no cash accounts, so liquidity is not recorded
    // here: unavailable, never a structural ₹0 emergency warning. A
    // caller that supplies recorded cash may override explicitly.
    const holdings = riskHoldingsFromPositions(positions, instruments, asOfDate, classifications);
    return {
        ...summarizePortfolioRisk({ holdings, liquidityRecorded: false, ...summaryOptions }),
        classificationConflicts: classificationConflicts(
            positions,
            instruments,
            asOfDate,
            classifications,
        ),
        classificationCoverage: summarizeClassificationCoverage(
            holdings,
            validateInstrumentClassifications(classifications, { instruments }),
            asOfDate.toISOString().slice(0, 10),
        ),
    };
}

/**
 * Monthly-expenses money input in rupees -> integer minor units.
 * Blank means not supplied (undefined); sub-paise input is refused
 * (ruling 5B), never Math.round-ed.
 */
export function monthlyExpensesMinorUnitsFromInput(rawValue) {
    const text = String(rawValue ?? '').trim();
    return text === '' ? undefined : parseExactPaiseText(text, 'Monthly expenses (₹)');
}
