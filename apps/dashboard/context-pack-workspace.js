/**
 * WP30-15 chat-token context-pack bridge — dashboard consent surface
 * (15-B workspace slice + 15-C prep flag mechanics; shell mount is
 * the serialised shell slice).
 *
 * The owner picks a template, previews the literal L1 payload and
 * its redaction report, and only then may consent to export that
 * exact pack. Any change to template, purpose or destination
 * invalidates the preview and the consent. Imported replies are
 * validated by the canonical package logic, quarantined visibly on
 * any mismatch, and accepted only into the bridge inbox as
 * note/task/scenario-draft/decision-entry drafts.
 *
 * Export is behind a default-off flag whose state is a recorded,
 * append-only owner-action history (canonical package mechanics),
 * never a boolean a host can flip: there is no `exportEnabled`
 * option, and passing one is refused. Bridge records (share log +
 * inbox) live in the workspace optional collection carried by the
 * portable backup; the enablement record is stored separately and
 * is never carried by a backup, so a restore cannot enable export.
 * No shipped surface records an enable action yet — the owner
 * enable-action surface and the flag/retention decisions are open
 * owner items (next-wave spec §9.4) for the shell slice — so no
 * pack can leave through this surface today. Disabling is the kill
 * switch / rollback: it stops export immediately, retains the
 * share log append-only, and does not affect import review.
 * Nothing here transmits anything externally; export hands the
 * owner the previewed bytes to carry themselves.
 *
 * All pack logic is canonical package code consumed through the
 * generated reports runtime — this module owns only UI state.
 */
import {
    CONTEXT_PACK_EXPORT_DISABLED_MESSAGE,
    CONTEXT_PACK_TEMPLATES,
    createContextPackPreview,
    decideContextPackInboxRecord,
    emptyContextPackBridgeRecords,
    emptyContextPackExportEnablement,
    exportContextPackPreview,
    isContextPackExportEnabled,
    recordContextPackExportEnablementAction,
    recordContextPackImport,
    validateContextPackBridgeRecords,
    validateContextPackExportEnablement,
    validateContextPackReply,
} from './reports-runtime/ContextPackBridge.js';

export const CONTEXT_PACK_BRIDGE_STORAGE_NAMESPACE = 'pfo-os.context-pack-bridge.v1';
export const CONTEXT_PACK_ENABLEMENT_STORAGE_NAMESPACE = 'pfo-os.context-pack-export-enablement.v1';
export const CONTEXT_PACK_EXPORT_DISABLED_REASON = CONTEXT_PACK_EXPORT_DISABLED_MESSAGE;

function loadRecords(storage) {
    if (!storage) return emptyContextPackBridgeRecords();
    const raw = storage.getItem(CONTEXT_PACK_BRIDGE_STORAGE_NAMESPACE);
    if (raw === null || raw === undefined) return emptyContextPackBridgeRecords();
    // Present-but-corrupt records are refused whole and left
    // untouched; the share log is an audit record, never reset.
    return validateContextPackBridgeRecords(JSON.parse(raw));
}

function loadEnablement(storage, supplied) {
    // A host-supplied enablement record must validate whole; an
    // invalid one fails closed to disabled, never to enabled.
    if (supplied !== undefined) {
        try {
            return { enablement: validateContextPackExportEnablement(supplied), error: null };
        } catch (error) {
            return {
                enablement: emptyContextPackExportEnablement(),
                error:
                    'Supplied export enablement record is invalid, so export stays disabled: ' +
                    (error instanceof Error ? error.message : String(error)),
            };
        }
    }
    if (!storage) return { enablement: emptyContextPackExportEnablement(), error: null };
    const raw = storage.getItem(CONTEXT_PACK_ENABLEMENT_STORAGE_NAMESPACE);
    if (raw === null || raw === undefined) {
        return { enablement: emptyContextPackExportEnablement(), error: null };
    }
    try {
        return { enablement: validateContextPackExportEnablement(JSON.parse(raw)), error: null };
    } catch (error) {
        // Corrupt enablement storage fails closed: export disabled,
        // import review unaffected, stored bytes left untouched.
        return {
            enablement: emptyContextPackExportEnablement(),
            error:
                'Stored export enablement record is invalid, so export stays disabled: ' +
                (error instanceof Error ? error.message : String(error)),
        };
    }
}

/**
 * UI-state controller, testable without a DOM.
 *
 * options:
 * - storage: { getItem, setItem } | null (records persistence)
 * - inputsProvider(templateId): { fields, sensitiveTerms } | null —
 *   exact recorded aggregates from the host; null = cannot compute.
 * - enablement: recorded owner-action history (default: loaded
 *   from storage, else empty = disabled; see module header). A
 *   boolean `exportEnabled` option is refused — it is not a flag.
 * - download(text, filename): owner-carried export sink
 * - now(): Date | ISO string
 */
export function createContextPackWorkspaceController(options = {}) {
    if (options.exportEnabled !== undefined) {
        throw new TypeError(
            'exportEnabled is not an option: export is behind the default-off recorded ' +
                'owner-action flag (see module header); a boolean cannot enable it.',
        );
    }
    const storage = options.storage ?? null;
    const inputsProvider = options.inputsProvider ?? null;
    const loadedEnablement = loadEnablement(storage, options.enablement);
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
        enablement: loadedEnablement.enablement,
        enablementError: loadedEnablement.error,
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

    function isExportEnabled() {
        return isContextPackExportEnabled(state.enablement);
    }

    /**
     * Record an owner enable/disable action (persist first, like
     * records). Enable requires owner attestation + tier-L1
     * acknowledgement; disable is the kill switch / rollback and is
     * always recordable. No shipped UI calls the enable direction
     * yet (§9.4 owner items + shell slice); this is the mechanics
     * that surface will use, and the share log is retained either
     * way.
     */
    function recordEnablementAction(action, attestation = {}) {
        state.error = null;
        state.notice = null;
        try {
            if (state.enablementError !== null) {
                // Never launder a corrupt/fabricated enablement
                // record into a clean history by overwriting it;
                // export stays disabled until the owner resolves
                // the stored record (recovery surface is §9.4/shell).
                throw new RangeError(state.enablementError);
            }
            const next = recordContextPackExportEnablementAction(state.enablement, {
                action,
                recordedAt: nowIso(),
                attestedByOwner: attestation.attestedByOwner,
                acknowledgedTier: attestation.acknowledgedTier,
            });
            if (storage) {
                storage.setItem(CONTEXT_PACK_ENABLEMENT_STORAGE_NAMESPACE, JSON.stringify(next));
            }
            state.enablement = next;
            state.enablementError = null;
            if (action === 'disable') state.consentChecked = false;
            state.notice =
                action === 'enable'
                    ? 'Export enabled by recorded owner action. Per-pack preview and consent still apply.'
                    : 'Export disabled (kill switch). Share log retained; import review unaffected.';
            return true;
        } catch (error) {
            state.error = error instanceof Error ? error.message : String(error);
            return false;
        }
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
            isExportEnabled() &&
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
            if (!isExportEnabled()) {
                throw new RangeError(state.enablementError ?? CONTEXT_PACK_EXPORT_DISABLED_REASON);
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
                state.enablement,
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
        isExportEnabled,
        recordEnablementAction,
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
 * supplies the host and inputsProvider; export enablement comes
 * only from a recorded owner action (no enable control is rendered
 * here — that surface is a §9.4 owner decision for the shell
 * slice). Until the shell mounts it, this module is implemented
 * and tested but not reachable in the shipped shell.
 */
export function mountContextPackWorkspace(root, options = {}) {
    const controller = createContextPackWorkspaceController({
        storage: options.storage ?? window.localStorage,
        inputsProvider: options.inputsProvider ?? null,
        enablement: options.enablement,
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
    if (!controller.isExportEnabled()) {
        section.append(
            element('p', 'form-note', state.enablementError ?? CONTEXT_PACK_EXPORT_DISABLED_REASON),
        );
    }
    section.append(
        element(
            'p',
            'form-note',
            'PFO makes no claim about the receiving chat account posture (for example ' +
                'training opt-out); that is the owner to confirm per product.',
        ),
    );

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
