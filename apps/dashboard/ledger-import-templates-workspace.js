/**
 * Import templates workspace (Mission 8): dashboard UI for the ledger
 * import-template collection.
 *
 * Templates are stored as an item array under
 * `pfo-os.ledger-import-templates.v1` (Mission 8 v15 contract: the
 * payload stores item arrays, exactly like the other collections; the
 * model collection envelope is never stored). They travel with the
 * workspace export, the server save and restore. A template maps a
 * statement provider's columns onto ledger fields; it never holds
 * statement data itself. Templates are superseded by editing, never
 * deleted — an old import keeps referring to the template it used —
 * and the provider id cannot change on supersede.
 *
 * Validation lives in the dashboard mirror
 * (`ledger-import-templates.js`, Agent A's canonical mirror); this
 * module only builds template objects from the form, persists the
 * array, and renders it.
 *
 * Private-workspace only, following the correction-proposals
 * workspace pattern: controls are disabled in demo mode, saves roll
 * back on failure, and every change re-renders on
 * `pfo:workspace-updated`.
 */
import { validateLedgerImportTemplates } from './ledger-import-templates.js';
import { announceWorkspaceUpdated, onWorkspaceUpdated, sharedWorkspaceSnapshot } from './workspace-snapshot.js';
import { assertRecordFormUnchanged, captureRecordFormBaseline, createCollectionGuard } from './storage.js';
// Wave N1 cross-tab guard (see storage.js): baseline at
// load/render/fresh-read, refuse whole-collection saves
// over a divergence since that sync point.
const collectionGuard = createCollectionGuard(() => localStorage);
// Wave O2: exact template the edit form was populated from. The
// submit handler fresh-reads before superseding, so without this
// a stale form would overwrite a template another tab changed.
let editingTemplateBaseline = null;

const STORAGE_KEY = 'pfo-os.ledger-import-templates.v1';
const $ = (selector) => document.querySelector(selector);

function privateWorkspace() {
    return $('#workspace-label')?.textContent.includes('PRIVATE') === true;
}

function readStoredTemplates() {
    collectionGuard.note(STORAGE_KEY);
    return validateLedgerImportTemplates({
        ledgerImportTemplates: sharedWorkspaceSnapshot().read(STORAGE_KEY, []),
    }).ledgerImportTemplates;
}

function readStoredRaw() {
    return localStorage.getItem(STORAGE_KEY);
}

function saveStoredTemplates(templates) {
    const validated = validateLedgerImportTemplates({ ledgerImportTemplates: templates });
    const previous = readStoredRaw();
    try {
        collectionGuard.write(STORAGE_KEY, JSON.stringify(validated.ledgerImportTemplates), 'Ledger import templates');
    } catch (error) {
        try {
            if (previous === null) localStorage.removeItem(STORAGE_KEY);
            else localStorage.setItem(STORAGE_KEY, previous);
        } catch {
            throw new Error(
                'Import templates save failed and browser-storage rollback was incomplete. Stop editing and recover the workspace.',
                { cause: error },
            );
        }
        throw error;
    }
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

function showError(message) {
    $('#ledger-import-templates-error').textContent = message;
    $('#ledger-import-templates-error').hidden = false;
}

function mappingSummary(template) {
    const mapping = template.mapping;
    const amount =
        mapping.amountColumn !== undefined
            ? `amount ${mapping.amountColumn}`
            : `debit ${mapping.debitColumn} / credit ${mapping.creditColumn}`;
    const type =
        mapping.typeColumn !== undefined
            ? `type ${mapping.typeColumn}`
            : `side ${mapping.sideColumn}`;
    return `date ${mapping.dateColumn} · instrument ${mapping.instrumentColumn} · ${amount} · ${type}`;
}

function renderTemplates(templates) {
    const body = $('#ledger-import-templates-rows');
    body.replaceChildren();
    if (templates.length === 0) {
        const row = document.createElement('tr');
        const cell = document.createElement('td');
        cell.colSpan = 7;
        cell.textContent = 'No import templates have been recorded yet.';
        row.append(cell);
        body.append(row);
        return;
    }
    for (const template of templates) {
        const row = document.createElement('tr');
        for (const value of [
            template.templateId,
            template.name,
            template.providerName,
            mappingSummary(template),
            template.createdAt.slice(0, 10),
            template.updatedAt.slice(0, 10),
        ]) {
            const cell = document.createElement('td');
            cell.textContent = value;
            row.append(cell);
        }
        const actions = document.createElement('td');
        const edit = document.createElement('button');
        edit.type = 'button';
        edit.className = 'button button-secondary button-small';
        edit.textContent = 'Edit';
        edit.addEventListener('click', () => {
            fillForm(template);
            $('#ledger-import-templates-status').textContent =
                `Editing template "${template.templateId}". Saving supersedes the stored template; the template id and provider id cannot change.`;
            $('#ledger-import-templates-template-id').focus();
        });
        actions.append(edit);
        row.append(actions);
        body.append(row);
    }
}

function typeValuesText(mapping) {
    if (mapping.typeValues === undefined) return '';
    return Object.entries(mapping.typeValues)
        .map(([value, type]) => `${value}=${type}`)
        .sort()
        .join('\n');
}

function fillForm(template) {
    editingTemplateBaseline = captureRecordFormBaseline(template);
    const mapping = template.mapping;
    $('#ledger-import-templates-editing-id').value = template.templateId;
    $('#ledger-import-templates-template-id').value = template.templateId;
    $('#ledger-import-templates-name').value = template.name;
    $('#ledger-import-templates-provider-id').value = template.providerId;
    $('#ledger-import-templates-provider-name').value = template.providerName;
    $('#ledger-import-templates-description').value = template.description ?? '';
    $('#ledger-import-templates-created-by').value = template.createdBy;
    $('#ledger-import-templates-account-id').value = mapping.accountId;
    $('#ledger-import-templates-currency').value = mapping.currency;
    $('#ledger-import-templates-date-format').value = mapping.dateFormat;
    $('#ledger-import-templates-date-column').value = mapping.dateColumn;
    $('#ledger-import-templates-instrument-column').value = mapping.instrumentColumn;
    $('#ledger-import-templates-external-reference-column').value =
        mapping.externalReferenceColumn;
    $('#ledger-import-templates-notes-column').value = mapping.notesColumn ?? '';
    $('#ledger-import-templates-amount-source').value =
        mapping.amountColumn !== undefined ? 'amount' : 'debit-credit';
    $('#ledger-import-templates-amount-column').value = mapping.amountColumn ?? '';
    $('#ledger-import-templates-debit-column').value = mapping.debitColumn ?? '';
    $('#ledger-import-templates-credit-column').value = mapping.creditColumn ?? '';
    $('#ledger-import-templates-type-source').value =
        mapping.typeColumn !== undefined ? 'type' : 'side';
    $('#ledger-import-templates-type-column').value = mapping.typeColumn ?? '';
    $('#ledger-import-templates-type-values').value = typeValuesText(mapping);
    $('#ledger-import-templates-side-column').value = mapping.sideColumn ?? '';
    $('#ledger-import-templates-side-buy').value = mapping.sideValues?.buy ?? '';
    $('#ledger-import-templates-side-sell').value = mapping.sideValues?.sell ?? '';
    $('#ledger-import-templates-quantity-column').value = mapping.quantityColumn ?? '';
    $('#ledger-import-templates-unit-price-column').value = mapping.unitPriceColumn ?? '';
    $('#ledger-import-templates-ignored-columns').value = (
        mapping.ignoredColumns ?? []
    ).join('\n');
    syncAmountSourceVisibility();
    syncTypeSourceVisibility();
}

function clearForm() {
    editingTemplateBaseline = null;
    $('#ledger-import-templates-create-form').reset();
    $('#ledger-import-templates-editing-id').value = '';
    syncAmountSourceVisibility();
    syncTypeSourceVisibility();
}

function syncAmountSourceVisibility() {
    const source = $('#ledger-import-templates-amount-source').value;
    $('#ledger-import-templates-amount-column-row').hidden = source !== 'amount';
    $('#ledger-import-templates-debit-column-row').hidden = source !== 'debit-credit';
    $('#ledger-import-templates-credit-column-row').hidden = source !== 'debit-credit';
}

function syncTypeSourceVisibility() {
    const source = $('#ledger-import-templates-type-source').value;
    $('#ledger-import-templates-type-column-row').hidden = source !== 'type';
    $('#ledger-import-templates-type-values-row').hidden = source !== 'type';
    $('#ledger-import-templates-side-column-row').hidden = source !== 'side';
    $('#ledger-import-templates-side-buy-row').hidden = source !== 'side';
    $('#ledger-import-templates-side-sell-row').hidden = source !== 'side';
}

function readMappingFromForm() {
    const text = (selector) => $(selector).value.trim();
    const optionalText = (selector) => {
        const value = text(selector);
        return value === '' ? undefined : value;
    };
    const amountSource = $('#ledger-import-templates-amount-source').value;
    const typeSource = $('#ledger-import-templates-type-source').value;
    let typeValues;
    if (typeSource === 'type') {
        typeValues = {};
        for (const line of text('#ledger-import-templates-type-values').split('\n')) {
            const trimmed = line.trim();
            if (trimmed === '') continue;
            const equals = trimmed.indexOf('=');
            if (equals === -1) {
                throw new Error(
                    'Each type-values line must be "VALUE=Type", for example "BUY=Purchase".',
                );
            }
            typeValues[trimmed.slice(0, equals).trim()] = trimmed
                .slice(equals + 1)
                .trim();
        }
    }
    const ignoredColumns = text('#ledger-import-templates-ignored-columns')
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => line !== '');
    return {
        accountId: text('#ledger-import-templates-account-id'),
        currency: text('#ledger-import-templates-currency'),
        dateFormat: $('#ledger-import-templates-date-format').value,
        dateColumn: text('#ledger-import-templates-date-column'),
        instrumentColumn: text('#ledger-import-templates-instrument-column'),
        externalReferenceColumn: text('#ledger-import-templates-external-reference-column'),
        ...(optionalText('#ledger-import-templates-notes-column') === undefined
            ? {}
            : { notesColumn: optionalText('#ledger-import-templates-notes-column') }),
        ...(amountSource === 'amount'
            ? { amountColumn: text('#ledger-import-templates-amount-column') }
            : {
                debitColumn: text('#ledger-import-templates-debit-column'),
                creditColumn: text('#ledger-import-templates-credit-column'),
            }),
        ...(typeSource === 'type'
            ? { typeColumn: text('#ledger-import-templates-type-column'), typeValues }
            : {
                sideColumn: text('#ledger-import-templates-side-column'),
                ...(optionalText('#ledger-import-templates-side-buy') === undefined &&
                optionalText('#ledger-import-templates-side-sell') === undefined
                    ? {}
                    : {
                        sideValues: {
                            ...(optionalText('#ledger-import-templates-side-buy') === undefined
                                ? {}
                                : { buy: optionalText('#ledger-import-templates-side-buy') }),
                            ...(optionalText('#ledger-import-templates-side-sell') === undefined
                                ? {}
                                : { sell: optionalText('#ledger-import-templates-side-sell') }),
                        },
                    }),
            }),
        ...(optionalText('#ledger-import-templates-quantity-column') === undefined
            ? {}
            : { quantityColumn: optionalText('#ledger-import-templates-quantity-column') }),
        ...(optionalText('#ledger-import-templates-unit-price-column') === undefined
            ? {}
            : { unitPriceColumn: optionalText('#ledger-import-templates-unit-price-column') }),
        ...(ignoredColumns.length === 0 ? {} : { ignoredColumns }),
    };
}

function render() {
    const panel = $('#ledger-import-templates');
    if (!panel) return;
    const enabled = privateWorkspace();
    $('#ledger-import-templates-demo-note').hidden = enabled;
    panel.querySelectorAll('input, textarea, select, button').forEach((control) => {
        control.disabled = !enabled;
    });
    if (!enabled) {
        $('#ledger-import-templates-error').hidden = true;
        $('#ledger-import-templates-summary').textContent = '';
        renderTemplates([]);
        return;
    }
    try {
        const templates = readStoredTemplates();
        $('#ledger-import-templates-summary').textContent =
            templates.length === 0
                ? 'No import templates are stored in this workspace yet.'
                : `${templates.length} template(s) stored.`;
        renderTemplates(templates);
        $('#ledger-import-templates-error').hidden = true;
    } catch (error) {
        $('#ledger-import-templates-error').textContent =
            'The stored import templates failed validation: ' +
            (error instanceof Error
                ? error.message
                : 'Stored import templates could not be validated.') +
            ' Nothing was changed or deleted. Restore the templates from a backup; the stored text can still be downloaded below for recovery.';
        $('#ledger-import-templates-error').hidden = false;
        $('#ledger-import-templates-summary').textContent = '';
        renderTemplates([]);
    }
    const hasStored = readStoredRaw() !== null;
    $('#ledger-import-templates-export-json').disabled = !enabled || !hasStored;
    $('#ledger-import-templates-download-raw').disabled = !enabled || !hasStored;
}

function initialize() {
    const panel = $('#ledger-import-templates');
    if (!panel) return;
    $('#ledger-import-templates-amount-source').addEventListener(
        'change',
        syncAmountSourceVisibility,
    );
    $('#ledger-import-templates-type-source').addEventListener(
        'change',
        syncTypeSourceVisibility,
    );
    syncAmountSourceVisibility();
    syncTypeSourceVisibility();
    $('#ledger-import-templates-create-form').addEventListener('submit', (event) => {
        event.preventDefault();
        try {
            if (!privateWorkspace()) {
                throw new Error(
                    'Import templates are available only in the local private workspace.',
                );
            }
            const now = new Date().toISOString();
            const editingId = $('#ledger-import-templates-editing-id').value;
            const stored = readStoredTemplates();
            const mapping = readMappingFromForm();
            const description = $('#ledger-import-templates-description').value.trim();
            const createdBy = $('#ledger-import-templates-created-by').value.trim();
            if (createdBy === '') {
                throw new Error('Enter your name in “Created by”.');
            }
            let updated;
            let statusMessage;
            if (editingId !== '') {
                const existing = stored.find((item) => item.templateId === editingId);
                if (existing === undefined) {
                    throw new Error(`No stored template has id "${editingId}".`);
                }
                assertRecordFormUnchanged(editingTemplateBaseline, existing, 'This import template');
                // Supersede: the template id and provider id cannot
                // change; everything else is replaced, with a new
                // updatedAt. Validation of the whole array refuses a
                // duplicate (providerId, mapping) pair.
                const superseded = {
                    ...existing,
                    name: $('#ledger-import-templates-name').value.trim(),
                    providerName: $('#ledger-import-templates-provider-name').value.trim(),
                    mapping,
                    updatedAt: now,
                    updatedBy: createdBy,
                };
                if (description === '') delete superseded.description;
                else superseded.description = description;
                updated = stored.map((item) => (item.templateId === editingId ? superseded : item));
                statusMessage =
                    `Template "${editingId}" superseded. Earlier imports keep referring to the template they used.`;
            } else {
                const template = {
                    templateId: $('#ledger-import-templates-template-id').value.trim(),
                    name: $('#ledger-import-templates-name').value.trim(),
                    ...(description === '' ? {} : { description }),
                    providerId: $('#ledger-import-templates-provider-id').value.trim(),
                    providerName: $('#ledger-import-templates-provider-name').value.trim(),
                    mapping,
                    createdAt: now,
                    updatedAt: now,
                    createdBy,
                };
                updated = [...stored, template];
                statusMessage = `Template "${template.templateId}" recorded.`;
            }
            saveStoredTemplates(updated);
            clearForm();
            // Status is set after dispatch: the workspace-updated
            // listener renders, and renders must not clobber it.
            announceWorkspaceUpdated(window, [STORAGE_KEY]);
            $('#ledger-import-templates-status').textContent = statusMessage;
        } catch (error) {
            showError(
                error instanceof Error ? error.message : 'The import template could not be saved.',
            );
        }
    });
    $('#ledger-import-templates-clear-form').addEventListener('click', clearForm);
    $('#ledger-import-templates-file').addEventListener('change', async (event) => {
        const file = event.currentTarget.files?.[0];
        if (!file) return;
        if (file.size > 10 * 1024 * 1024) {
            showError('Import templates JSON exceeds the 10 MiB import limit.');
            return;
        }
        try {
            $('#ledger-import-templates-json').value = await file.text();
        } catch {
            showError('The selected import templates file could not be read.');
        }
    });
    $('#ledger-import-templates-import-form').addEventListener('submit', (event) => {
        event.preventDefault();
        try {
            if (!privateWorkspace()) {
                throw new Error(
                    'Import templates are available only in the local private workspace.',
                );
            }
            const parsed = JSON.parse($('#ledger-import-templates-json').value);
            // Accept the bare item array (the stored shape) or the
            // { ledgerImportTemplates: [...] } wrapper the validator
            // takes.
            const incoming = validateLedgerImportTemplates(
                Array.isArray(parsed)
                    ? { ledgerImportTemplates: parsed }
                    : parsed,
            ).ledgerImportTemplates;
            const stored = readStoredTemplates();
            const known = new Set(stored.map((item) => item.templateId));
            const fresh = incoming.filter((item) => !known.has(item.templateId));
            saveStoredTemplates([...stored, ...fresh]);
            $('#ledger-import-templates-json').value = '';
            $('#ledger-import-templates-file').value = '';
            announceWorkspaceUpdated(window, [STORAGE_KEY]);
            $('#ledger-import-templates-status').textContent =
                fresh.length === 0
                    ? 'Every template in the pasted collection is already stored; nothing new was recorded.'
                    : `${fresh.length} new import template(s) recorded.`;
        } catch (error) {
            showError(
                error instanceof Error ? error.message : 'Import templates import failed.',
            );
        }
    });
    $('#ledger-import-templates-export-json').addEventListener('click', () => {
        try {
            if (!privateWorkspace()) return;
            const templates = readStoredTemplates();
            download(
                'pfo-ledger-import-templates.json',
                JSON.stringify(templates, null, 2) + '\n',
                'application/json;charset=utf-8',
            );
        } catch (error) {
            showError(
                error instanceof Error ? error.message : 'The import templates export failed.',
            );
        }
    });
    $('#ledger-import-templates-download-raw').addEventListener('click', () => {
        if (!privateWorkspace()) return;
        const raw = readStoredRaw();
        if (raw === null) return;
        download('pfo-ledger-import-templates.raw.json', raw, 'application/json;charset=utf-8');
    });
    onWorkspaceUpdated([STORAGE_KEY], render);
    render();
}
if (document.readyState === 'loading')
    document.addEventListener('DOMContentLoaded', initialize, { once: true });
else initialize();
