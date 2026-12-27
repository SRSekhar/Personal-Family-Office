/**
 * Market Intelligence Lab dashboard surfacing (operational).
 * Permitted-source ingestion, registry management, multi-perspective
 * research with critic, ideas, virtual-portfolio simulation and the
 * provider activation gate + cost status. Records persist locally
 * and migrate into the optional marketIntelligenceRecords collection
 * on save/export. No network calls in the browser, no credential is
 * accepted, hosted AI activation is owner-gated, advisory only.
 * Synthetic fixtures remain labelled demo data.
 */
import {
    appendLabIdea, appendLabRecord, appendLabRun, attributeLabVirtualPortfolio,
    buildLabResearchDoc, createLabIdea, effectiveLabRegistry, ingestLabDocument,
    labConsentState, labCostStatus, labDocumentConsentState, LAB_PERMITTED_USE_LABELS,
    readLabRecords, recordLabConsent, revokeLabConsent, runSyntheticLabAnalysis,
    setLabProviderGate, usableLabDocuments,
    MARKET_INTELLIGENCE_LAB_NAMESPACE, upsertLabRegistryEntry,
} from './market-intelligence-lab.js';
import { announceWorkspaceUpdated, onWorkspaceUpdated } from './workspace-snapshot.js';

const $ = (s) => document.querySelector(s);
const stamp = (prefix) => `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
const rupees = (paise) => paise === null ? 'unavailable' : `₹${(paise / 100).toLocaleString('en-IN')}`;

function line(output, textContent) {
    const p = document.createElement('p');
    p.className = 'form-note';
    p.textContent = textContent;
    output.append(p);
}

function render() {
    const status = $('#market-lab-status');
    const output = $('#market-lab-output');
    if (!status || !output) return;
    output.replaceChildren();
    let records;
    try {
        records = readLabRecords(window.localStorage);
    } catch (error) {
        status.textContent = `Stored Lab records are invalid and were left untouched: ${error.message}`;
        return;
    }
    const registry = effectiveLabRegistry(records);
    const tickerSelect = $('#market-lab-ticker');
    if (tickerSelect) {
        const selected = tickerSelect.value;
        tickerSelect.replaceChildren(...registry.map((entry) => {
            const option = document.createElement('option');
            option.value = entry.ticker;
            option.textContent = `${entry.ticker} — ${entry.company}${entry.synthetic ? ' (synthetic demo)' : ''}`;
            return option;
        }));
        if (registry.some((e) => e.ticker === selected)) tickerSelect.value = selected;
    }
    const gateStatus = $('#market-lab-gate-status');
    if (gateStatus) {
        gateStatus.textContent = labCostStatus(
            records.providerGate ?? null, records.costLedger ?? [], null, new Date().toISOString(),
        ).detail;
    }
    const now = new Date().toISOString();
    const consents = records.consents ?? [];
    const consentSelect = $('#market-lab-consent');
    if (consentSelect) {
        const selected = consentSelect.value;
        const placeholder = document.createElement('option');
        placeholder.value = '';
        placeholder.textContent = 'No linked consent — owner-provided documents only';
        consentSelect.replaceChildren(placeholder, ...consents.map((consent) => {
            const option = document.createElement('option');
            option.value = consent.id;
            option.textContent = `${consent.sourceKind} · ${consent.scopeId} · ${labConsentState(consent, now)} until ${consent.expiresAt}`;
            return option;
        }));
        if (consents.some((c) => c.id === selected)) consentSelect.value = selected;
    }
    const revokeSelect = $('#market-lab-revoke-consent');
    if (revokeSelect) {
        const selected = revokeSelect.value;
        const revocable = consents.filter((c) => c.status !== 'revoked');
        const placeholder = document.createElement('option');
        placeholder.value = '';
        placeholder.textContent = revocable.length ? 'Select a consent to revoke' : 'No revocable consent recorded';
        revokeSelect.replaceChildren(placeholder, ...revocable.map((consent) => {
            const option = document.createElement('option');
            option.value = consent.id;
            option.textContent = `${consent.sourceKind} · ${consent.scopeId} · ${labConsentState(consent, now)}`;
            return option;
        }));
        if (revocable.some((c) => c.id === selected)) revokeSelect.value = selected;
    }
    status.textContent = `${(records.documents ?? []).length} permitted document(s), `
        + `${consents.filter((c) => labConsentState(c, now) === 'active').length} active source consent(s) of ${consents.length} recorded, `
        + `${(records.researchDocs ?? []).length} research document(s), ${records.ideas.length} idea(s), `
        + `${records.runs.length} synthetic demo run(s) persisted locally · advisory only`;
    if (consents.length === 0) {
        line(output, 'No source consent recorded: licensed-feed, RSS, official-filing, X and Telegram ingestion is refused until consent is captured below. Owner-provided and synthetic demo documents need no consent.');
    }
    for (const consent of consents) {
        const state = labConsentState(consent, now);
        line(output, `Consent [${consent.sourceKind}] scope ${consent.scopeId}${consent.chatType ? ` · chat type ${consent.chatType}` : ''} — ${state}; consented by ${consent.consentedBy}, `
            + `recorded ${consent.recordedAt}, expires ${consent.expiresAt}; permitted uses: `
            + `${consent.permittedUses.map((use) => LAB_PERMITTED_USE_LABELS[use]).join(', ')}; evidence: ${consent.evidence}`
            + (consent.status === 'revoked' ? `; revoked ${consent.revokedAt}: ${consent.revocationReason}` : ''));
    }
    const usable = usableLabDocuments(records, now, 'research-analysis');
    const quarantined = (records.documents ?? []).length - usable.length;
    if (quarantined > 0) {
        line(output, `${quarantined} document(s) quarantined from new research/AI (consent missing, expired, revoked, or research use not permitted); retained for provenance only, never silently deleted.`);
    }
    for (const doc of records.documents ?? []) {
        line(output, `Document [${doc.sourceKind}] ${doc.title} — ${doc.sourceLabel} · published ${doc.publishedAt}${doc.ingestedAt ? ` · ingested ${doc.ingestedAt}` : ''}${doc.chatType ? ` · chat type ${doc.chatType}` : ''}`
            + `${doc.permissionEvidence ? ` · evidence: ${doc.permissionEvidence}` : ''}`
            + `${doc.synthetic ? ' · synthetic demo' : ''}`
            + ` · ${labDocumentConsentState(records, doc, now).detail}`);
    }
    for (const research of records.researchDocs ?? []) {
        const docById = new Map((records.documents ?? []).map((d) => [d.id, d]));
        const quarantinedSources = research.documentIds
            .map((id) => docById.get(id))
            .filter((doc) => doc && !usable.some((u) => u.id === doc.id)
                && labDocumentConsentState(records, doc, now).state !== 'not-required');
        line(output, `Research ${research.ticker}: critic ${research.criticVerdict}`
            + `${research.syntheticOnly ? ' (synthetic demo)' : ''} · `
            + research.perspectives.map((p) => `${p.perspective}: ${p.observations.join(' ')}`).join(' | ')
            + (research.criticFindings.length ? ` Critic: ${research.criticFindings.join(' ')}` : '')
            + (quarantinedSources.length
                ? ` Note: ${quarantinedSources.length} source document(s) are now quarantined (consent missing/expired/revoked); this research is retained for provenance and must not be cited as currently consented.`
                : ''));
    }
    const latest = records.runs.at(-1);
    if (latest) {
        for (const result of latest.results) {
            const mentions = result.mentions.map((m) => `${m.ticker} (${m.company})`).join(', ') || 'no registry mention';
            line(output, `Synthetic demo — ${result.title}: ${mentions} · sentiment ${result.sentiment} (${result.sentimentBasis})`
                + (result.warnings.length ? ` · WARNINGS: ${result.warnings.join(', ')}` : '')
                + ` · ${result.evidenceStatus}`);
        }
    }
    for (const idea of records.ideas) {
        line(output, `Idea ${idea.ticker}: ${idea.thesis} Sources: ${idea.sources.join('; ')}. `
            + `Assumptions: ${idea.assumptions.join('; ')}. Risks: ${idea.risks.join('; ')}. `
            + `Counterarguments: ${idea.counterarguments.join('; ')}. ${idea.syntheticOnly ? 'Synthetic demo, ' : ''}advisory only.`);
    }
    if ((records.virtualPositions ?? []).length) {
        const report = attributeLabVirtualPortfolio(records.virtualPositions);
        for (const row of report.rows) {
            line(output, `Virtual ${row.ticker}: qty ${row.quantity}, cost ${rupees(row.costPaise)}, `
                + `value ${rupees(row.valuePaise)}, gain ${rupees(row.gainPaise)} · ${row.note}`);
        }
        line(output, `Virtual portfolio (simulation): cost ${rupees(report.totalCostPaise)}, `
            + `value ${rupees(report.totalValuePaise)}, gain ${rupees(report.totalGainPaise)}`
            + (report.unpricedCount ? `; ${report.unpricedCount} unpriced position(s) costing ${rupees(report.unpricedCostPaise)} excluded from totals (no current price supplied)` : '')
            + `. ${report.disclaimer}`);
    }
}

function act(fn) {
    try {
        fn();
    } catch (error) {
        const status = $('#market-lab-status');
        if (status) status.textContent = error.message;
        return;
    }
    // The workspace-updated listener re-renders; rendering here too
    // would double-render every Lab edit.
    announceWorkspaceUpdated(window, [MARKET_INTELLIGENCE_LAB_NAMESPACE]);
}
const value = (id) => $(id)?.value ?? '';

if (typeof document !== 'undefined') {
    document.querySelector('#market-lab-run')?.addEventListener('click', () => act(() => {
        appendLabRun(window.localStorage, runSyntheticLabAnalysis({
            id: stamp('lab-run'), createdAt: new Date().toISOString(),
        }));
    }));
    document.querySelector('#market-lab-gate-form')?.addEventListener('submit', (event) => {
        event.preventDefault();
        act(() => setLabProviderGate(window.localStorage, {
            provider: value('#market-lab-provider'),
            ownerApprovedActivation: $('#market-lab-activation')?.checked === true,
            monthlySpendLimitUsd: value('#market-lab-limit') === '' ? null : Number(value('#market-lab-limit')),
            keyEnvVar: value('#market-lab-key-env').trim() || null,
        }));
    });
    document.querySelector('#market-lab-registry-form')?.addEventListener('submit', (event) => {
        event.preventDefault();
        act(() => upsertLabRegistryEntry(window.localStorage, {
            ticker: value('#market-lab-reg-ticker'), company: value('#market-lab-reg-company'),
            aliases: value('#market-lab-reg-aliases').split(',').map((a) => a.trim()).filter(Boolean),
            synthetic: false,
        }));
    });
    document.querySelector('#market-lab-consent-form')?.addEventListener('submit', (event) => {
        event.preventDefault();
        act(() => {
            const expiryDate = value('#market-lab-consent-expiry');
            if (!expiryDate) throw new RangeError('Consent expiry date is required; indefinite consent is refused.');
            const permittedUses = ['ingestion', 'research-analysis', 'ai-commentary']
                .filter((use) => document.querySelector(`#market-lab-use-${use}`)?.checked === true);
            const consentKind = value('#market-lab-consent-kind');
            recordLabConsent(window.localStorage, {
                id: stamp('lab-consent'), sourceKind: consentKind,
                chatType: consentKind === 'telegram-consent'
                    ? value('#market-lab-consent-chat-type') || undefined : undefined,
                scopeId: value('#market-lab-consent-scope'),
                consentedBy: value('#market-lab-consent-by'),
                recordedAt: new Date().toISOString(),
                // Expiry is end of the chosen day in IST.
                expiresAt: new Date(`${expiryDate}T23:59:59.999+05:30`).toISOString(),
                permittedUses, evidence: value('#market-lab-consent-evidence'),
            });
        });
    });
    document.querySelector('#market-lab-revoke-form')?.addEventListener('submit', (event) => {
        event.preventDefault();
        act(() => {
            const consentId = value('#market-lab-revoke-consent');
            if (!consentId) throw new RangeError('Select a recorded consent to revoke.');
            revokeLabConsent(window.localStorage, {
                consentId, revokedAt: new Date().toISOString(),
                reason: value('#market-lab-revoke-reason'),
            });
        });
    });
    document.querySelector('#market-lab-ingest-form')?.addEventListener('submit', (event) => {
        event.preventDefault();
        act(() => {
            const records = readLabRecords(window.localStorage);
            const consentId = value('#market-lab-consent') || null;
            const consent = consentId
                ? (records.consents ?? []).find((c) => c.id === consentId) : null;
            if (consentId && !consent) throw new RangeError('Selected consent is no longer recorded; capture consent before ingesting.');
            const now = new Date().toISOString();
            // publishedAt is the source publication time supplied
            // by the owner; it is never defaulted to ingest time.
            const publishedRaw = value('#market-lab-doc-published');
            if (!publishedRaw) throw new RangeError('Document published time is required; it is never assumed to be the ingest time.');
            const publishedAt = new Date(publishedRaw).toISOString();
            const sourceKind = value('#market-lab-source-kind');
            appendLabRecord(window.localStorage, 'documents', ingestLabDocument({
                id: stamp('lab-doc'), sourceKind,
                chatType: sourceKind === 'telegram-consent'
                    ? value('#market-lab-doc-chat-type') || undefined : undefined,
                sourceLabel: value('#market-lab-source-label'),
                publishedAt, ingestedAt: now,
                title: value('#market-lab-doc-title'), body: value('#market-lab-doc-body'),
                permissionEvidence: consent ? consent.evidence
                    : value('#market-lab-evidence').trim() || undefined,
                consentId: consent ? consent.id : undefined,
                scopeId: consent ? consent.scopeId : undefined,
            }));
        });
    });
    document.querySelector('#market-lab-research-form')?.addEventListener('submit', (event) => {
        event.preventDefault();
        act(() => {
            const records = readLabRecords(window.localStorage);
            const now = new Date().toISOString();
            const documents = usableLabDocuments(records, now, 'research-analysis');
            if (documents.length === 0) {
                throw new RangeError((records.documents ?? []).length === 0
                    ? 'Ingest a permitted document before building research.'
                    : 'All ingested documents are quarantined (consent missing, expired, revoked, or research use not permitted); research is refused until consent is recorded/renewed and documents re-ingested.');
            }
            appendLabRecord(window.localStorage, 'researchDocs', buildLabResearchDoc({
                id: stamp('lab-research'), createdAt: now,
                ticker: value('#market-lab-research-ticker'), documents,
                registry: effectiveLabRegistry(records),
            }));
        });
    });
    document.querySelector('#market-lab-virtual-form')?.addEventListener('submit', (event) => {
        event.preventDefault();
        act(() => appendLabRecord(window.localStorage, 'virtualPositions', {
            id: stamp('lab-virtual'), ticker: value('#market-lab-virtual-ticker'),
            quantity: Number(value('#market-lab-virtual-qty')),
            entryPricePaise: Math.round(Number(value('#market-lab-virtual-entry')) * 100),
            currentPricePaise: value('#market-lab-virtual-current') === ''
                ? null : Math.round(Number(value('#market-lab-virtual-current')) * 100),
            ideaId: null,
        }));
    });
    document.querySelector('#market-lab-idea-form')?.addEventListener('submit', (event) => {
        event.preventDefault();
        act(() => {
            const records = readLabRecords(window.localStorage);
            appendLabIdea(window.localStorage, createLabIdea({
                id: stamp('lab-idea'),
                createdAt: new Date().toISOString(),
                ticker: value('#market-lab-ticker'),
                thesis: value('#market-lab-thesis'),
                sources: [value('#market-lab-sources')],
                assumptions: [value('#market-lab-assumptions')],
                risks: [value('#market-lab-risks')],
                counterarguments: [value('#market-lab-counter')],
            }, effectiveLabRegistry(records)));
        });
    });
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', render);
    } else {
        render();
    }
    onWorkspaceUpdated([MARKET_INTELLIGENCE_LAB_NAMESPACE], render);
}
