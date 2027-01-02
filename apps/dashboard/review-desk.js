import {
    automationJobLine, automationRunLine, automationTimerLines, deadLetterLine,
} from './review-desk-automation.js';

const byId = id => document.getElementById(id);
const result = byId('review-result');
let revision = 0;

async function api(path, body) {
    const response = await fetch('/api/v1/' + path, {
        cache: 'no-store',
        ...(body === undefined ? {} : {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
        }),
    });
    if (response.status === 401) throw new Error('Sign in under Local database to continue.');
    if (response.status === 403) throw new Error('Access denied. Check the local operator permissions.');
    const value = await response.json();
    if (!response.ok) throw new Error(value.error?.message || value.error || 'Local request failed.');
    return value;
}

function line(parent, text, action, handler) {
    const row = document.createElement('p');
    row.textContent = text + ' ';
    if (handler) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'button button-secondary button-small';
        button.textContent = action;
        button.addEventListener('click', handler);
        row.append(button);
    }
    parent.append(row);
}

async function show(load) {
    const request = ++revision;
    result.textContent = 'Loading local records...';
    const content = document.createDocumentFragment();
    try {
        await load(content);
        if (request === revision) result.replaceChildren(content);
    } catch (error) {
        if (request === revision) result.textContent = error.message;
    }
}

byId('review-committee').onclick = () => show(async parent => {
    const { roles } = await api('investment-committee/roles');
    line(parent, 'Committee roles: ' + roles.map(item => item.role).join(', '));
    const { runs } = await api('investment-committee/runs');
    if (!runs.length) line(parent, 'No committee runs recorded.');
    for (const run of runs) {
        line(parent, run.runId, 'Review tasks', () => show(async detail => {
            const history = await api('investment-committee/runs/' + encodeURIComponent(run.runId) + '/history');
            const record = await api('investment-committee/runs/' + encodeURIComponent(run.runId));
            line(detail, 'Committee run ' + run.runId);
            decision(detail, record.run);
            if (!history.tasks.length) line(detail, 'No tasks recorded.');
            for (const task of history.tasks) line(detail, [task.roleId || task.taskId || task.id, task.state].filter(Boolean).join(' / '));
        }));
    }
});

async function jobs(parent) {
    const [jobsState, runsState, timerState, deadLetterState] = await Promise.all([
        api('automation/jobs'), api('automation/runs'),
        api('automation/timer'), api('automation/dead-letter'),
    ]);
    // Guard every scalar/array before use: a malformed surface
    // renders as not recorded / cannot compute, never "undefined".
    const entries = Array.isArray(jobsState?.jobs) ? jobsState.jobs : [];
    const runs = Array.isArray(runsState?.runs) ? runsState.runs : [];
    const deadLetter = Array.isArray(deadLetterState?.runs) ? deadLetterState.runs : [];
    // N8 review desk (D-N8 A): ages only — no freshness verdict or
    // invented threshold — plus pause/resume and manual tick over
    // the existing WP30-17B routes. No new serve route: last/next/
    // missed/refused/pause state, dead-letter and job pause/resume
    // are all readable/actionable through existing surfaces.
    const now = new Date().toISOString();
    const timer = timerState?.timer;
    if (!timer || typeof timer !== 'object') {
        const startError = typeof timerState?.timerStartError === 'string'
            && timerState.timerStartError.trim() ? timerState.timerStartError : null;
        line(parent, 'Automation timer: cannot compute — timer status unavailable'
            + (startError ? ' (' + startError + ')' : '') + '.');
    } else {
        for (const text of automationTimerLines(timer, now)) line(parent, text);
        if (timer.state === 'running') {
            line(parent, 'Owner timer control.', 'Pause timer', () => show(async detail => {
                await api('automation/timer/pause', {});
                line(detail, 'Timer paused. The pause persists across restart.');
                await jobs(detail);
            }));
        } else if (timer.state === 'paused') {
            line(parent, 'Owner timer control.', 'Resume timer', () => show(async detail => {
                await api('automation/timer/resume', {});
                line(detail, 'Timer resumed. First tick 1h after resume; no catch-up burst.');
                await jobs(detail);
            }));
        }
    }
    // Manual tick is retained independently of timer state (incl.
    // paused/unavailable) through the same serialisation guard.
    line(parent, 'Manual tick runs due jobs now through the same guard.', 'Run manual tick now',
        () => show(async detail => {
            const { tick } = await api('automation/tick', {});
            const count = value => (Array.isArray(value) ? value.length : 'unknown');
            line(detail, 'Manual tick complete: ' + count(tick?.executedRunIds) + ' executed, '
                + count(tick?.skippedRunIds) + ' skipped.');
            await jobs(detail);
        }));
    if (!deadLetter.length) line(parent, 'Dead-letter runs: none.');
    for (const run of deadLetter) line(parent, deadLetterLine(run, now));
    if (!entries.length) line(parent, 'No automation jobs configured.');
    for (const entry of entries) {
        const label = automationJobLine(entry, now);
        const jobId = typeof entry?.definition?.jobId === 'string'
            && entry.definition.jobId.trim() ? entry.definition.jobId : null;
        if (jobId && entry.status === 'active') {
            line(parent, label, 'Pause job', () => show(async detail => {
                await api('automation/jobs/' + encodeURIComponent(jobId) + '/pause', {});
                line(detail, 'Paused ' + jobId);
                await jobs(detail);
            }));
        } else if (jobId && entry.status === 'paused') {
            line(parent, label, 'Resume job', () => show(async detail => {
                await api('automation/jobs/' + encodeURIComponent(jobId) + '/resume', {});
                line(detail, 'Resumed ' + jobId);
                await jobs(detail);
            }));
        } else {
            line(parent, label);
        }
        const jobRuns = jobId ? runs.filter(r => r?.jobId === jobId) : [];
        if (!jobRuns.length) {
            line(parent, 'No runs recorded for ' + (jobId ?? 'job not recorded')
                + ' — last-run age unknown, not zero.');
        }
        for (const run of jobRuns) line(parent, automationRunLine(run, now));
    }
}
byId('review-jobs').onclick = () => show(jobs);

function editor(parent, entry, archive) {
    const previous = entry.thesisRevisions.at(-1)?.thesis;
    const panel = document.createElement('details');
    const title = document.createElement('summary');
    title.textContent = archive ? 'Archive entry' : previous ? 'Revise thesis' : 'Create thesis';
    const node = document.createElement('form');
    node.className = 'backtesting-controls';
    function field(label, value = '', multiline = false) {
        const wrapper = document.createElement('label');
        wrapper.textContent = label;
        const input = document.createElement(multiline ? 'textarea' : 'input');
        input.required = true;
        input.value = value;
        wrapper.append(input);
        node.append(wrapper);
        return input;
    }
    const author = archive ? null : field('Recorded by');
    const assumptions = archive ? null : field('Assumptions (one per line, unverified)',
        previous?.assumptions.join('\n'), true);
    const note = field(archive ? 'Archive reason' : 'Change note');
    const button = document.createElement('button');
    button.className = 'button button-secondary';
    button.textContent = archive ? 'Confirm archive' : 'Save revision';
    const status = document.createElement('p');
    status.setAttribute('role', 'status');
    node.append(button, status);
    panel.append(title, node);
    parent.append(panel);
    node.onsubmit = async event => {
        event.preventDefault();
        if (button.disabled) return;
        button.disabled = true;
        status.textContent = 'Saving...';
        try {
            const values = assumptions?.value.split('\n').map(item => item.trim()).filter(Boolean);
            if (!note.value.trim() || (!archive && (!author.value.trim() || !values.length))) {
                throw new Error('Complete all fields.');
            }
            const now = new Date().toISOString();
            const body = archive ? { archivedAt: now, archiveReason: note.value.trim() } : {
                recordedAt: now, recordedBy: author.value.trim(), changeNote: note.value.trim(),
                thesis: {
                    subjectName: entry.name, asOf: now, assumptions: values,
                    strengths: previous?.strengths ?? [], risks: previous?.risks ?? [],
                    openQuestions: previous?.openQuestions ?? [], missingInformation: previous?.missingInformation ?? [],
                },
            };
            await api('research/watchlist/entries/' + encodeURIComponent(entry.id) +
                (archive ? '/archive' : '/thesis-revisions'), body);
            await show(watch);
        } catch (error) {
            status.textContent = error.message;
            button.disabled = false;
        }
    };
}

async function watch(parent) {
    const { watchlist } = await api('research/watchlist');
    if (!watchlist.entries.length) line(parent, 'Watchlist is empty.');
    for (const entry of watchlist.entries) {
        line(parent, [entry.name, entry.instrumentId, entry.reason.statement, entry.nextReviewAt ? 'Review ' + entry.nextReviewAt : 'No review date'].join(' / '));
        for (const revision of entry.thesisRevisions) {
            line(parent, [revision.recordedAt, revision.recordedBy, revision.changeNote,
                revision.thesis.evidenceStrength, ...revision.thesis.assumptions].join(' / '));
        }
        if (entry.status === 'active') {
            editor(parent, entry, false);
            editor(parent, entry, true);
        } else {
            line(parent, 'Archived / ' + entry.archiveReason);
        }
    }
}
byId('review-watch').onclick = () => show(watch);

function form(id, submit) {
    const node = byId(id);
    const status = node.querySelector('[role=status]');
    node.addEventListener('submit', async event => {
        event.preventDefault();
        const button = node.querySelector('button');
        if (button.disabled) return;
        button.disabled = true;
        status.textContent = 'Checking...';
        try {
            status.textContent = await submit(Object.fromEntries(new FormData(node)), node);
        } catch (error) {
            status.textContent = error.message;
        } finally {
            button.disabled = false;
        }
    });
}

form('review-add', async (fields, node) => {
    const addedAt = new Date().toISOString();
    const addedBy = fields.author.trim();
    await api('research/watchlist/entries', {
        id: crypto.randomUUID(), instrumentId: fields.instrument.trim(), name: fields.company.trim(),
        addedAt, addedBy, nextReviewAt: new Date(fields.review).toISOString(),
        reason: { statement: fields.reason.trim(), evidenceIds: [],
            attribution: { kind: 'user-assumption', sourceName: addedBy, sourceDate: addedAt.slice(0, 10) } },
    });
    node.reset();
    await show(watch);
    return 'Watchlist entry saved.';
});

async function readJson(file) {
    if (file.size > 1048576) throw new Error('Choose a file of at most 1 MiB.');
    return JSON.parse(await file.text());
}

form('review-source', async ({ assessment }) => {
    const input = await readJson(assessment);
    const { provenanceAssessment } = await api('research/provenance-assessment', input);
    if (!provenanceAssessment.documents.length) return 'No documents to assess.';
    return provenanceAssessment.documents.map(item => {
        const source = input.documents.find(d => d.id === item.documentId);
        return [item.sourceLabel || source?.sourceLabel || item.documentId, item.publishedAt || source?.publishedAt, item.freshness,
            item.instrumentIds.join(', ') || 'No instrument match'].filter(Boolean).join(' / ');
    }).join(' | ');
});

form('paper-guide-form', async ({ configurationFile, account, capital }) => {
    const request = await readJson(configurationFile);
    const paise = Number(capital);
    if (!Number.isSafeInteger(paise) || paise <= 0 || !account.trim()) throw new Error('Check the account ID and positive whole paise.');
    if (request.configuration?.currency !== 'INR' || !request.datasetSelections?.length ||
        !request.decisionTimes?.length || !request.executionAssumptions || !request.taxConfiguration ||
        !request.universe || !request.calendar) throw new Error('Provide a complete reviewed INR paper configuration.');
    request.paperAccountId = account.trim();
    request.initialCapitalMinorUnits = paise;
    request.configuration.initialCapital = { currency: 'INR', amount: paise / 100 };
    byId('paper-portfolio-create-request').value = JSON.stringify(request, null, 2);
    return 'Prepared ' + request.paperAccountId + '. Review dataset versions, costs, tax and risk limits below before submitting.';
});

function decision(parent, run) {
    line(parent, run.status);
    if (!run.decision) return;
    line(parent, run.decision.recommendation + ' / advisory only, owner approval required');
    for (const [label, values] of [
        ['Rationale', run.decision.rationale], ['Conditions', run.decision.conditions],
        ['Dissent', run.decision.dissentingRoles], ['Missing', run.decision.missingData],
        ['Assumptions', run.decision.assumptionsUsed], ['Evidence', run.decision.evidenceRefs],
    ]) {
        if (values.length) line(parent, label + ': ' + values.join(' / '));
    }
}

form('review-brief', async ({ run: runId, brief }) => {
    const { run } = await api('investment-committee/runs', { runId, brief: await readJson(brief) });
    await show(parent => decision(parent, run));
    return 'Recorded ' + run.runId + '. View Committee history for task details.';
});

form('review-draft', async ({ definition }) => {
    const checked = await api('automation/validate', { definition: JSON.parse(definition) });
    if (checked.registered !== false || typeof checked.definition?.jobId !== 'string') {
        throw new Error('Unexpected job validation response.');
    }
    return 'Valid definition for ' + checked.definition.jobId + '. No job registered.';
});
