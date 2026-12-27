import {
    acknowledgeLedgerKeepReconciliation,
    attachLedgerFindingEvidence,
    buildLedgerAuditTrail,
    detectLedgerDuplicateTransactions,
    ledgerFindingEvidenceToCsv,
    planLedgerAmountDiscrepancy,
    selectLedgerDiscrepancyPath,
    validateLedgerFindingEvidenceCollection,
    withdrawLedgerDiscrepancySelection,
    LEDGER_FINDING_EVIDENCE_STORAGE_NAMESPACE,
} from './ledger-finding-evidence.js';
import { announceWorkspaceUpdated, onWorkspaceUpdated, sharedWorkspaceSnapshot } from './workspace-snapshot.js';
import { createCollectionGuard } from './storage.js';
// Wave N1 cross-tab guard (see storage.js): baseline at
// load/render/fresh-read, refuse whole-collection saves
// over a divergence since that sync point.
const collectionGuard = createCollectionGuard(() => localStorage);

const $ = (selector) => document.querySelector(selector);
const TRANSACTIONS_NAMESPACE = 'pfo-os.investment-transactions.v1';
const RUNS_NAMESPACE = 'pfo-os.ledger-reconciliation-runs.v1';
const SESSIONS_NAMESPACE = 'pfo-os.investment-ledger-import-sessions.v1';
const PROPOSALS_NAMESPACE = 'pfo-ledger-correction-proposals-v1';
const FINDINGS_NAMESPACE = 'pfo-os.ledger-reconciliation-findings-log.v1';

function privateWorkspace() {
    return $('#workspace-label')?.textContent.includes('PRIVATE') === true;
}
// Shared snapshot reads (ruling 4A): one deep-frozen parse per raw
// value, keyed by the exact stored string, so an external write can
// never serve stale figures. Corrupt JSON throws and surfaces in
// render()/the duplicate-scan panel instead of silently reading as
// an empty collection.
function readJson(key, fallback) {
    return sharedWorkspaceSnapshot().read(key, fallback);
}
function readCollection() {
    collectionGuard.note(LEDGER_FINDING_EVIDENCE_STORAGE_NAMESPACE);
    return validateLedgerFindingEvidenceCollection(
        sharedWorkspaceSnapshot().read(LEDGER_FINDING_EVIDENCE_STORAGE_NAMESPACE, []),
    );
}
function persist(collection) {
    collectionGuard.write(LEDGER_FINDING_EVIDENCE_STORAGE_NAMESPACE, JSON.stringify(collection), 'Ledger finding evidence');
    window.dispatchEvent(new Event('pfo:database-updated'));
    announceWorkspaceUpdated(window, [LEDGER_FINDING_EVIDENCE_STORAGE_NAMESPACE]);
}
function setError(message) {
    const node = $('#ledger-finding-evidence-error');
    node.hidden = message === '';
    node.textContent = message;
}
function setStatus(message) {
    $('#ledger-finding-evidence-status').textContent = message;
}
function cell(row, value) {
    const node = document.createElement('td');
    node.textContent = value === undefined || value === null || value === '' ? '—' : String(value);
    row.append(node);
    return node;
}
function download(filename, text, type) {
    const url = URL.createObjectURL(new Blob([text], { type }));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename;
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function renderAttachments(collection) {
    const body = $('#ledger-finding-evidence-rows');
    body.replaceChildren();
    if (collection.length === 0) {
        const row = document.createElement('tr');
        const node = cell(row, 'No statement evidence has been attached to a finding yet.');
        node.colSpan = 6;
        body.append(row);
        return;
    }
    for (const attachment of collection) {
        const row = document.createElement('tr');
        cell(row, attachment.attachmentId);
        cell(row, attachment.findingRef.runId ?? attachment.findingRef.checkId ?? attachment.findingRef.statementId);
        cell(row, attachment.evidence.documentLabel
            + (attachment.evidence.page ? ' p.' + attachment.evidence.page : '')
            + (attachment.evidence.rowLabel ? ' · ' + attachment.evidence.rowLabel : ''));
        if (attachment.discrepancy === undefined) {
            cell(row, 'No amount discrepancy');
            cell(row, '—');
        } else {
            const plan = planLedgerAmountDiscrepancy(attachment);
            cell(row, 'Statement ' + plan.expectedPaise + ' paise vs ledger '
                + plan.actualPaise + ' paise (delta ' + plan.deltaPaise + ')');
            cell(row, plan.status === 'owner-selection-required'
                ? 'Owner selection required — no default path'
                : plan.status === 'acknowledged-keep-ledger'
                    ? 'Acknowledged keep-ledger reconciliation '
                        + plan.acknowledgedReconciliation.recordId
                        + ' by ' + plan.acknowledgedReconciliation.acknowledgedBy
                        + ' at ' + plan.acknowledgedReconciliation.acknowledgedAt
                        + ' — ledger accepted unchanged: ' + plan.explanation
                    : 'Owner selected: ' + plan.ownerSelection + ' by ' + plan.selectedBy
                        + (plan.acknowledgementStatus === 'pending'
                            ? ' — acknowledgement pending; a selection alone is not an acknowledged reconciliation'
                            : ''));
        }
        const actions = document.createElement('td');
        if (attachment.acknowledgedReconciliation !== undefined) {
            // Terminal per case: no re-selection or withdrawal; a
            // changed mind is a fresh discrepancy case.
            actions.textContent = 'Acknowledged — terminal for this case';
        } else if (attachment.discrepancy !== undefined) {
            const select = document.createElement('select');
            select.setAttribute('aria-label', 'Discrepancy path for ' + attachment.attachmentId);
            const placeholder = document.createElement('option');
            placeholder.value = '';
            placeholder.textContent = 'Owner must choose…';
            select.append(placeholder);
            for (const [value, label] of [
                ['correct-ledger-to-statement', 'Correct ledger to statement'],
                ['accept-ledger-with-explanation', 'Accept ledger with explanation'],
            ]) {
                const option = document.createElement('option');
                option.value = value;
                option.textContent = label;
                select.append(option);
            }
            const apply = document.createElement('button');
            apply.type = 'button';
            apply.className = 'button button-secondary button-small';
            apply.textContent = attachment.discrepancy.ownerSelection === null ? 'Record selection' : 'Withdraw selection';
            apply.addEventListener('click', () => {
                try {
                    setError('');
                    const by = $('#ledger-finding-evidence-operator').value.trim();
                    if (by === '') throw new Error('Enter the operator/owner name first; selections are attributed.');
                    const now = new Date().toISOString();
                    const next = attachment.discrepancy.ownerSelection === null
                        ? selectLedgerDiscrepancyPath(
                            readCollection(), attachment.attachmentId, select.value, by, now,
                            $('#ledger-finding-evidence-explanation').value.trim() || undefined,
                        )
                        : withdrawLedgerDiscrepancySelection(readCollection(), attachment.attachmentId, by, now);
                    persist(next);
                    setStatus('Discrepancy selection updated for ' + attachment.attachmentId
                        + '. Nothing was applied to the ledger'
                        + (select.value === 'correct-ledger-to-statement'
                            ? '; generate the correction proposal, then approve and apply it in Correction proposals.'
                            : '.'));
                    render();
                } catch (error) {
                    setError(error instanceof Error ? error.message : String(error));
                }
            });
            actions.append(select, apply);
            if (attachment.discrepancy.ownerSelection === 'correct-ledger-to-statement') {
                const generate = document.createElement('button');
                generate.type = 'button';
                generate.className = 'button button-secondary button-small';
                generate.textContent = 'Generate correction proposal';
                generate.addEventListener('click', async () => {
                    try {
                        setError('');
                        const current = readCollection().find(
                            (item) => item.attachmentId === attachment.attachmentId,
                        );
                        if (!current) throw new Error('Evidence attachment was not found.');
                        const workspaceResponse = await fetch('/api/v1/workspace');
                        if (!workspaceResponse.ok) {
                            throw new Error('Saved workspace could not be read; save the workspace before generating a correction proposal.');
                        }
                        const workspace = await workspaceResponse.json();
                        const response = await fetch(
                            '/api/v1/ledger/finding-evidence/'
                                + encodeURIComponent(attachment.attachmentId)
                                + '/correction-proposal',
                            {
                                method: 'POST',
                                headers: { 'Content-Type': 'application/json' },
                                body: JSON.stringify({
                                    createdBy: current.discrepancy.selectedBy,
                                    attachment: current,
                                    expectedUpdatedAt: workspace.updatedAt ?? null,
                                }),
                            },
                        );
                        const result = await response.json().catch(() => ({}));
                        if (!response.ok) {
                            throw new Error(result.error ?? 'Correction proposal could not be generated.');
                        }
                        window.dispatchEvent(new CustomEvent('pfo:database-updated', {
                            detail: { updatedAt: result.updatedAt },
                        }));
                        setStatus('Correction proposal ' + result.proposal.proposalId
                            + ' generated for ' + attachment.attachmentId
                            + '. The ledger is unchanged until the proposal is approved and applied in Correction proposals.');
                        render();
                    } catch (error) {
                        setError(error instanceof Error ? error.message : String(error));
                    }
                });
                actions.append(generate);
            }
            if (attachment.discrepancy.ownerSelection === 'accept-ledger-with-explanation') {
                const acknowledge = document.createElement('button');
                acknowledge.type = 'button';
                acknowledge.className = 'button button-secondary button-small';
                acknowledge.textContent = 'Record acknowledged keep-ledger reconciliation';
                acknowledge.addEventListener('click', async () => {
                    try {
                        setError('');
                        const by = $('#ledger-finding-evidence-operator').value.trim();
                        if (by === '') throw new Error('Enter the operator/owner name first; acknowledgements are attributed.');
                        // Build the acknowledged record in memory and
                        // persist it server-side first: "acknowledged"
                        // means durably recorded in the workspace
                        // payload (and backup), never a local-only
                        // state. Local storage is updated only after
                        // the server accepts the evidence-bound record.
                        const now = new Date().toISOString();
                        const next = acknowledgeLedgerKeepReconciliation(
                            readCollection(),
                            attachment.attachmentId,
                            'ack-' + attachment.attachmentId + '-' + Date.now().toString(36).toUpperCase(),
                            by,
                            now,
                        );
                        const current = next.find(
                            (item) => item.attachmentId === attachment.attachmentId,
                        );
                        const workspaceResponse = await fetch('/api/v1/workspace');
                        if (!workspaceResponse.ok) {
                            throw new Error('Saved workspace could not be read; save the workspace before recording an acknowledged reconciliation. Nothing was acknowledged.');
                        }
                        const workspace = await workspaceResponse.json();
                        const response = await fetch(
                            '/api/v1/ledger/finding-evidence/'
                                + encodeURIComponent(attachment.attachmentId)
                                + '/acknowledged-reconciliation',
                            {
                                method: 'POST',
                                headers: { 'Content-Type': 'application/json' },
                                body: JSON.stringify({
                                    acknowledgedBy: by,
                                    attachment: current,
                                    expectedUpdatedAt: workspace.updatedAt ?? null,
                                }),
                            },
                        );
                        const result = await response.json().catch(() => ({}));
                        if (!response.ok) {
                            throw new Error((result.error ?? 'Acknowledged reconciliation could not be recorded.')
                                + ' Nothing was acknowledged; the selection remains pending acknowledgement.');
                        }
                        persist(next);
                        window.dispatchEvent(new CustomEvent('pfo:database-updated', {
                            detail: { updatedAt: result.updatedAt },
                        }));
                        setStatus('Acknowledged keep-ledger reconciliation '
                            + result.acknowledgedReconciliation.recordId
                            + ' recorded for ' + attachment.attachmentId
                            + '. The ledger amount is accepted unchanged; no transaction or correction proposal was created.');
                        render();
                    } catch (error) {
                        setError(error instanceof Error ? error.message : String(error));
                    }
                });
                actions.append(acknowledge);
            }
        }
        row.append(actions);
        body.append(row);
    }
}

function renderDuplicates() {
    const body = $('#ledger-finding-evidence-duplicate-rows');
    body.replaceChildren();
    let result;
    try {
        result = detectLedgerDuplicateTransactions(readJson(TRANSACTIONS_NAMESPACE, []));
    } catch (error) {
        // No stale summary beside the unavailable scan.
        $('#ledger-finding-evidence-duplicate-summary').textContent = '';
        const row = document.createElement('tr');
        const node = cell(row, 'Duplicate scan unavailable: ' + (error instanceof Error ? error.message : String(error)));
        node.colSpan = 3;
        body.append(row);
        return;
    }
    $('#ledger-finding-evidence-duplicate-summary').textContent =
        'Scanned ' + result.scannedTransactions + ' ledger transactions: '
        + result.counts.exactDuplicates + ' exact-duplicate group(s), '
        + result.counts.referenceCollisions + ' reference collision(s), '
        + result.counts.nearDuplicates + ' near-duplicate group(s). Detection only — nothing is deleted or merged.';
    if (result.groups.length === 0) {
        const row = document.createElement('tr');
        const node = cell(row, 'No duplicate groups detected.');
        node.colSpan = 3;
        body.append(row);
        return;
    }
    for (const group of result.groups) {
        const row = document.createElement('tr');
        cell(row, group.kind);
        cell(row, group.transactionIds.join(', '));
        cell(row, group.reason);
        body.append(row);
    }
}

function renderAuditTrail(collection) {
    const body = $('#ledger-finding-evidence-audit-rows');
    body.replaceChildren();
    const trail = buildLedgerAuditTrail({
        findingEvidence: collection,
        reconciliationRuns: readJson(RUNS_NAMESPACE, []),
        importSessions: readJson(SESSIONS_NAMESPACE, []),
        correctionProposalLog: readJson(PROPOSALS_NAMESPACE, null),
        findingsLog: readJson(FINDINGS_NAMESPACE, null),
    });
    if (trail.events.length === 0) {
        const row = document.createElement('tr');
        const node = cell(row, 'No audit events recorded yet.');
        node.colSpan = 5;
        body.append(row);
        return;
    }
    for (const event of trail.events.slice(-200)) {
        const row = document.createElement('tr');
        cell(row, event.at);
        cell(row, event.source);
        cell(row, event.recordId);
        cell(row, event.action);
        cell(row, (event.by ? event.by + ' · ' : '') + event.detail);
        body.append(row);
    }
}

function render() {
    const section = $('#ledger-finding-evidence');
    if (!section) return;
    const isPrivate = privateWorkspace();
    $('#ledger-finding-evidence-demo-note').hidden = isPrivate;
    $('#ledger-finding-evidence-form').hidden = !isPrivate;
    if (!isPrivate) return;
    try {
        setError('');
        const collection = readCollection();
        renderAttachments(collection);
        renderDuplicates();
        renderAuditTrail(collection);
        $('#ledger-finding-evidence-export-csv').disabled = collection.length === 0;
    } catch (error) {
        setError(error instanceof Error ? error.message : String(error));
    }
}

function field(id) {
    return document.getElementById(id).value.trim();
}
function optionalField(id) {
    const value = field(id);
    return value === '' ? undefined : value;
}

document.addEventListener('DOMContentLoaded', () => {
    const form = $('#ledger-finding-evidence-form');
    if (!form) return;
    form.addEventListener('submit', (event) => {
        event.preventDefault();
        try {
            setError('');
            if (!privateWorkspace()) throw new Error('Statement evidence entry is available only in the private workspace.');
            const now = new Date().toISOString();
            const expected = optionalField('ledger-finding-evidence-expected-paise');
            const actual = optionalField('ledger-finding-evidence-actual-paise');
            if ((expected === undefined) !== (actual === undefined)) {
                throw new Error('Enter both statement and ledger paise, or neither.');
            }
            const page = optionalField('ledger-finding-evidence-page');
            const next = attachLedgerFindingEvidence(readCollection(), {
                attachmentId: field('ledger-finding-evidence-attachment-id')
                    || 'EV-' + Date.now().toString(36).toUpperCase(),
                createdAt: now,
                findingRef: {
                    runId: optionalField('ledger-finding-evidence-run-id'),
                    checkId: optionalField('ledger-finding-evidence-check-id'),
                    statementId: optionalField('ledger-finding-evidence-statement-id'),
                    sourceRowId: optionalField('ledger-finding-evidence-source-row-id'),
                    transactionId: optionalField('ledger-finding-evidence-transaction-id'),
                    findingKind: optionalField('ledger-finding-evidence-finding-kind'),
                },
                evidence: {
                    sourceName: field('ledger-finding-evidence-source-name'),
                    statementReference: optionalField('ledger-finding-evidence-statement-reference'),
                    documentLabel: field('ledger-finding-evidence-document-label'),
                    page: page === undefined ? undefined : Number(page),
                    rowLabel: optionalField('ledger-finding-evidence-row-label'),
                    capturedAt: now,
                    recordedBy: field('ledger-finding-evidence-operator'),
                    note: optionalField('ledger-finding-evidence-note'),
                },
                ...(expected === undefined ? {} : {
                    discrepancy: {
                        expectedPaise: Number(expected),
                        actualPaise: Number(actual),
                        currency: 'INR',
                    },
                }),
            });
            persist(next);
            setStatus('Evidence attached. The finding and ledger were not changed; any amount discrepancy still needs an explicit owner selection.');
            form.reset();
            render();
        } catch (error) {
            setError(error instanceof Error ? error.message : String(error));
        }
    });
    $('#ledger-finding-evidence-export-csv').addEventListener('click', () => {
        try {
            download('ledger-finding-evidence.csv', ledgerFindingEvidenceToCsv(readCollection()), 'text/csv');
        } catch (error) {
            setError(error instanceof Error ? error.message : String(error));
        }
    });
    // Targeted invalidation: every key render() reads, including the
    // audit-trail sources and the duplicate-scan transactions. An
    // unscoped announcement (workspace switch, full restore) still
    // refreshes, so private figures never survive it.
    onWorkspaceUpdated([
        LEDGER_FINDING_EVIDENCE_STORAGE_NAMESPACE,
        TRANSACTIONS_NAMESPACE,
        RUNS_NAMESPACE,
        SESSIONS_NAMESPACE,
        PROPOSALS_NAMESPACE,
        FINDINGS_NAMESPACE,
    ], render);
    render();
});
