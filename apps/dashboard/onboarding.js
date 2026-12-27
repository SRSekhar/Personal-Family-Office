/**
 * First-run onboarding checklist — pure derivation, no DOM access.
 *
 * Every step status comes from actual workspace state the caller has
 * already validated: a count, or `null` when that collection could
 * not be read/validated. `null` is reported as `unknown`, never as
 * done and never as a false zero (fail closed, like the rest of the
 * dashboard). Sample-workspace figures never count: in demo mode the
 * private collections are not consulted at all and every data step
 * says so, so fictional example records cannot tick a real step.
 *
 * Nothing here prefills or invents a value — the checklist only
 * routes to the existing forms and importers.
 */

function checkCount(name, value) {
    if (value === null || value === undefined) return null;
    if (!Number.isInteger(value) || value < 0) {
        throw new TypeError(`Onboarding count ${name} must be a non-negative integer or null.`);
    }
    return value;
}

function countStep({ id, title, optional, count, doneDetail, todoDetail, unknownDetail, actions }) {
    const status = count === null ? 'unknown' : count > 0 ? 'done' : 'todo';
    return {
        id,
        title,
        optional: optional === true,
        status,
        detail: status === 'done' ? doneDetail(count) : status === 'todo' ? todoDetail : unknownDetail,
        actions,
    };
}

const plural = (count, singular, many) => `${count} ${count === 1 ? singular : many}`;

/**
 * @param {object} state
 * @param {'demo'|'private'} state.workspace
 * @param {boolean} state.privateAllowed loopback host (private data may be entered)
 * @param {number|null} [state.familyMembers] saved family members, null = unreadable
 * @param {number|null} [state.familyAccounts] saved family accounts
 * @param {number|null} [state.investmentAccounts] investment-ledger accounts
 * @param {number|null} [state.recordCount] private financial records
 * @param {number|null} [state.cashFlowCount] cash-flow entries
 * @param {number|null} [state.goalCount] saved goals
 */
export function buildOnboardingChecklist(state) {
    if (!state || typeof state !== 'object') throw new TypeError('Onboarding state is required.');
    if (state.workspace !== 'demo' && state.workspace !== 'private') {
        throw new TypeError("Onboarding workspace must be 'demo' or 'private'.");
    }
    const demo = state.workspace === 'demo';
    const privateAllowed = state.privateAllowed === true;
    // In the sample workspace the private collections must not be
    // consulted for step status, whatever the caller passed.
    const count = (name) => (demo ? null : checkCount(name, state[name]));
    const familyMembers = count('familyMembers');
    const familyAccounts = count('familyAccounts');
    const investmentAccounts = count('investmentAccounts');
    const sampleDetail = 'Not checked in the sample workspace — sample figures never count toward your setup. Switch to your private workspace to see your real progress.';

    const steps = [];

    steps.push({
        id: 'private-workspace',
        title: 'Use your private workspace',
        optional: false,
        status: demo ? (privateAllowed ? 'todo' : 'blocked') : 'done',
        detail: demo
            ? privateAllowed
                ? 'You are exploring fictional sample data. Your own records live in the private workspace on this device.'
                : 'This hosted demo is sample-only. Run the dashboard locally (pnpm dashboard:serve) before entering real financial data.'
            : 'You are in your private workspace. Figures below come from your saved records only.',
        actions: demo && privateAllowed
            ? [{ label: 'Switch to your private workspace', action: 'switch-private' }]
            : demo
                ? [{ label: 'See local workspace guidance in Settings', href: '#settings' }]
                : [],
    });

    const dataStep = (step) => (demo
        ? { ...step, status: 'blocked', detail: sampleDetail }
        : step);

    steps.push(dataStep(countStep({
        id: 'family-member',
        title: 'Add a family member',
        count: familyMembers,
        doneDetail: (n) => `${plural(n, 'member', 'members')} saved in Family setup.`,
        todoDetail: 'Start with the people: accounts, holdings and liabilities each belong to a member, so add a member before those forms can be completed.',
        unknownDetail: 'The saved family record could not be read, so this step is not assumed done. Open Family setup to check it.',
        actions: [{ label: 'Open Family setup to add a member', href: '#family-setup' }],
    })));

    // An account in either the family registry or the investment
    // ledger satisfies this step; it is only `unknown` when neither
    // source could be read well enough to rule an account out.
    const accountCount = familyAccounts === null && investmentAccounts === null
        ? null
        : (familyAccounts ?? 0) + (investmentAccounts ?? 0) > 0
            ? (familyAccounts ?? 0) + (investmentAccounts ?? 0)
            : familyAccounts === null || investmentAccounts === null
                ? null
                : 0;
    steps.push(dataStep(countStep({
        id: 'account',
        title: 'Add an account',
        count: accountCount,
        doneDetail: () => {
            const parts = [];
            if (familyAccounts) parts.push(plural(familyAccounts, 'family account', 'family accounts'));
            if (investmentAccounts) parts.push(plural(investmentAccounts, 'investment-ledger account', 'investment-ledger accounts'));
            return `${parts.join(' and ')} recorded.`;
        },
        todoDetail: familyMembers === 0
            ? 'Add a family member and an institution first — a family account links the two. Investment accounts can also be created in the Investment ledger.'
            : 'Link a member to an institution in Family setup, or create an account in the Investment ledger.',
        unknownDetail: 'Accounts could not be read from Family setup or the investment ledger, so this step is not assumed done.',
        actions: [
            { label: 'Open Family setup to add an account', href: '#family-setup' },
            { label: 'Open the Investment ledger', href: '#investment-ledger' },
        ],
    })));

    steps.push(dataStep(countStep({
        id: 'first-record',
        title: 'Add or import your first financial record',
        count: count('recordCount'),
        doneDetail: (n) => `${plural(n, 'financial record', 'financial records')} saved. Net worth is calculated from these records.`,
        todoDetail: 'Add an asset or liability by hand, or bring data in through the import chooser. Until then net worth shows ₹0 because nothing is recorded yet — not because the household is worth ₹0.',
        unknownDetail: 'Saved financial records could not be validated, so this step is not assumed done. Import a valid backup to recover before editing.',
        actions: [
            { label: 'Open Financial records to add a record', href: '#records' },
            { label: 'Choose an import for your records', href: '#import-management' },
        ],
    })));

    steps.push(dataStep(countStep({
        id: 'cash-flow',
        title: 'Record income and expenses',
        optional: true,
        count: count('cashFlowCount'),
        doneDetail: (n) => `${plural(n, 'cash-flow entry', 'cash-flow entries')} recorded.`,
        todoDetail: 'Optional: add income and expense entries so monthly cash flow and budgets have something to summarise.',
        unknownDetail: 'Saved cash-flow entries could not be validated, so this step is not assumed done.',
        actions: [{ label: 'Open Cash flow to add an entry', href: '#cash-flow' }],
    })));

    steps.push(dataStep(countStep({
        id: 'goal',
        title: 'Set a savings goal',
        optional: true,
        count: count('goalCount'),
        doneDetail: (n) => `${plural(n, 'saved goal', 'saved goals')} recorded.`,
        todoDetail: 'Optional: save a goal with a target you choose — no target or return is assumed for you.',
        unknownDetail: 'Saved goals could not be validated, so this step is not assumed done.',
        actions: [{ label: 'Open the Goal tracker', href: '#goal-tracker' }],
    })));

    const core = steps.filter((step) => !step.optional);
    const coreDone = core.filter((step) => step.status === 'done').length;
    return {
        workspace: state.workspace,
        steps,
        coreDone,
        coreTotal: core.length,
        complete: coreDone === core.length,
        nextStepId: core.find((step) => step.status !== 'done')?.id ?? null,
    };
}
