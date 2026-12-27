/**
 * Ledger import workspace (Mission 9, sequence 2b): dashboard UI
 * for the restart-safe import sessions the server persists
 * (`/api/v1/ledger/import-sessions`).
 *
 * The server is the authority for every financial decision —
 * preview, duplicate classification, partial commit, resume and
 * outcome accounting all happen in the domain models. This
 * workspace only uploads file text, renders the persisted session
 * the server returns, collects per-row approval, and renders the
 * explicit outcome report. No import rule is re-implemented here.
 *
 * Sessions survive browser restart because they live in SQLite
 * (and workspace backups); completed sessions are retained as
 * import history (no delete endpoint — history is evidence).
 * On load the workspace hydrates the localStorage session mirror
 * from the server, so a stale non-empty mirror can never win over
 * server-written sessions at workspace save. After a commit/resume
 * the transaction, outcome and session mirrors are refreshed from
 * the saved workspace payload for the same reason.
 *
 * Private-workspace only, following the account-linking pattern:
 * controls are disabled in demo mode with a clear notice, and
 * every change re-renders on `pfo:workspace-updated`.
 */
import {
    LEDGER_IMPORT_OUTCOMES_STORAGE_KEY,
    LEDGER_IMPORT_ROW_STATE_LABELS,
    LEDGER_IMPORT_SESSIONS_STORAGE_KEY,
    LEDGER_TRANSACTIONS_STORAGE_KEY,
    createLedgerImportCorrectionBinding,
    detectLedgerImportFormat,
    encodeLedgerImportWorkbookBase64,
    isStatementLedgerImportFormat,
    ledgerImportCandidateDetail,
    ledgerImportCorrectionBindingForSession,
    ledgerImportCountsLine,
    ledgerImportDisplayRowNumber,
    ledgerImportHistoryRow,
    ledgerImportMirrorAheadCount,
    ledgerImportMirrorAheadOfServer,
    ledgerImportOutcomeLines,
    ledgerImportRowCandidate,
    ledgerImportRowEligible,
    ledgerImportRowNeedsReview,
    ledgerImportStatusReport,
    ledgerImportStatusReportLines,
} from './ledger-import.js';
import { validateLedgerImportTemplates } from './ledger-import-templates.js';
import {
    RENDER_WINDOW_LIMITS, appendRenderDisclosureRow, prioritizedRenderWindow,
    renderWindow, renderWindowDisclosure,
} from './render-window.js';
import { announceWorkspaceUpdated, onWorkspaceUpdated, sharedWorkspaceSnapshot } from './workspace-snapshot.js';

const TEMPLATES_STORAGE_KEY = 'pfo-os.ledger-import-templates.v1';
const LEDGER_MIRROR_KEYS = {
    investmentAccounts: 'pfo-os.investment-accounts.v1',
    investmentInstruments: 'pfo-os.investment-instruments.v1',
    investmentTransactions: LEDGER_TRANSACTIONS_STORAGE_KEY,
};
const MAX_IMPORT_BYTES = 10 * 1024 * 1024;
const $ = (selector) => document.querySelector(selector);

let lastKnownUpdatedAt = null;
let currentSession = null;
let correctionBinding = null;
let rendering = false;

function privateWorkspace() {
    return $('#workspace-label')?.textContent.includes('PRIVATE') === true;
}

function showError(message) {
    $('#ledger-import-error').textContent = message;
    $('#ledger-import-error').hidden = false;
}

function clearError() {
    $('#ledger-import-error').hidden = true;
}

function setStatus(message) {
    $('#ledger-import-status').textContent = message;
}

function operatorName() {
    const name = $('#ledger-import-operator').value.trim();
    if (name === '') {
        throw new Error('Enter your name in "Imported / reviewed by" — every commit records who approved it.');
    }
    return name;
}

async function api(path, options = {}) {
    const response = await fetch(path, {
        headers: { Accept: 'application/json', ...(options.body ? { 'Content-Type': 'application/json' } : {}) },
        ...options,
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) {
        throw new Error(result.error || `Ledger import request failed (HTTP ${response.status}).`);
    }
    if (result.updatedAt !== undefined) {
        lastKnownUpdatedAt = result.updatedAt;
        // Preview/commit/resume advance the SQLite workspace
        // version; keep app.js's save concurrency token in sync.
        window.dispatchEvent(new CustomEvent('pfo:database-updated', {
            detail: { updatedAt: result.updatedAt },
        }));
    }
    return result;
}

/**
 * Hydrate the session mirror from the server (full records, not
 * summaries) so workspace save/export carry server truth. Best
 * effort with a named failure: the list view still renders from
 * the server response itself.
 */
async function hydrateSessionMirror(summaries) {
    const sessions = [];
    for (const summary of summaries) {
        const { session } = await api(
            `/api/v1/ledger/import-sessions/${encodeURIComponent(summary.sessionId)}`,
        );
        sessions.push(session);
    }
    localStorage.setItem(LEDGER_IMPORT_SESSIONS_STORAGE_KEY, JSON.stringify(sessions));
    return sessions;
}

/**
 * After commit/resume the server payload changed (transactions,
 * outcomes, sessions). Refresh those mirrors from the saved
 * workspace so dashboard views and the next database save start
 * from server truth instead of a stale mirror.
 */
async function refreshMirrorsFromServer() {
    const workspace = await api('/api/v1/workspace');
    const payload = workspace.payload ?? workspace;
    if (Array.isArray(payload.investmentTransactions)) {
        localStorage.setItem(
            LEDGER_TRANSACTIONS_STORAGE_KEY,
            JSON.stringify(payload.investmentTransactions),
        );
    }
    if (Array.isArray(payload.investmentLedgerImportOutcomes)) {
        localStorage.setItem(
            LEDGER_IMPORT_OUTCOMES_STORAGE_KEY,
            JSON.stringify(payload.investmentLedgerImportOutcomes),
        );
    }
    if (Array.isArray(payload.investmentLedgerImportSessions)) {
        localStorage.setItem(
            LEDGER_IMPORT_SESSIONS_STORAGE_KEY,
            JSON.stringify(payload.investmentLedgerImportSessions),
        );
    }
    if (workspace.updatedAt !== undefined) lastKnownUpdatedAt = workspace.updatedAt;
}

function readTemplates() {
    return validateLedgerImportTemplates({
        ledgerImportTemplates: sharedWorkspaceSnapshot().read(TEMPLATES_STORAGE_KEY, []),
    }).ledgerImportTemplates;
}

function fillTemplateSelect() {
    const select = $('#ledger-import-template');
    const previous = select.value;
    select.replaceChildren();
    const templates = readTemplates();
    if (templates.length === 0) {
        const option = document.createElement('option');
        option.value = '';
        option.textContent = 'No import templates yet — create one in Import templates first.';
        select.append(option);
        return;
    }
    for (const template of templates) {
        const option = document.createElement('option');
        option.value = template.templateId;
        option.textContent = `${template.name} (${template.providerName})`;
        select.append(option);
    }
    if (templates.some((template) => template.templateId === previous)) {
        select.value = previous;
    }
}

function syncFormatControls() {
    const format = $('#ledger-import-format').value;
    $('#ledger-import-template-row').hidden = !isStatementLedgerImportFormat(format);
}

/**
 * Read an import file in the transport its format needs: workbooks
 * (.xlsx) as canonical base64 of the exact bytes (the server decodes
 * strictly and the models SheetJS reader parses them — the browser
 * never interprets spreadsheet cells), every other format as text.
 * The 10 MiB cap is checked on the file itself before reading.
 */
async function readImportFileContent(file, format) {
    if (file.size > MAX_IMPORT_BYTES) {
        throw new Error(`"${file.name}" exceeds the 10 MiB ledger import limit. No data was changed.`);
    }
    if (format === 'statement-xlsx') {
        return encodeLedgerImportWorkbookBase64(new Uint8Array(await file.arrayBuffer()));
    }
    return file.text();
}

function selectedTemplateMapping() {
    const templateId = $('#ledger-import-template').value;
    const template = readTemplates().find((item) => item.templateId === templateId);
    if (template === undefined) {
        throw new Error('Statement imports need an import template — create one in Import templates first, then select it here.');
    }
    return { templateId, mapping: template.mapping };
}

function renderHistory(summaries) {
    const body = $('#ledger-import-history-rows');
    body.replaceChildren();
    $('#ledger-import-history-empty').hidden = summaries.length > 0;
    // Display window only (Wave J1): resumable sessions render
    // first so a cap can never hide work still to commit; the
    // summary/status counts below always cover every session.
    const historyWindow = prioritizedRenderWindow(
        summaries, RENDER_WINDOW_LIMITS.rows, (summary) => summary.resumable);
    for (const summary of historyWindow.visible) {
        const history = ledgerImportHistoryRow(summary);
        const row = document.createElement('tr');
        for (const value of [
            history.sourceName,
            history.format,
            history.status,
            history.createdAt.slice(0, 19).replace('T', ' '),
            history.updatedAt.slice(0, 19).replace('T', ' '),
            String(history.totalRows),
            String(history.committedRows),
            String(history.rejectedRows),
            String(history.duplicateRows),
            history.resumable
                ? `Yes — ${history.remainingEligibleCount} row(s) remaining`
                : 'No',
        ]) {
            const cell = document.createElement('td');
            cell.textContent = value;
            row.append(cell);
        }
        const actions = document.createElement('td');
        const inspect = document.createElement('button');
        inspect.type = 'button';
        inspect.className = 'button button-secondary button-small';
        inspect.textContent = 'Inspect';
        inspect.setAttribute(
            'aria-label',
            `Inspect import session for ${history.sourceName} (${history.format})`,
        );
        inspect.dataset.ledgerImportInspect = history.sessionId;
        inspect.addEventListener('click', () => {
            loadSession(history.sessionId).catch((error) => showError(
                error instanceof Error ? error.message : 'The import session could not be loaded.',
            ));
        });
        actions.append(inspect);
        row.append(actions);
        body.append(row);
    }
    appendRenderDisclosureRow(document, body, 11, renderWindowDisclosure(
        historyWindow, 'import sessions', 'further',
        historyWindow.omittedPriority + ' of the omitted session(s) are resumable; '
        + 'resumable sessions render first, and the counts below include every session. '
        + 'No session was deleted.'));
    const resumable = summaries.filter((summary) => summary.resumable).length;
    $('#ledger-import-summary').textContent = summaries.length === 0
        ? 'No ledger import sessions yet. Upload a CSV, JSON, statement CSV or statement spreadsheet (.xlsx) file above to preview it; nothing is committed until you approve rows.'
        : `${summaries.length} import session(s) recorded · ${resumable} resumable. Completed sessions are retained as history.`;
    const statusReport = $('#ledger-import-status-report-lines');
    statusReport.replaceChildren();
    for (const line of ledgerImportStatusReportLines(ledgerImportStatusReport(summaries))) {
        const item = document.createElement('li');
        item.textContent = line;
        statusReport.append(item);
    }
}

function renderSessionDetail() {
    const detail = $('#ledger-import-detail');
    if (currentSession === null) {
        detail.hidden = true;
        return;
    }
    detail.hidden = false;
    const session = currentSession;
    // Inspecting a session surfaces its format (and, for statement
    // sessions, the template picker resume/correction re-preview
    // need) instead of leaving a stale format selected above.
    if ($('#ledger-import-format').value !== session.format) {
        $('#ledger-import-format').value = session.format;
        syncFormatControls();
    }
    $('#ledger-import-detail-summary').textContent =
        `${session.sourceName} · ${session.format} · ${session.status} · `
        + `started ${session.createdAt.slice(0, 19).replace('T', ' ')} · `
        + ledgerImportCountsLine(session.counts);
    const body = $('#ledger-import-rows');
    body.replaceChildren();
    // Display window only (Wave J1): rows still needing a decision
    // (eligible, suspected-duplicate review, invalid) render first
    // in source order. Approval is collected from rendered
    // checkboxes, so unrendered rows are never approved by a
    // commit click — they stay eligible and the next batch renders
    // after this one commits. Counts above cover every row.
    const rowWindow = prioritizedRenderWindow(
        session.rows, RENDER_WINDOW_LIMITS.rows,
        (row) => ledgerImportRowEligible(row) || ledgerImportRowNeedsReview(row)
            || row.state === 'invalid' || row.state === 'skipped-invalid');
    for (const row of rowWindow.visible) {
        const tr = document.createElement('tr');
        const approveCell = document.createElement('td');
        if (ledgerImportRowEligible(row)) {
            const checkbox = document.createElement('input');
            checkbox.type = 'checkbox';
            checkbox.className = 'ledger-import-approve';
            checkbox.dataset.rowIndex = String(row.index);
            checkbox.checked = row.state === 'valid' || row.state === 'skipped-not-approved';
            checkbox.setAttribute(
                'aria-label',
                `Approve source row ${ledgerImportDisplayRowNumber(session.format, row.index)} for commit`,
            );
            approveCell.append(checkbox);
        } else {
            approveCell.textContent = '—';
        }
        tr.append(approveCell);
        const candidate = ledgerImportRowCandidate(session, row);
        for (const value of [
            String(ledgerImportDisplayRowNumber(session.format, row.index)),
            LEDGER_IMPORT_ROW_STATE_LABELS[row.state] ?? row.state,
            ledgerImportCandidateDetail(candidate),
            row.reason,
            row.transactionId ?? '—',
        ]) {
            const cell = document.createElement('td');
            cell.textContent = value;
            tr.append(cell);
        }
        body.append(tr);
    }
    appendRenderDisclosureRow(document, body, 6, renderWindowDisclosure(
        rowWindow, 'import rows', 'further',
        rowWindow.omittedPriority + ' of the omitted row(s) still need a decision '
        + '(eligible, suspected-duplicate or invalid). Commit approves only the '
        + 'rendered checked rows; unrendered eligible rows are not approved, stay '
        + 'eligible, and render as the next batch after committing. Session counts '
        + 'above include every row.'));
    const hasEligible = session.rows.some(ledgerImportRowEligible);
    const hasReview = session.rows.some(ledgerImportRowNeedsReview);
    $('#ledger-import-commit').disabled = !hasEligible;
    $('#ledger-import-resume').disabled = !hasEligible;
    $('#ledger-import-allow-suspected-row').hidden = !hasReview;
    const hasInvalid = session.rows.some(
        (row) => row.state === 'invalid' || row.state === 'skipped-invalid',
    );
    $('#ledger-import-correction').hidden = !hasInvalid;
    // Session-bound editor: content is shown only for the session it
    // was previewed/loaded for. Inspecting another session clears
    // the editor instead of presenting a stale file under this
    // session's name; the restart path is loading the original file
    // into the bound editor above.
    const binding = ledgerImportCorrectionBindingForSession(correctionBinding, session);
    const correctionText = $('#ledger-import-correction-text');
    const isWorkbook = session.format === 'statement-xlsx';
    // A workbook is binary: it is corrected in a spreadsheet and the
    // corrected file (same filename) is loaded here — its bytes are
    // never shown or edited as text in the browser.
    $('#ledger-import-correction-text-row').hidden = isWorkbook;
    correctionText.value = binding === null || isWorkbook ? '' : binding.content;
    correctionText.disabled = binding === null || isWorkbook;
    $('#ledger-import-repreview').disabled = binding === null;
    $('#ledger-import-correction-bound').textContent = binding === null
        ? `No file content is loaded for "${session.sourceName}" in this browser session. Load the ${isWorkbook ? 'corrected workbook (same filename)' : 'original file'} above to correct its rejected rows; content from another session is never reused here.`
        : isWorkbook
            ? `Workbook bound to "${binding.sourceName}" (${binding.format}) for this session only. Re-preview reads its first sheet again on the server; the original session stays in history unchanged.`
            : `Editing content bound to "${binding.sourceName}" (${binding.format}) for this session only.`;
}

function renderOutcome(report, session) {
    const section = $('#ledger-import-outcome');
    section.hidden = false;
    const list = $('#ledger-import-outcome-lines');
    list.replaceChildren();
    for (const line of ledgerImportOutcomeLines(report)) {
        const item = document.createElement('li');
        item.textContent = line;
        list.append(item);
    }
    const rows = $('#ledger-import-outcome-rows');
    rows.replaceChildren();
    // Display window only (Wave J1); outcome lines above cover
    // every row. The preview-index lookup is a Map built once —
    // a per-row find made a 100k-row outcome quadratic.
    const outcomeWindow = renderWindow(report.rows, RENDER_WINDOW_LIMITS.rows, 'earliest');
    const sourceRowByPreviewIndex = new Map(
        (session?.rows ?? []).map((item) => [item.previewIndex, item]));
    for (const row of outcomeWindow.visible) {
        const tr = document.createElement('tr');
        // Outcome rows are preview-indexed; show the source file row
        // (statement mapping-error rows shift the two apart).
        const sourceRow = sourceRowByPreviewIndex.get(row.index);
        const displayRow = ledgerImportDisplayRowNumber(
            session?.format ?? report.format,
            sourceRow === undefined ? row.index : sourceRow.index,
        );
        for (const value of [
            String(displayRow),
            LEDGER_IMPORT_ROW_STATE_LABELS[row.outcome] ?? row.outcome,
            row.reason,
            row.transactionId ?? '—',
        ]) {
            const cell = document.createElement('td');
            cell.textContent = value;
            tr.append(cell);
        }
        rows.append(tr);
    }
    appendRenderDisclosureRow(document, rows, 4, renderWindowDisclosure(
        outcomeWindow, 'outcome rows', 'further',
        'The outcome summary above includes every row; no outcome was changed.'));
}

async function loadSession(sessionId) {
    clearError();
    const { session } = await api(
        `/api/v1/ledger/import-sessions/${encodeURIComponent(sessionId)}`,
    );
    currentSession = session;
    renderSessionDetail();
    setStatus(
        `Import session for "${session.sourceName}" loaded (${session.status}). `
        + (session.counts.remainingEligibleCount > 0
            ? `${session.counts.remainingEligibleCount} row(s) can still be committed — approve rows below, then commit or resume. `
              + 'The stored preview is the commit authority; re-uploading the original file is optional and checksum-bound.'
            : 'No rows remain eligible; this session is retained as history.'),
    );
}

async function refresh() {
    if (!privateWorkspace()) return;
    const { sessions } = await api('/api/v1/ledger/import-sessions');
    renderHistory(sessions);
    try {
        await hydrateSessionMirror(sessions);
    } catch (error) {
        showError(
            'Import sessions loaded, but the local mirror could not be refreshed from the server: '
            + (error instanceof Error ? error.message : String(error))
            + ' Do not save the workspace to SQLite until this succeeds.',
        );
    }
    if (currentSession !== null) {
        const stillThere = sessions.some(
            (summary) => summary.sessionId === currentSession.sessionId,
        );
        if (stillThere) {
            const { session } = await api(
                `/api/v1/ledger/import-sessions/${encodeURIComponent(currentSession.sessionId)}`,
            );
            currentSession = session;
        } else {
            currentSession = null;
        }
        renderSessionDetail();
    }
}

async function render() {
    const panel = $('#ledger-import');
    if (!panel || rendering) return;
    rendering = true;
    try {
        const enabled = privateWorkspace();
        $('#ledger-import-demo-note').hidden = enabled;
        panel.querySelectorAll('input, textarea, select, button').forEach((control) => {
            control.disabled = !enabled;
        });
        if (!enabled) {
            clearError();
            $('#ledger-import-summary').textContent = '';
            renderHistory([]);
            currentSession = null;
            renderSessionDetail();
            return;
        }
        fillTemplateSelect();
        syncFormatControls();
        await refresh();
    } catch (error) {
        showError(
            'Ledger import sessions could not be loaded: '
            + (error instanceof Error ? error.message : String(error))
            + ' Nothing was changed. If no workspace has been saved to SQLite yet, save it first from the overview.',
        );
    } finally {
        rendering = false;
    }
}

function approvedRowIndexes() {
    return [...document.querySelectorAll('.ledger-import-approve:checked')]
        .map((checkbox) => Number(checkbox.dataset.rowIndex));
}

function commitOptions() {
    const options = {
        committedBy: operatorName(),
        approvedRowIndexes: approvedRowIndexes(),
    };
    if ($('#ledger-import-allow-suspected').checked) {
        options.allowSuspectedDuplicates = true;
        options.reviewedBy = operatorName();
    }
    return options;
}

/**
 * Fail closed when the browser ledger mirror is ahead of the
 * server workspace payload. Preview/commit classify duplicates
 * against the payload ledger only; unsaved mirror transactions
 * would make duplicates of them look valid, and refreshing the
 * mirrors after commit would drop them. The fix is one explicit
 * workspace save, never a silent guess.
 */
async function assertMirrorSavedToServer() {
    const mirror = {};
    for (const [collection, key] of Object.entries(LEDGER_MIRROR_KEYS)) {
        mirror[collection] = sharedWorkspaceSnapshot().read(key, []);
    }
    const response = await fetch('/api/v1/workspace', {
        headers: { Accept: 'application/json' },
    });
    let payload = {};
    if (response.ok) {
        const workspace = await response.json().catch(() => ({}));
        payload = workspace.payload ?? workspace;
        if (workspace.updatedAt !== undefined) {
            lastKnownUpdatedAt = workspace.updatedAt;
        }
    } else if (response.status !== 404) {
        throw new Error(
            `The saved workspace could not be read (HTTP ${response.status}). `
            + 'Nothing was previewed or committed.',
        );
    }
    const missing = ledgerImportMirrorAheadOfServer(mirror, payload);
    const count = ledgerImportMirrorAheadCount(missing);
    if (count > 0) {
        throw new Error(
            `This browser ledger has ${count} account/instrument/transaction `
            + 'record(s) that are not saved to SQLite yet. Import preview and '
            + 'commit classify duplicates against the saved ledger only, so '
            + 'continuing could accept duplicates of unsaved transactions. '
            + 'Save the private workspace to SQLite first (overview → '
            + '"Save private workspace to SQLite"), then preview again. '
            + 'Nothing was previewed or committed.',
        );
    }
}

async function previewContent({ sourceName, format, content, mapping, templateId }) {
    await assertMirrorSavedToServer();
    const body = {
        sessionId: crypto.randomUUID(),
        sourceName,
        format,
        content,
        expectedUpdatedAt: lastKnownUpdatedAt,
        ...(mapping === undefined ? {} : { mapping }),
    };
    const saved = await api('/api/v1/ledger/import-sessions/preview', {
        method: 'POST',
        body: JSON.stringify(body),
    });
    currentSession = saved.session;
    correctionBinding = createLedgerImportCorrectionBinding(saved.session, content, templateId);
    renderSessionDetail();
    await refresh();
    renderSessionDetail();
    setStatus(
        `Preview saved as an import session for "${sourceName}" (${format}). `
        + `${ledgerImportCountsLine(saved.session.counts)}. Nothing has been committed — `
        + 'approve the rows to commit, then use Commit approved rows. '
        + 'The session survives closing the browser.',
    );
}

function initialize() {
    const panel = $('#ledger-import');
    if (!panel) return;
    $('#ledger-import-format').addEventListener('change', syncFormatControls);
    $('#ledger-import-file').addEventListener('change', async (event) => {
        const file = event.currentTarget.files?.[0];
        if (!file) return;
        try {
            if (file.size > MAX_IMPORT_BYTES) {
                throw new Error(`"${file.name}" exceeds the 10 MiB ledger import limit. No data was changed.`);
            }
            // A workbook is binary: identify it by name only and
            // never decode its bytes as text in the browser.
            const content = file.name.toLowerCase().endsWith('.xlsx')
                ? ''
                : await file.text();
            const detected = detectLedgerImportFormat(file.name, content);
            if (detected !== null) {
                $('#ledger-import-format').value = detected;
                syncFormatControls();
                setStatus(
                    `Selected "${file.name}" — identified as ${detected}. `
                    + 'Check the format (and template for statement files), then preview.'
                    + (detected === 'statement-xlsx'
                        ? ' The first sheet is read, with the header in row 1; Excel date cells '
                            + 'are read as their calendar date (yyyy-mm-dd), so the template date '
                            + 'format must be yyyy-mm-dd for date cells.'
                        : ''),
                );
            } else {
                setStatus(
                    `Selected "${file.name}" — format not recognised from the name or header. `
                    + 'Choose the format explicitly, then preview. Nothing is guessed.',
                );
            }
        } catch (error) {
            showError(error instanceof Error ? error.message : 'The selected file could not be read.');
        }
    });
    $('#ledger-import-preview-form').addEventListener('submit', async (event) => {
        event.preventDefault();
        try {
            if (!privateWorkspace()) {
                throw new Error('Ledger import is available only in the local private workspace.');
            }
            clearError();
            const file = $('#ledger-import-file').files?.[0];
            if (!file) throw new Error('Select a CSV, JSON, statement CSV or statement spreadsheet (.xlsx) file to preview.');
            const format = $('#ledger-import-format').value;
            if (file.name.toLowerCase().endsWith('.xlsx') && format !== 'statement-xlsx') {
                throw new Error(`"${file.name}" is a spreadsheet workbook — choose format "Broker statement spreadsheet (.xlsx, template mapping)" so it is parsed as a workbook, not as text. Nothing was previewed.`);
            }
            const content = await readImportFileContent(file, format);
            let mapping;
            let templateId;
            if (isStatementLedgerImportFormat(format)) {
                ({ templateId, mapping } = selectedTemplateMapping());
            }
            await previewContent({ sourceName: file.name, format, content, mapping, templateId });
        } catch (error) {
            showError(error instanceof Error ? error.message : 'The import preview failed.');
        }
    });
    $('#ledger-import-select-valid').addEventListener('click', () => {
        const rowByIndex = new Map(
            (currentSession?.rows ?? []).map((item) => [item.index, item]));
        document.querySelectorAll('.ledger-import-approve').forEach((checkbox) => {
            const row = rowByIndex.get(Number(checkbox.dataset.rowIndex));
            checkbox.checked = row !== undefined
                && (row.state === 'valid' || row.state === 'skipped-not-approved');
        });
    });
    const commit = async (action) => {
        try {
            if (!privateWorkspace()) {
                throw new Error('Ledger import is available only in the local private workspace.');
            }
            if (currentSession === null) throw new Error('Preview or inspect an import session first.');
            clearError();
            await assertMirrorSavedToServer();
            const options = commitOptions();
            if (options.approvedRowIndexes.length === 0) {
                throw new Error('Approve at least one row before committing. Invalid and duplicate rows can never be approved.');
            }
            const body = { ...options, expectedUpdatedAt: lastKnownUpdatedAt };
            if (action === 'resume') {
                const reupload = $('#ledger-import-reupload').files?.[0];
                if (reupload) {
                    body.content = await readImportFileContent(reupload, currentSession.format);
                    body.format = currentSession.format;
                    if (isStatementLedgerImportFormat(currentSession.format)) {
                        // Re-previewing the re-upload needs the same
                        // template mapping the session was created
                        // with; without it the checksum bind cannot
                        // run and the resume fails closed.
                        body.mapping = selectedTemplateMapping().mapping;
                    }
                }
            }
            const saved = await api(
                `/api/v1/ledger/import-sessions/${encodeURIComponent(currentSession.sessionId)}/${action}`,
                { method: 'POST', body: JSON.stringify(body) },
            );
            currentSession = saved.session;
            renderOutcome(saved.report, saved.session);
            await refreshMirrorsFromServer();
            await refresh();
            renderSessionDetail();
            announceWorkspaceUpdated(window, [LEDGER_TRANSACTIONS_STORAGE_KEY, LEDGER_IMPORT_OUTCOMES_STORAGE_KEY, LEDGER_IMPORT_SESSIONS_STORAGE_KEY]);
            setStatus(
                `${action === 'commit' ? 'Commit' : 'Resume'} complete for "${saved.session.sourceName}": `
                + `${saved.report.committedCount} committed, ${saved.report.alreadyCommittedCount} already committed, `
                + `${saved.session.counts.remainingEligibleCount} row(s) remaining eligible. `
                + 'Repeating this is safe — committed rows are reported, never duplicated.',
            );
        } catch (error) {
            showError(error instanceof Error ? error.message : 'The import commit failed.');
        }
    };
    $('#ledger-import-commit').addEventListener('click', () => commit('commit'));
    $('#ledger-import-resume').addEventListener('click', () => commit('resume'));
    // Restart correction path: a session inspected from history (or
    // after a browser restart) has no in-memory file content. Loading
    // the original file binds it to exactly this session; a file with
    // a different name is refused so provenance is never relabelled.
    $('#ledger-import-correction-file').addEventListener('change', async (event) => {
        const file = event.currentTarget.files?.[0];
        try {
            if (!privateWorkspace()) {
                throw new Error('Ledger import is available only in the local private workspace.');
            }
            if (currentSession === null) throw new Error('Inspect an import session first.');
            if (!file) return;
            if (file.name !== currentSession.sourceName) {
                throw new Error(
                    `"${file.name}" is not this session's source file ("${currentSession.sourceName}"). `
                    + 'Load the original file to correct this session, or preview a different file as a new import. Nothing was loaded.',
                );
            }
            const content = await readImportFileContent(file, currentSession.format);
            correctionBinding = createLedgerImportCorrectionBinding(currentSession, content);
            clearError();
            renderSessionDetail();
            setStatus(
                currentSession.format === 'statement-xlsx'
                    ? `Workbook "${file.name}" loaded for this session. `
                        + 'Re-preview it below; the original session stays in history unchanged.'
                    : `Original file "${file.name}" loaded for this session. `
                        + 'Edit the rejected rows below, then re-preview; the original session stays in history unchanged.',
            );
        } catch (error) {
            showError(error instanceof Error ? error.message : 'The original file could not be loaded.');
        } finally {
            event.currentTarget.value = '';
        }
    });
    $('#ledger-import-correction-text').addEventListener('input', (event) => {
        const binding = ledgerImportCorrectionBindingForSession(correctionBinding, currentSession);
        if (binding !== null) {
            correctionBinding = createLedgerImportCorrectionBinding(
                currentSession,
                event.currentTarget.value,
                binding.templateId,
            );
        }
    });
    $('#ledger-import-repreview').addEventListener('click', async () => {
        try {
            if (!privateWorkspace()) {
                throw new Error('Ledger import is available only in the local private workspace.');
            }
            if (currentSession === null) throw new Error('Preview or inspect an import session first.');
            clearError();
            const binding = ledgerImportCorrectionBindingForSession(correctionBinding, currentSession);
            if (binding === null) {
                throw new Error(
                    `No file content is bound to this session ("${currentSession.sourceName}"). `
                    + 'Load the original file in the correction editor first; content from another session is never re-previewed under this one.',
                );
            }
            // Workbook content is the bound base64 bytes; text
            // formats use the edited editor content.
            const content = binding.format === 'statement-xlsx'
                ? binding.content
                : $('#ledger-import-correction-text').value;
            if (content.trim() === '') throw new Error('The corrected file content is empty.');
            let mapping;
            let templateId;
            if (isStatementLedgerImportFormat(binding.format)) {
                templateId = $('#ledger-import-template').value;
                if (binding.templateId !== undefined && templateId !== binding.templateId) {
                    throw new Error(
                        'The selected import template differs from the template this session was previewed with. '
                        + 'Select the original template before re-previewing, so corrected rows are mapped the same way.',
                    );
                }
                const template = readTemplates().find((item) => item.templateId === templateId);
                if (template === undefined) {
                    throw new Error('Re-previewing a statement import needs its import template selected above.');
                }
                mapping = template.mapping;
            }
            const previousSource = binding.sourceName;
            await previewContent({
                sourceName: previousSource,
                format: binding.format,
                content,
                mapping,
                templateId,
            });
            setStatus(
                `Corrected content re-previewed as a new session for "${previousSource}". `
                + 'The original session is retained in history unchanged; approve rows in the new preview to commit them.',
            );
        } catch (error) {
            showError(error instanceof Error ? error.message : 'The corrected preview failed.');
        }
    });
    $('#ledger-import-refresh').addEventListener('click', () => {
        render().catch((error) => showError(
            error instanceof Error ? error.message : 'Import sessions could not be refreshed.',
        ));
    });
    onWorkspaceUpdated([
        TEMPLATES_STORAGE_KEY, LEDGER_TRANSACTIONS_STORAGE_KEY,
        LEDGER_IMPORT_OUTCOMES_STORAGE_KEY, LEDGER_IMPORT_SESSIONS_STORAGE_KEY,
    ], render);
    render();
}
if (document.readyState === 'loading')
    document.addEventListener('DOMContentLoaded', initialize, { once: true });
else initialize();
