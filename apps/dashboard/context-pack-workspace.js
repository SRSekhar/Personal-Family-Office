/**
 * WP30-15 chat-token context-pack bridge — dashboard consent surface
 * (15-B workspace slice; shell wiring is the serialised 15-C slice).
 *
 * The owner picks a template, previews the literal L1 payload and
 * its redaction report, and only then may consent to export that
 * exact pack. Any change to template, purpose or destination
 * invalidates the preview and the consent. Imported replies are
 * validated by the canonical package logic, quarantined visibly on
 * any mismatch, and accepted only into the bridge inbox as
 * note/task/scenario-draft/decision-entry drafts.
 *
 * Export is disabled by default (`exportEnabled: false`): the 15-0
 * gate decided bridge records live in a workspace optional
 * collection carried by the portable backup, and that shell/backup
 * wiring lands in 15-C. Until the shell mounts this module with
 * export enabled, no pack can leave through this surface. Nothing
 * here transmits anything externally; export hands the owner the
 * previewed bytes to carry themselves.
 *
 * All pack logic is canonical package code consumed through the
 * generated reports runtime — this module owns only UI state.
 */
import {
    CONTEXT_PACK_TEMPLATES,
    createContextPackPreview,
    decideContextPackInboxRecord,
    emptyContextPackBridgeRecords,
    exportContextPackPreview,
    recordContextPackImport,
    validateContextPackBridgeRecords,
    validateContextPackReply,
} from './reports-runtime/ContextPackBridge.js';

export const CONTEXT_PACK_BRIDGE_STORAGE_NAMESPACE = 'pfo-os.context-pack-bridge.v1';
export const CONTEXT_PACK_EXPORT_DISABLED_REASON =
    'Export is disabled until the shell and portable-backup wiring for bridge records lands (WP30-15 slice 15-C). Preview, redaction review and import review work locally; no pack can leave yet.';

function loadRecords(storage) {
    if (!storage) return emptyContextPackBridgeRecords();
    const raw = storage.getItem(CONTEXT_PACK_BRIDGE_STORAGE_NAMESPACE);
    if (raw === null || raw === undefined) return emptyContextPackBridgeRecords();
    // Present-but-corrupt records are refused whole and left
    // untouched; the share log is an audit record, never reset.
    return validateContextPackBridgeRecords(JSON.parse(raw));
}

/**
 * UI-state controller, testable without a DOM.
 *
 * options:
 * - storage: { getItem, setItem } | null (records persistence)
 * - inputsProvider(templateId): { fields, sensitiveTerms } | null —
 *   exact recorded aggregates from the host; null = cannot compute.
 * - exportEnabled: boolean (default false, see module header)
 * - download(text, filename): owner-carried export sink
 * - now(): Date | ISO string
 */
export function createContextPackWorkspaceController(options = {}) {
    const storage = options.storage ?? null;
    const inputsProvider = options.inputsProvider ?? null;
    const exportEnabled = options.exportEnabled === true;
    const download = options.download ?? null;
    const now = options.now ?? (() => new Date());
    const nowIso = () => {
        const value = now();
        return value instanceof Date ? value.toISOString() : value;
    };

    const state = {
        templateId: 'monthly-review',
        purpose: '',
        destinationLabel: '',
        preview: null,
        consentChecked: false,
        records: loadRecords(storage),
        lastImport: null,
        error: null,
        notice: null,
    };

    // Exact input values behind the current preview, retained only
    // in this closure (never in state, storage or the pack) so the
    // destination label can be scanned against them at export. The
    // preview itself deliberately retains no exact values.
    let previewExactValueTerms = [];

    function persist(nextRecords) {
        if (storage) {
            storage.setItem(CONTEXT_PACK_BRIDGE_STORAGE_NAMESPACE, JSON.stringify(nextRecords));
        }
    }

    // Persist first, commit to memory only on success: a storage
    // failure must not leave in-memory records (above all a
    // share-log entry for a pack that never left) that a later
    // persist would write as if real.
    function commitRecords(nextRecords) {
        persist(nextRecords);
        state.records = nextRecords;
    }

    function invalidatePreview() {
        state.preview = null;
        state.consentChecked = false;
        previewExactValueTerms = [];
    }

    function generatePreview() {
        state.error = null;
        state.notice = null;
        try {
            if (!inputsProvider) {
                throw new RangeError(
                    'cannot compute — missing recorded aggregate inputs (host has not wired inputsProvider)',
                );
            }
            const provided = inputsProvider(state.templateId);
            if (!provided || typeof provided !== 'object' || !provided.fields) {
                throw new RangeError(
                    'cannot compute — missing recorded aggregate inputs for this template',
                );
            }
            state.preview = createContextPackPreview({
                templateId: state.templateId,
                purpose: state.purpose,
                generatedAt: nowIso(),
                fields: provided.fields,
                sensitiveTerms: provided.sensitiveTerms ?? [],
            });
            previewExactValueTerms = Object.values(provided.fields)
                .filter((field) => field && typeof field === 'object' && 'value' in field)
                .map((field) => String(field.value));
            state.consentChecked = false;
            return state.preview;
        } catch (error) {
            invalidatePreview();
            state.error = error instanceof Error ? error.message : String(error);
            return null;
        }
    }

    function canExport() {
        return Boolean(
            exportEnabled &&
            state.preview &&
            state.consentChecked &&
            state.destinationLabel.trim() !== '',
        );
    }

    function exportPack() {
        state.error = null;
        state.notice = null;
        let result;
        try {
            if (!exportEnabled) {
                throw new RangeError(CONTEXT_PACK_EXPORT_DISABLED_REASON);
            }
            if (!state.preview) {
                throw new RangeError('Preview the pack before export; consent is per pack.');
            }
            if (!state.consentChecked) {
                throw new RangeError(
                    'Tick the per-pack L1 consent for this exact preview before export.',
                );
            }
            if (previewExactValueTerms.length === 0) {
                throw new RangeError(
                    'Exact input values for this preview are unavailable, so the destination ' +
                        'label cannot be scanned against them; re-preview before export.',
                );
            }
            const provided = inputsProvider ? inputsProvider(state.templateId) : null;
            result = exportContextPackPreview(
                state.preview,
                {
                    packHash: state.preview.pack.packHash,
                    acknowledgedTier: 'L1',
                    destinationLabel: state.destinationLabel,
                    exportedAt: nowIso(),
                    sensitiveTerms: provided?.sensitiveTerms ?? [],
                    exactValueTerms: previewExactValueTerms,
                },
                state.records.shareLog,
            );
            // The share log is persisted before the bytes are handed
            // over, so no pack can leave unlogged. If persisting
            // fails, nothing is downloaded and no phantom entry is
            // kept in memory.
            commitRecords({ ...state.records, shareLog: result.shareLog });
        } catch (error) {
            state.error = error instanceof Error ? error.message : String(error);
            return null;
        }
        state.consentChecked = false;
        if (download) {
            try {
                download(
                    result.exportText,
                    `context-pack-${state.preview.pack.templateId}-${state.preview.pack.packHash.slice(0, 12)}.json`,
                );
            } catch (error) {
                // The append-only log entry stands and is already
                // persisted; say so plainly instead of implying the
                // export simply failed, and do not invite a blind
                // re-export that would double-log the same pack.
                state.error =
                    `Share log entry #${String(result.entry.sequence)} was recorded and ` +
                    `persisted, but the download failed (${error instanceof Error ? error.message : String(error)}). ` +
                    'The pack bytes were not handed over by this surface; check the share log ' +
                    'before exporting again.';
                return null;
            }
        }
        state.notice =
            'Pack exported as the exact previewed bytes and recorded in the share log. ' +
            'Destination is owner-attested; PFO cannot verify it.';
        return result;
    }

    function importReply(replyText) {
        state.error = null;
        state.notice = null;
        try {
            if (!state.preview) {
                throw new RangeError(
                    'Generate the pack preview first; a reply is validated against its pack.',
                );
            }
            // Freshness: recompute the pack from current recorded
            // inputs; moved bands quarantine the reply as stale. If
            // current inputs are unavailable or recomputation fails,
            // freshness cannot be verified and the reply is
            // quarantined fail-closed — never accepted for review on
            // a silently skipped stale check.
            let currentPack;
            let freshnessReason = null;
            try {
                const provided = inputsProvider ? inputsProvider(state.templateId) : null;
                if (provided?.fields) {
                    currentPack = createContextPackPreview({
                        templateId: state.templateId,
                        purpose: state.purpose,
                        generatedAt: nowIso(),
                        fields: provided.fields,
                        sensitiveTerms: provided.sensitiveTerms ?? [],
                    }).pack;
                } else {
                    freshnessReason =
                        'freshness cannot be verified — current recorded inputs are ' +
                        'unavailable, so the stale-band recomputation could not run; ' +
                        'reply quarantined fail-closed';
                }
            } catch {
                freshnessReason =
                    'freshness cannot be verified — recomputing L1 bands from current ' +
                    'recorded inputs failed; reply quarantined fail-closed';
            }
            let validation = validateContextPackReply(replyText, {
                pack: state.preview.pack,
                ...(currentPack ? { currentPack } : {}),
            });
            if (freshnessReason !== null) {
                validation = {
                    status: 'quarantined',
                    reasons: [...validation.reasons, freshnessReason],
                    items: [],
                };
            }
            commitRecords(
                recordContextPackImport(state.records, validation, state.preview.pack, nowIso()),
            );
            state.lastImport = validation;
            state.notice =
                validation.status === 'quarantined'
                    ? `Reply quarantined: ${validation.reasons.join('; ')}`
                    : 'Reply recorded for human review. Nothing was applied to records.';
            return validation;
        } catch (error) {
            state.error = error instanceof Error ? error.message : String(error);
            return null;
        }
    }

    function decide(recordId, decision) {
        state.error = null;
        try {
            commitRecords(
                decideContextPackInboxRecord(state.records, recordId, decision, nowIso()),
            );
            return true;
        } catch (error) {
            state.error = error instanceof Error ? error.message : String(error);
            return false;
        }
    }

    return {
        state,
        exportEnabled,
        setTemplate(templateId) {
            if (!CONTEXT_PACK_TEMPLATES[templateId]) {
                state.error = `Unknown template "${String(templateId)}".`;
                return;
            }
            state.templateId = templateId;
            invalidatePreview();
        },
        setPurpose(purpose) {
            state.purpose = purpose;
            invalidatePreview();
        },
        setDestinationLabel(destinationLabel) {
            state.destinationLabel = destinationLabel;
            // Destination is part of the consent surface: changing it
            // withdraws consent, though the previewed bytes stand.
            state.consentChecked = false;
        },
        setConsentChecked(checked) {
            state.consentChecked = checked === true && state.preview !== null;
        },
        generatePreview,
        canExport,
        exportPack,
        importReply,
        decide,
    };
}

function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
}

function labelled(labelText, control) {
    const label = element('label', 'context-pack-field');
    label.append(element('span', null, labelText), control);
    return label;
}

/**
 * Mount the consent surface into a host element. The shell slice
 * (15-C) supplies the host, inputsProvider and export enablement;
 * until then this module is implemented and tested but not reachable
 * in the shipped shell.
 */
export function mountContextPackWorkspace(root, options = {}) {
    const controller = createContextPackWorkspaceController({
        storage: options.storage ?? window.localStorage,
        inputsProvider: options.inputsProvider ?? null,
        exportEnabled: options.exportEnabled === true,
        download:
            options.download ??
            ((text, filename) => {
                const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
                const anchor = element('a');
                anchor.href = url;
                anchor.download = filename;
                anchor.click();
                URL.revokeObjectURL(url);
            }),
        now: options.now,
    });
    const { state } = controller;

    root.replaceChildren();
    const section = element('section', 'context-pack-workspace');
    section.append(
        element('h2', null, 'Chat context pack (tier L1 aggregates only)'),
        element(
            'p',
            'form-note',
            'Aggregates, ratios, bands and coarsened dates only. No exact figures, names, ' +
                'institutions or holdings. Preview is the literal payload; consent is per pack.',
        ),
    );
    if (!controller.exportEnabled) {
        section.append(element('p', 'form-note', CONTEXT_PACK_EXPORT_DISABLED_REASON));
    }

    const templateSelect = element('select');
    for (const template of Object.values(CONTEXT_PACK_TEMPLATES)) {
        const option = element('option', null, template.label);
        option.value = template.id;
        templateSelect.append(option);
    }
    templateSelect.value = state.templateId;
    const purposeInput = element('input');
    purposeInput.type = 'text';
    purposeInput.maxLength = 80;
    purposeInput.placeholder = 'e.g. Monthly review';
    const destinationInput = element('input');
    destinationInput.type = 'text';
    destinationInput.maxLength = 80;
    destinationInput.placeholder = 'Destination label (owner-attested)';
    const previewButton = element('button', null, 'Preview L1 pack');
    previewButton.type = 'button';
    const previewText = element('textarea', 'context-pack-preview');
    previewText.readOnly = true;
    previewText.rows = 16;
    previewText.setAttribute('aria-label', 'Literal L1 pack payload preview');
    const redactionList = element('ul', 'context-pack-redaction');
    const consentCheckbox = element('input');
    consentCheckbox.type = 'checkbox';
    const consentLabel = element('label', 'context-pack-consent');
    consentLabel.append(
        consentCheckbox,
        element(
            'span',
            null,
            'I consent to export this exact previewed L1 pack to the destination above.',
        ),
    );
    const exportButton = element('button', null, 'Export previewed pack');
    exportButton.type = 'button';
    const status = element('p', 'form-note');
    status.setAttribute('role', 'status');
    const shareLogList = element('ul', 'context-pack-share-log');
    const importText = element('textarea', 'context-pack-import');
    importText.rows = 8;
    importText.setAttribute('aria-label', 'Paste structured chat reply JSON');
    const importButton = element('button', null, 'Validate reply into review inbox');
    importButton.type = 'button';
    const inboxList = element('ul', 'context-pack-inbox');

    section.append(
        labelled('Template', templateSelect),
        labelled('Purpose label', purposeInput),
        labelled('Destination label', destinationInput),
        previewButton,
        previewText,
        element('h3', null, 'Redaction report'),
        redactionList,
        consentLabel,
        exportButton,
        status,
        element('h3', null, 'Share log (append-only)'),
        shareLogList,
        element('h3', null, 'Import structured reply'),
        importText,
        importButton,
        element('h3', null, 'Review inbox'),
        inboxList,
    );
    root.append(section);

    function render() {
        previewText.value = state.preview ? state.preview.previewText : '';
        redactionList.replaceChildren();
        if (state.preview) {
            const report = state.preview.redactionReport;
            const lines = [
                `Tier ${report.tier} · template ${report.templateId} · pack hash ${report.packHash}`,
                ...report.included.map(
                    (entry) => `Included: ${entry.label} — ${entry.band} (${entry.origin})`,
                ),
                ...report.withheld.map((entry) => `Withheld: ${entry.label} — ${entry.reason}`),
                'Never-leaves scan passed.',
            ];
            for (const line of lines) {
                redactionList.append(element('li', null, line));
            }
        }
        consentCheckbox.checked = state.consentChecked;
        consentCheckbox.disabled = !state.preview;
        exportButton.disabled = !controller.canExport();
        status.textContent = state.error ?? state.notice ?? '';
        shareLogList.replaceChildren();
        if (state.records.shareLog.length === 0) {
            shareLogList.append(element('li', null, 'No packs exported yet.'));
        }
        for (const entry of state.records.shareLog) {
            shareLogList.append(
                element(
                    'li',
                    null,
                    `#${entry.sequence} ${entry.exportedAt} · ${entry.tier} · ${entry.templateId} · ` +
                        `${entry.purpose} · to ${entry.destinationLabel} (owner-attested) · ${entry.packHash.slice(0, 12)}`,
                ),
            );
        }
        inboxList.replaceChildren();
        if (state.records.inbox.length === 0) {
            inboxList.append(element('li', null, 'Inbox is empty.'));
        }
        for (const record of state.records.inbox) {
            const item = element('li');
            const summary =
                record.status === 'quarantined' ||
                (record.status === 'rejected' && record.item === null)
                    ? `${record.status}: ${record.reasons.join('; ')}`
                    : `${record.status} · ${record.item.kind} · ${record.item.title} — ${record.item.body} (${record.origin})`;
            item.append(element('span', null, summary));
            if (record.status === 'review' || record.status === 'quarantined') {
                for (const decision of ['accepted', 'rejected']) {
                    if (record.status === 'quarantined' && decision === 'accepted') continue;
                    const button = element(
                        'button',
                        null,
                        decision === 'accepted' ? 'Accept' : 'Reject',
                    );
                    button.type = 'button';
                    button.addEventListener('click', () => {
                        controller.decide(record.id, decision);
                        render();
                    });
                    item.append(button);
                }
            }
            inboxList.append(item);
        }
    }

    templateSelect.addEventListener('change', () => {
        controller.setTemplate(templateSelect.value);
        render();
    });
    purposeInput.addEventListener('input', () => {
        controller.setPurpose(purposeInput.value);
        render();
    });
    destinationInput.addEventListener('input', () => {
        controller.setDestinationLabel(destinationInput.value);
        render();
    });
    previewButton.addEventListener('click', () => {
        controller.generatePreview();
        render();
    });
    consentCheckbox.addEventListener('change', () => {
        controller.setConsentChecked(consentCheckbox.checked);
        render();
    });
    exportButton.addEventListener('click', () => {
        controller.exportPack();
        render();
    });
    importButton.addEventListener('click', () => {
        controller.importReply(importText.value);
        render();
    });
    render();
    return controller;
}
