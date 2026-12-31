import { rehearseOfflineCopy } from './offline-rehearsal.js';
import { createHash } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';
import { Currency } from '@pfo/models';

import type {
    BacktestBarObservation,
    BacktestDataset,
    BacktestRunConfiguration,
    BacktestTradingCalendar,
    BacktestUniverse,
} from '../src/contracts.js';
import type {
    PaperPortfolioConfiguration,
    PaperPortfolioReport,
    PaperTransactionTaxConfiguration,
} from '../src/paper-portfolio.js';
import { createPaperPortfolio } from '../src/paper-portfolio.js';
import { canonicalizeJsonValue } from '../src/run-storage.js';
import type { SimulationExecutionAssumptions } from '../src/simulation.js';
import {
    FAMILY_OFFICE_MIGRATIONS,
    FAMILY_OFFICE_SCHEMA_VERSION,
    FamilyOfficeStore,
    familyOfficeMigrationChecksum,
} from '../src/family-office-store.js';

// Synthetic fixtures only; no live market data is used anywhere here.
// The paper-report fixture mirrors
// packages/backtesting/tests/paper-portfolio-snapshot.test.ts (same
// synthetic bars, closes 100 / 110) so the expected figures below are
// hand-calculated in the test comments.
const digest = 'a'.repeat(64);

const DAY1 = '2026-01-01T10:00:00.000Z';
const DAY2 = '2026-01-02T10:00:00.000Z';
const DAY3 = '2026-01-03T10:00:00.000Z';
const DAY4 = '2026-01-04T10:00:00.000Z';
const DEC1 = '2026-01-01T10:05:00.000Z';
const DEC2 = '2026-01-02T10:05:00.000Z';
const DEC3 = '2026-01-03T10:05:00.000Z';
const DEC4 = '2026-01-04T10:05:00.000Z';
const CUTOFF = '2026-01-10T00:00:00.000Z';

const tempDirs: string[] = [];
const stores: FamilyOfficeStore[] = [];

afterEach(async () => {
    for (const store of stores.splice(0)) {
        store.close();
    }
    for (const dir of tempDirs.splice(0)) {
        await rm(dir, { recursive: true, force: true });
    }
});

async function tempRoot(): Promise<string> {
    const dir = await mkdtemp(join(tmpdir(), 'pfo-family-office-'));
    tempDirs.push(dir);
    return dir;
}

function openStore(root: string, name = 'store'): FamilyOfficeStore {
    const store = new FamilyOfficeStore({
        catalogPath: join(root, name, 'family-office.sqlite'),
        artifactDirectory: join(root, name + '-artifacts'),
        // Fake repository root: the catalog and artifacts live under the
        // temp dir, which must be *outside* the repository.
        repositoryRoot: join(root, 'repo'),
    });
    stores.push(store);
    return store;
}

function bar(
    overrides: Partial<BacktestBarObservation> & { startAt: string; endAt: string },
): BacktestBarObservation {
    return {
        instrumentId: 'instrument-1',
        interval: '1d',
        open: 100,
        high: 110,
        low: 95,
        close: 100,
        currency: Currency.INR,
        volume: 1000,
        adjustmentBasis: 'unadjusted',
        marketTimeZone: 'Asia/Kolkata',
        availableAt: '2026-01-01T10:05:00.000Z',
        recordedAt: '2026-01-01T11:00:00.000Z',
        ...overrides,
    };
}

const source = {
    kind: 'user-supplied' as const,
    name: 'Synthetic fixture',
    licenseName: 'Synthetic fixture terms',
    licenseStatus: 'reviewed' as const,
    attributionText: 'Synthetic test data; not live market data.',
    retrievedAt: '2026-01-01T00:00:00.000Z',
    contentDigest: digest,
    licenseReviewedAt: '2026-01-01T00:00:00.000Z',
    pointInTimeStatus: 'per-observation' as const,
};

function dataset(): BacktestDataset {
    return {
        id: 'dataset-1',
        version: 1,
        instrument: {
            instrumentId: 'instrument-1',
            name: 'Synthetic Instrument',
            currency: Currency.INR,
            symbol: 'SYN',
            exchange: 'NSE',
        },
        interval: '1d',
        adjustmentBasis: 'unadjusted',
        marketTimeZone: 'Asia/Kolkata',
        source,
        contentDigest: digest,
        recordedAt: '2026-01-05T00:00:00.000Z',
        coverage: {
            startAt: '2025-12-31T00:00:00.000Z',
            endAt: '2026-01-04T23:59:59.000Z',
            status: 'complete',
            expectedBarEndAt: [DAY1, DAY2, DAY3, DAY4],
        },
        bars: [
            bar({
                startAt: '2026-01-01T00:00:00.000Z',
                endAt: DAY1,
                close: 100,
                availableAt: DEC1,
                recordedAt: '2026-01-01T11:00:00.000Z',
            }),
            bar({
                startAt: '2026-01-02T00:00:00.000Z',
                endAt: DAY2,
                open: 100,
                high: 115,
                low: 100,
                close: 110,
                availableAt: DEC2,
                recordedAt: '2026-01-02T11:00:00.000Z',
            }),
            bar({
                startAt: '2026-01-03T00:00:00.000Z',
                endAt: DAY3,
                open: 110,
                high: 112,
                low: 88,
                close: 90,
                availableAt: DEC3,
                recordedAt: '2026-01-03T11:00:00.000Z',
            }),
            bar({
                startAt: '2026-01-04T00:00:00.000Z',
                endAt: DAY4,
                open: 90,
                high: 122,
                low: 90,
                close: 120,
                availableAt: DEC4,
                recordedAt: '2026-01-04T11:00:00.000Z',
            }),
        ],
    };
}

function universe(): BacktestUniverse {
    return {
        id: 'universe-1',
        version: 1,
        name: 'Synthetic universe',
        pointInTimeComplete: true,
        recordedAt: '2026-01-01T00:00:00.000Z',
        memberships: [
            {
                id: 'membership-1',
                instrumentId: 'instrument-1',
                status: 'included',
                effectiveFrom: '2025-01-01T00:00:00.000Z',
                availableAt: '2025-01-01T00:00:00.000Z',
                recordedAt: '2026-01-01T00:00:00.000Z',
                sourceEvidenceId: 'synthetic-evidence-1',
            },
        ],
    };
}

function calendar(): BacktestTradingCalendar {
    return {
        id: 'calendar-1',
        version: 1,
        exchange: 'NSE',
        interval: '1d',
        marketTimeZone: 'Asia/Kolkata',
        sourceName: 'Synthetic calendar',
        sourceEvidenceId: 'synthetic-calendar-evidence',
        recordedAt: '2026-01-01T00:00:00.000Z',
        coverage: {
            startAt: '2025-12-31T00:00:00.000Z',
            endAt: '2026-01-04T23:59:59.000Z',
            expectedBarEndAt: [DAY1, DAY2, DAY3, DAY4],
        },
    };
}

function configuration(): BacktestRunConfiguration {
    return {
        id: 'run-1',
        startAt: '2026-01-01T00:00:00.000Z',
        endAt: '2026-01-04T23:59:59.000Z',
        recordedAtCutoff: CUTOFF,
        currency: Currency.INR,
        initialCapital: { amount: 10000, currency: Currency.INR },
        datasetIds: ['dataset-1'],
        universeId: 'universe-1',
        universeVersion: 1,
        universeSelection: 'point-in-time',
        survivorshipBiasAcknowledged: false,
        calendarId: 'calendar-1',
        calendarVersion: 1,
        strategy: {
            id: 'strategy-1',
            version: '1.0.0',
            implementationDigest: digest,
            parametersDigest: digest,
            supportedIntervals: ['1d'],
        },
        execution: {
            signalTiming: 'bar-close',
            fillTiming: 'next-bar-open',
            orderType: 'market',
            slippageBasisPoints: 0,
            maxVolumeParticipation: 1,
            missingVolumePolicy: 'reject-order',
            insufficientVolumePolicy: 'partial-fill',
            unfilledRemainderPolicy: 'expire',
        },
        costModel: {
            id: 'costs-1',
            version: '1',
            currency: Currency.INR,
            implementationDigest: digest,
            parametersDigest: digest,
        },
        pointInTimeRequired: false,
        corporateActionPolicy: 'reject-any-action',
    };
}

const zeroAssumptions: SimulationExecutionAssumptions = {
    fixedFeeMinorUnits: 0,
    proportionalCommissionBasisPoints: 0,
    slippageBasisPoints: 0,
    partialFillPolicy: 'partial-fill',
};

const zeroTax: PaperTransactionTaxConfiguration = {
    buyBasisPoints: 0,
    sellBasisPoints: 0,
    description:
        'Synthetic test tax configuration: explicit zero on buys and sells; no capital-gains tax modelled.',
};

function paperConfig(paperAccountId: string): PaperPortfolioConfiguration {
    return {
        paperAccountId,
        initialCapitalMinorUnits: 1_000_000,
        runConfiguration: configuration(),
        context: { datasets: [dataset()], universe: universe(), calendar: calendar() },
        decisionTimes: [DEC1, DEC2, DEC3, DEC4],
        executionAssumptions: zeroAssumptions,
        taxConfiguration: zeroTax,
    };
}

/** Buy `quantity` at DEC1 (fills D2 open 100); at DEC2 the holding is valued at the D2 close 110. */
function buyFillReport(paperAccountId: string, quantity: number): PaperPortfolioReport {
    const portfolio = createPaperPortfolio(paperConfig(paperAccountId));
    portfolio.placeOrder({ instrumentId: 'instrument-1', side: 'buy', quantity, placedAt: DEC1 });
    portfolio.advanceTo(DEC2);
    return portfolio.getReport();
}

interface HouseholdFixture {
    userId: string;
    memberId: string;
    spouseId: string;
    institutionId: string;
    accountId: string;
    instrumentId: string;
    cashAccountId: string;
}

function seedHousehold(store: FamilyOfficeStore): HouseholdFixture {
    const user = store.createUser({ displayName: 'Operator One', role: 'operator' });
    const member = store.createFamilyMember({ displayName: 'Sekhar', relationship: 'self' });
    const spouse = store.createFamilyMember({ displayName: 'Spouse', relationship: 'spouse' });
    const institution = store.createInstitution({ name: 'Synthetic Bank', kind: 'bank' });
    const account = store.createAccount({
        institutionId: institution.id,
        ownerMemberId: member.id,
        kind: 'savings',
        displayName: 'Primary savings',
    });
    const instrument = store.createInstrument({
        symbol: 'SYN',
        name: 'Synthetic Instrument',
        kind: 'equity',
        lotSize: 1,
        tickSizePaise: 5,
    });
    const cashAccount = store.createCashAccount(account.id, 1_000_000, '2026-01-01T00:00:00.000Z');
    return {
        userId: user.id,
        memberId: member.id,
        spouseId: spouse.id,
        institutionId: institution.id,
        accountId: account.id,
        instrumentId: instrument.id,
        cashAccountId: cashAccount.id,
    };
}

describe('family-office store migrations', () => {
    it('creates a fresh store at the current schema version with checksummed migrations', async () => {
        const root = await tempRoot();
        const store = openStore(root);
        expect(store.getSchemaVersion()).toBe(FAMILY_OFFICE_SCHEMA_VERSION);
        expect(store.getSchemaVersion()).toBe(3);
        const state = store.exportState();
        expect(state.tables['schema_migrations']).toHaveLength(FAMILY_OFFICE_MIGRATIONS.length);
        for (const [index, migration] of FAMILY_OFFICE_MIGRATIONS.entries()) {
            const row = state.tables['schema_migrations'][index] as Record<string, unknown>;
            expect(row['version']).toBe(migration.version);
            expect(row['checksum']).toBe(familyOfficeMigrationChecksum(migration));
        }
        expect(store.checkIntegrity().ok).toBe(true);
        expect(store.verifyIntegrity().ok).toBe(true);
    });

    it('migrates a v1-only catalog to v3 preserving existing rows', async () => {
        const root = await tempRoot();
        const catalogPath = join(root, 'legacy', 'family-office.sqlite');
        const artifactDirectory = join(root, 'legacy-artifacts');
        mkdirSync(join(root, 'legacy'), { recursive: true });
        const legacy = new DatabaseSync(catalogPath);
        try {
            for (const statement of FAMILY_OFFICE_MIGRATIONS[0].statements) {
                legacy.exec(statement);
            }
            const migration = FAMILY_OFFICE_MIGRATIONS[0];
            legacy
                .prepare(
                    'INSERT INTO schema_migrations (version, description, checksum, applied_at) VALUES (?, ?, ?, ?)',
                )
                .run(
                    migration.version,
                    migration.description,
                    familyOfficeMigrationChecksum(migration),
                    '2026-01-01T00:00:00.000Z',
                );
            legacy.exec('PRAGMA user_version = 1');
            legacy
                .prepare(
                    "INSERT INTO users (id, display_name, role, created_at, created_by) VALUES ('user-legacy', 'Legacy Operator', 'operator', '2026-01-01T00:00:00.000Z', NULL)",
                )
                .run();
        } finally {
            legacy.close();
        }
        const store = new FamilyOfficeStore({
            catalogPath,
            artifactDirectory,
            repositoryRoot: join(root, 'repo'),
        });
        stores.push(store);
        expect(store.getSchemaVersion()).toBe(3);
        expect(store.getUser('user-legacy')?.displayName).toBe('Legacy Operator');
        expect(store.getPaperPortfolio('missing')).toBeNull();
        expect(store.verifyIntegrity().ok).toBe(true);
    });

    it('refuses to open a catalog whose migration checksum was tampered with', async () => {
        const root = await tempRoot();
        const store = openStore(root);
        const catalogPath = store.getStatus().catalogPath;
        store.close();
        stores.splice(stores.indexOf(store), 1);
        const raw = new DatabaseSync(catalogPath);
        try {
            raw.prepare('UPDATE schema_migrations SET checksum = ? WHERE version = 1').run(
                '0'.repeat(64),
            );
        } finally {
            raw.close();
        }
        expect(
            () =>
                new FamilyOfficeStore({
                    catalogPath,
                    artifactDirectory: join(root, 'store-artifacts'),
                    repositoryRoot: join(root, 'repo'),
                }),
        ).toThrow(/checksum/);
    });

    it('refuses catalog and artifact paths inside the repository', async () => {
        const root = await tempRoot();
        expect(
            () =>
                new FamilyOfficeStore({
                    catalogPath: join(root, 'inside', 'family-office.sqlite'),
                    artifactDirectory: join(root, 'inside-artifacts'),
                    repositoryRoot: join(root, 'inside'),
                }),
        ).toThrow(/outside the repository/);
    });
});

describe('family-office store users and sessions', () => {
    it('stores users and validates sessions without ever storing the raw session id', async () => {
        const root = await tempRoot();
        const store = openStore(root);
        const user = store.createUser({ displayName: 'Operator One', role: 'operator' });
        expect(store.getUser(user.id)?.role).toBe('operator');
        expect(store.listUsers()).toHaveLength(1);
        const session = store.createSession(user.id);
        expect(session.sessionId.length).toBeGreaterThan(20);
        const validated = store.validateSession(session.sessionId);
        expect(validated?.userId).toBe(user.id);
        expect(store.validateSession('not-a-session')).toBeNull();
        expect(store.validateSession(session.sessionId + 'x')).toBeNull();
        // Only the hash is stored: the raw id appears nowhere in the catalog.
        const raw = new DatabaseSync(store.getStatus().catalogPath);
        try {
            const rows = raw.prepare('SELECT id_hash FROM sessions').all() as Array<{
                id_hash: string;
            }>;
            expect(rows).toHaveLength(1);
            expect(rows[0].id_hash).toBe(
                createHash('sha256').update(session.sessionId, 'utf8').digest('hex'),
            );
            expect(rows[0].id_hash).not.toContain(session.sessionId);
        } finally {
            raw.close();
        }
        expect(store.revokeSession(session.sessionId)).toBe(true);
        expect(store.validateSession(session.sessionId)).toBeNull();
        expect(store.revokeSession(session.sessionId)).toBe(false);
    });

    it('purges only expired sessions and rejects sessions for unknown users', async () => {
        const root = await tempRoot();
        const store = openStore(root);
        expect(() => store.createSession('missing-user')).toThrow(/does not exist/);
        const user = store.createUser({ displayName: 'Operator One', role: 'operator' });
        const live = store.createSession(user.id, { ttlMs: 60 * 60 * 1000 });
        const short = store.createSession(user.id, { ttlMs: 60_000 });
        expect(store.purgeExpiredSessions('2026-01-01T00:00:00.000Z')).toBe(0);
        // 31 minutes later: the 60s session is expired, the 30-minute one is not yet.
        const purged = store.purgeExpiredSessions(new Date(Date.now() + 31 * 60_000).toISOString());
        expect(purged).toBe(1);
        expect(store.validateSession(short.sessionId)).toBeNull();
        expect(store.validateSession(live.sessionId)?.userId).toBe(user.id);
        expect(() => store.createSession(user.id, { ttlMs: 25 * 60 * 60 * 1000 })).toThrow(
            /at most/,
        );
    });
});

describe('family-office store household profile', () => {
    it('enforces foreign keys and the 10000 bps ownership ceiling atomically', async () => {
        const root = await tempRoot();
        const store = openStore(root);
        const { memberId, spouseId, accountId } = seedHousehold(store);
        expect(() =>
            store.createAccount({
                institutionId: 'missing',
                ownerMemberId: memberId,
                kind: 'savings',
                displayName: 'x',
            }),
        ).toThrow(/does not exist/);
        expect(store.listAccounts()).toHaveLength(1);
        store.setOwnership(memberId, accountId, 6000);
        store.setOwnership(spouseId, accountId, 4000);
        expect(
            store
                .getOwnerships(accountId)
                .map((o) => o.shareBps)
                .sort(),
        ).toEqual([4000, 6000]);
        const third = store.createFamilyMember({ displayName: 'Child', relationship: 'child' });
        expect(() => store.setOwnership(third.id, accountId, 1)).toThrow(/10000 bps/);
        // The failed upsert rolled back: the third owner was never recorded.
        expect(store.getOwnerships(accountId)).toHaveLength(2);
        expect(() => store.setOwnership(memberId, accountId, 10001)).toThrow(/at most 10000/);
    });

    it('records holdings as whole units and keeps zero holdings as rows', async () => {
        const root = await tempRoot();
        const store = openStore(root);
        const { accountId, instrumentId } = seedHousehold(store);
        const holding = store.upsertHolding(
            accountId,
            instrumentId,
            10,
            '2026-01-02T00:00:00.000Z',
        );
        expect(holding.quantity).toBe(10);
        expect(
            store.upsertHolding(accountId, instrumentId, 0, '2026-01-03T00:00:00.000Z').quantity,
        ).toBe(0);
        expect(store.getHoldings(accountId)).toHaveLength(1);
        expect(store.getHoldings(accountId)[0].quantity).toBe(0);
        expect(() =>
            store.upsertHolding(accountId, instrumentId, 1.5, '2026-01-03T00:00:00.000Z'),
        ).toThrow(/safe integer/);
    });

    it('rejects duplicate institution names and fractional or invalid instrument data', async () => {
        const root = await tempRoot();
        const store = openStore(root);
        seedHousehold(store);
        expect(() => store.createInstitution({ name: 'Synthetic Bank', kind: 'broker' })).toThrow();
        expect(() =>
            store.createInstrument({
                symbol: 'SYN',
                name: 'dup',
                kind: 'equity',
                lotSize: 1,
                tickSizePaise: 5,
            }),
        ).toThrow();
        expect(() =>
            store.createInstrument({
                symbol: 'BAD',
                name: 'bad',
                kind: 'equity',
                lotSize: 0,
                tickSizePaise: 5,
            }),
        ).toThrow(/at least 1/);
    });
});

describe('family-office store transactions', () => {
    it('records idempotent transactions and refuses conflicting replays', async () => {
        const root = await tempRoot();
        const store = openStore(root);
        const { accountId, instrumentId } = seedHousehold(store);
        const input = {
            accountId,
            instrumentId,
            kind: 'buy' as const,
            quantity: 10,
            amountPaise: 100_000,
            tradeDate: '2026-01-02',
            idempotencyKey: 'stmt-1',
            source: 'synthetic-statement',
            sourceRecordId: 'row-1',
        };
        const first = store.recordTransaction(input);
        const replay = store.recordTransaction(input);
        expect(replay.id).toBe(first.id);
        expect(store.listTransactions(accountId)).toHaveLength(1);
        expect(() => store.recordTransaction({ ...input, amountPaise: 100_001 })).toThrow(
            /different payload/,
        );
        expect(store.listTransactions(accountId)).toHaveLength(1);
        expect(() =>
            store.recordTransaction({ ...input, idempotencyKey: 'stmt-2', quantity: 1.5 }),
        ).toThrow(/safe integer/);
        expect(() =>
            store.recordTransaction({ ...input, idempotencyKey: 'stmt-3', amountPaise: 10.5 }),
        ).toThrow(/safe integer/);
        expect(() =>
            store.recordTransaction({
                ...input,
                idempotencyKey: 'stmt-4',
                accountId: 'missing-account',
            }),
        ).toThrow(/does not exist/);
        expect(store.listTransactions(accountId)).toHaveLength(1);
    });

    it('corrects transactions append-only and blocks direct mutation via triggers', async () => {
        const root = await tempRoot();
        const store = openStore(root);
        const { accountId, instrumentId } = seedHousehold(store);
        const original = store.recordTransaction({
            accountId,
            instrumentId,
            kind: 'buy',
            quantity: 10,
            amountPaise: 100_000,
            tradeDate: '2026-01-02',
            idempotencyKey: 'stmt-1',
            source: 'synthetic-statement',
        });
        const correction = store.recordTransactionCorrection(
            original.id,
            {
                accountId,
                instrumentId,
                kind: 'buy',
                quantity: 10,
                amountPaise: 99_000,
                tradeDate: '2026-01-02',
                idempotencyKey: 'stmt-1-correction',
                source: 'synthetic-statement',
            },
            'Broker restated the fill price.',
        );
        expect(correction.originalTransactionId).toBe(original.id);
        expect(store.getTransaction(original.id)?.correctedBy).toBe(
            correction.correctionTransactionId,
        );
        expect(store.getTransaction(correction.correctionTransactionId)?.amountPaise).toBe(99_000);
        expect(() =>
            store.recordTransactionCorrection(
                original.id,
                {
                    accountId,
                    instrumentId,
                    kind: 'buy',
                    quantity: 10,
                    amountPaise: 98_000,
                    tradeDate: '2026-01-02',
                    idempotencyKey: 'stmt-1-correction-2',
                    source: 'synthetic-statement',
                },
                'Second correction.',
            ),
        ).toThrow(/already has a correction/);
        // Even raw SQL cannot rewrite or delete a transaction row.
        const raw = new DatabaseSync(store.getStatus().catalogPath);
        try {
            expect(() =>
                raw
                    .prepare('UPDATE transactions SET amount_paise = 1 WHERE id = ?')
                    .run(original.id),
            ).toThrow(/immutable/);
            expect(() =>
                raw.prepare('DELETE FROM transactions WHERE id = ?').run(original.id),
            ).toThrow(/retained/);
            expect(() => raw.prepare('DELETE FROM audit_log').run()).toThrow(/append-only/);
            expect(() => raw.prepare("UPDATE audit_log SET action = 'x'").run()).toThrow(
                /append-only/,
            );
        } finally {
            raw.close();
        }
        expect(store.getTransaction(original.id)?.amountPaise).toBe(100_000);
    });
});

describe('family-office store cash', () => {
    it('updates balances atomically, refuses negative balances, and replays idempotently', async () => {
        const root = await tempRoot();
        const store = openStore(root);
        const { cashAccountId } = seedHousehold(store);
        const first = store.recordCashMovement({
            cashAccountId,
            direction: 'in',
            amountPaise: 50_000,
            kind: 'deposit',
            occurredAt: '2026-01-02T00:00:00.000Z',
            idempotencyKey: 'cash-1',
            source: 'synthetic-statement',
        });
        expect(first.balancePaise).toBe(1_050_000);
        const replay = store.recordCashMovement({
            cashAccountId,
            direction: 'in',
            amountPaise: 50_000,
            kind: 'deposit',
            occurredAt: '2026-01-02T00:00:00.000Z',
            idempotencyKey: 'cash-1',
            source: 'synthetic-statement',
        });
        expect(replay.movement.id).toBe(first.movement.id);
        expect(replay.balancePaise).toBe(1_050_000);
        expect(store.listCashMovements(cashAccountId)).toHaveLength(1);
        expect(() =>
            store.recordCashMovement({
                cashAccountId,
                direction: 'out',
                amountPaise: 2_000_000,
                kind: 'withdrawal',
                occurredAt: '2026-01-03T00:00:00.000Z',
                idempotencyKey: 'cash-2',
                source: 'synthetic-statement',
            }),
        ).toThrow(/below zero/);
        expect(store.getCashAccount(cashAccountId)?.balancePaise).toBe(1_050_000);
        expect(store.listCashMovements(cashAccountId)).toHaveLength(1);
        const out = store.recordCashMovement({
            cashAccountId,
            direction: 'out',
            amountPaise: 50_000,
            kind: 'withdrawal',
            occurredAt: '2026-01-03T00:00:00.000Z',
            idempotencyKey: 'cash-3',
            source: 'synthetic-statement',
        });
        expect(out.balancePaise).toBe(1_000_000);
        const raw = new DatabaseSync(store.getStatus().catalogPath);
        try {
            expect(() =>
                raw
                    .prepare('UPDATE cash_movements SET amount_paise = 1 WHERE id = ?')
                    .run(first.movement.id),
            ).toThrow(/immutable/);
        } finally {
            raw.close();
        }
    });

    it('registers cash statements with digest and period validation', async () => {
        const root = await tempRoot();
        const store = openStore(root);
        const { cashAccountId } = seedHousehold(store);
        const statement = store.createCashStatement({
            cashAccountId,
            statementId: 'stmt-2026-01',
            periodStart: '2026-01-01',
            periodEnd: '2026-01-31',
            contentDigest: digest,
            source: 'synthetic-bank',
        });
        expect(statement.statementId).toBe('stmt-2026-01');
        expect(store.listCashStatements(cashAccountId)).toHaveLength(1);
        expect(() =>
            store.createCashStatement({
                cashAccountId,
                statementId: 'stmt-2026-01',
                periodStart: '2026-02-01',
                periodEnd: '2026-02-28',
                contentDigest: digest,
                source: 'synthetic-bank',
            }),
        ).toThrow();
        expect(() =>
            store.createCashStatement({
                cashAccountId,
                statementId: 'stmt-bad',
                periodStart: '2026-02-01',
                periodEnd: '2026-01-01',
                contentDigest: digest,
                source: 'synthetic-bank',
            }),
        ).toThrow(/before period start/);
    });
});

describe('family-office store reconciliation findings', () => {
    it('runs the open -> acknowledged -> resolved lifecycle and never deletes', async () => {
        const root = await tempRoot();
        const store = openStore(root);
        const { accountId } = seedHousehold(store);
        const finding = store.recordFinding({
            accountId,
            statementId: 'stmt-2026-01',
            severity: 'warning',
            kind: 'amount-mismatch',
            detail: { expectedPaise: 100_000, actualPaise: 99_000 },
        });
        expect(finding.status).toBe('open');
        expect(() => store.resolveFinding(finding.id, '')).toThrow(/non-empty/);
        const acknowledged = store.acknowledgeFinding(finding.id);
        expect(acknowledged.status).toBe('acknowledged');
        expect(() => store.acknowledgeFinding(finding.id)).toThrow(/cannot move/);
        const resolved = store.resolveFinding(finding.id, 'Broker restatement accepted.');
        expect(resolved.status).toBe('resolved');
        expect(resolved.resolutionNote).toBe('Broker restatement accepted.');
        expect(resolved.resolvedAt).not.toBeNull();
        expect(() => store.resolveFinding(finding.id, 'Again.')).toThrow(/cannot move/);
        expect(store.listFindings({ status: 'open' })).toHaveLength(0);
        expect(store.listFindings({ status: 'resolved' })).toHaveLength(1);
        const raw = new DatabaseSync(store.getStatus().catalogPath);
        try {
            expect(() =>
                raw.prepare('DELETE FROM reconciliation_findings WHERE id = ?').run(finding.id),
            ).toThrow(/retained/);
            expect(() =>
                raw
                    .prepare("UPDATE reconciliation_findings SET severity = 'error' WHERE id = ?")
                    .run(finding.id),
            ).toThrow(/immutable/);
        } finally {
            raw.close();
        }
    });
});

describe('family-office store paper snapshots and research', () => {
    it('stores genuine paper reports as versioned, digest-verified snapshots', async () => {
        const root = await tempRoot();
        const store = openStore(root);
        const { memberId } = seedHousehold(store);
        const portfolio = store.createPaperPortfolio({
            name: 'Paper One',
            ownerMemberId: memberId,
            config: { initialCapitalMinorUnits: 1_000_000 },
        });
        // Buy 10 at INR 100, valued at the D2 close 110: cash 900000, holding 110000, total 1010000.
        const report = buyFillReport('paper-1', 10);
        expect(report.cashMinorUnits).toBe(900_000);
        expect(report.portfolioValueMinorUnits).toBe(1_010_000);
        const first = store.storePaperPortfolioSnapshot(portfolio.id, report);
        expect(first.version).toBe(1);
        expect(first.supersedesVersion).toBeNull();
        expect(first.digest).toMatch(/^[a-f0-9]{64}$/u);
        const replay = store.storePaperPortfolioSnapshot(portfolio.id, report);
        expect(replay.digest).toBe(first.digest);
        expect(replay.version).toBe(1);
        expect(store.listPaperPortfolioSnapshots(portfolio.id)).toHaveLength(1);
        const loaded = store.getPaperPortfolioSnapshot(first.digest);
        expect(loaded?.stored.digest).toBe(first.digest);
        expect(
            (loaded?.record as { report: PaperPortfolioReport }).report.portfolioValueMinorUnits,
        ).toBe(1_010_000);
        const secondReport = buyFillReport('paper-1', 5);
        const second = store.storePaperPortfolioSnapshot(portfolio.id, secondReport);
        expect(second.version).toBe(2);
        expect(second.supersedesVersion).toBe(1);
        expect(second.digest).not.toBe(first.digest);
        expect(store.listPaperPortfolioSnapshots(portfolio.id)).toHaveLength(2);
        expect(store.verifyIntegrity().ok).toBe(true);
        expect(store.verifyIntegrity().verifiedArtifacts).toBe(2);
    });

    it('reports a corrupt snapshot artifact instead of serving it', async () => {
        const root = await tempRoot();
        const store = openStore(root);
        const portfolio = store.createPaperPortfolio({ name: 'Paper One', config: {} });
        const stored = store.storePaperPortfolioSnapshot(
            portfolio.id,
            buyFillReport('paper-1', 10),
        );
        const artifactPath = join(store.getStatus().artifactDirectory, stored.relativePath);
        await writeFile(artifactPath, '{"tampered":true}', 'utf8');
        const report = store.verifyIntegrity();
        expect(report.ok).toBe(false);
        expect(report.corruptArtifacts).toContain(stored.relativePath);
        expect(() => store.getPaperPortfolioSnapshot(stored.digest)).toThrow(/digest/);
    });

    it('leaves an orphan artifact (never a partial catalog row) when the commit faults', async () => {
        const root = await tempRoot();
        const store = new FamilyOfficeStore({
            catalogPath: join(root, 'fault', 'family-office.sqlite'),
            artifactDirectory: join(root, 'fault-artifacts'),
            repositoryRoot: join(root, 'repo'),
            faultInjector: (point): void => {
                if (point === 'before-catalog-commit') {
                    throw new Error('Simulated host crash before commit.');
                }
            },
        });
        stores.push(store);
        const portfolio = store.createPaperPortfolio({ name: 'Paper One', config: {} });
        expect(() =>
            store.storePaperPortfolioSnapshot(portfolio.id, buyFillReport('paper-1', 10)),
        ).toThrow(/Simulated host crash/);
        expect(store.listPaperPortfolioSnapshots(portfolio.id)).toHaveLength(0);
        const report = store.verifyIntegrity();
        expect(report.ok).toBe(true);
        expect(report.orphanArtifacts).toHaveLength(1);
        expect(report.stagingFiles).toHaveLength(0);
    });

    it('versions research records and replays identical records idempotently', async () => {
        const root = await tempRoot();
        const store = openStore(root);
        const first = store.storeResearchRecord({
            id: 'research-1',
            title: 'NSE universe screen',
            kind: 'screen',
            recordedAt: '2026-01-05T00:00:00.000Z',
            notes: 'Synthetic screen.',
        });
        expect(first.version).toBe(1);
        expect(
            store.storeResearchRecord({
                id: 'research-1',
                title: 'NSE universe screen',
                kind: 'screen',
                recordedAt: '2026-01-05T00:00:00.000Z',
                notes: 'Synthetic screen.',
            }).version,
        ).toBe(1);
        const second = store.storeResearchRecord({
            id: 'research-1',
            title: 'NSE universe screen (revised)',
            kind: 'screen',
            recordedAt: '2026-01-06T00:00:00.000Z',
            notes: 'Synthetic screen, revised.',
        });
        expect(second.version).toBe(2);
        expect(second.supersedesVersion).toBe(1);
        expect(store.listResearchRecords('research-1')).toHaveLength(2);
        const loaded = store.getResearchRecord(second.digest);
        expect(loaded?.record['title']).toBe('NSE universe screen (revised)');
        expect(() => store.storeResearchRecord({ id: 'x' })).toThrow(/non-empty/);
    });

    it('registers backtest runs by digest and records host verification', async () => {
        const root = await tempRoot();
        const store = openStore(root);
        const portfolio = store.createPaperPortfolio({ name: 'Paper One', config: {} });
        const run = store.registerBacktestRun({
            runDigest: digest,
            configurationId: 'run-1',
            engineVersion: 'simulation-v2-next-bar-open',
            portfolioId: portfolio.id,
        });
        expect(run.verifiedAt).toBeNull();
        expect(
            store.registerBacktestRun({
                runDigest: digest,
                configurationId: 'run-1',
                engineVersion: 'simulation-v2-next-bar-open',
                portfolioId: portfolio.id,
            }).runDigest,
        ).toBe(digest);
        expect(() =>
            store.registerBacktestRun({
                runDigest: digest,
                configurationId: 'run-2',
                engineVersion: 'simulation-v2-next-bar-open',
            }),
        ).toThrow(/different configuration/);
        const verified = store.markBacktestRunVerified(digest);
        expect(verified.verifiedAt).not.toBeNull();
        expect(store.listBacktestRuns()).toHaveLength(1);
        expect(() =>
            store.registerBacktestRun({
                runDigest: 'zz',
                configurationId: 'r',
                engineVersion: 'e',
            }),
        ).toThrow(/digest/);
    });
});

describe('family-office store audit history', () => {
    it('records every mutation with a verifiable detail digest', async () => {
        const root = await tempRoot();
        const store = openStore(root);
        const { userId, accountId } = seedHousehold(store);
        store.recordTransaction(
            {
                accountId,
                kind: 'deposit',
                quantity: 0,
                amountPaise: 5_000,
                tradeDate: '2026-01-02',
                idempotencyKey: 'audit-1',
                source: 'synthetic',
            },
            userId,
        );
        const entries = store.getAuditLog({ entityType: 'transaction' });
        expect(entries).toHaveLength(1);
        expect(entries[0].actorUserId).toBe(userId);
        expect(entries[0].action).toBe('record');
        expect(entries[0].detailDigest).toBe(
            createHash('sha256')
                .update(canonicalizeJsonValue(entries[0].detail), 'utf8')
                .digest('hex'),
        );
        expect(store.getAuditLog().length).toBeGreaterThan(5);
        const byEntity = store.getAuditLog({
            entityType: 'transaction',
            entityId: entries[0].entityId,
        });
        expect(byEntity).toHaveLength(1);
        expect(store.getAuditLog({ limit: 2 })).toHaveLength(2);
    });
});

describe('family-office store restart recovery and concurrency', () => {
    it('recovers identical state across close and reopen (Workflow A/E)', async () => {
        const root = await tempRoot();
        const store = openStore(root);
        const fixture = seedHousehold(store);
        store.setOwnership(fixture.memberId, fixture.accountId, 10000);
        store.recordTransaction({
            accountId: fixture.accountId,
            instrumentId: fixture.instrumentId,
            kind: 'buy',
            quantity: 10,
            amountPaise: 100_000,
            tradeDate: '2026-01-02',
            idempotencyKey: 'restart-1',
            source: 'synthetic-statement',
        });
        store.recordCashMovement({
            cashAccountId: fixture.cashAccountId,
            direction: 'in',
            amountPaise: 25_000,
            kind: 'deposit',
            occurredAt: '2026-01-02T00:00:00.000Z',
            idempotencyKey: 'restart-cash-1',
            source: 'synthetic-statement',
        });
        const portfolio = store.createPaperPortfolio({ name: 'Paper One', config: {} });
        store.storePaperPortfolioSnapshot(portfolio.id, buyFillReport('paper-1', 10));
        store.storeResearchRecord({
            id: 'research-1',
            title: 'Screen',
            kind: 'screen',
            recordedAt: '2026-01-05T00:00:00.000Z',
        });
        store.registerBacktestRun({
            runDigest: digest,
            configurationId: 'run-1',
            engineVersion: 'simulation-v2-next-bar-open',
        });
        const before = store.exportState();
        expect(store.verifyIntegrity().ok).toBe(true);
        store.close();
        stores.splice(stores.indexOf(store), 1);
        const target = rehearseOfflineCopy(root, join('store', 'family-office.sqlite'));
        const restored = new FamilyOfficeStore({
            catalogPath: join(target, 'store', 'family-office.sqlite'),
            artifactDirectory: join(target, 'store-artifacts'),
            repositoryRoot: join(target, 'repo'),
        });
        stores.push(restored);
        expect(restored.getSchemaVersion()).toBe(3);
        expect(restored.exportState()).toEqual(before);
        expect(restored.getCashAccount(fixture.cashAccountId)?.balancePaise).toBe(1_025_000);
        expect(restored.listTransactions(fixture.accountId)).toHaveLength(1);
        expect(restored.verifyIntegrity().ok).toBe(true);
        const reopened = new FamilyOfficeStore({
            catalogPath: join(root, 'store', 'family-office.sqlite'),
            artifactDirectory: join(root, 'store-artifacts'),
            repositoryRoot: join(root, 'repo'),
        });
        stores.push(reopened);
        expect(reopened.getSchemaVersion()).toBe(3);
        expect(reopened.exportState()).toEqual(before);
        expect(reopened.getCashAccount(fixture.cashAccountId)?.balancePaise).toBe(1_025_000);
        expect(reopened.listTransactions(fixture.accountId)).toHaveLength(1);
        expect(reopened.verifyIntegrity().ok).toBe(true);
    });

    it('lets two instances write through WAL with busy-timeout protection', async () => {
        const root = await tempRoot();
        const catalogPath = join(root, 'shared', 'family-office.sqlite');
        const artifactDirectory = join(root, 'shared-artifacts');
        const first = new FamilyOfficeStore({
            catalogPath,
            artifactDirectory,
            repositoryRoot: join(root, 'repo'),
        });
        const second = new FamilyOfficeStore({
            catalogPath,
            artifactDirectory,
            repositoryRoot: join(root, 'repo'),
        });
        stores.push(first, second);
        const raw = new DatabaseSync(catalogPath);
        try {
            expect(
                (raw.prepare('PRAGMA journal_mode').get() as { journal_mode: string }).journal_mode,
            ).toBe('wal');
        } finally {
            raw.close();
        }
        const userA = first.createUser({ displayName: 'A', role: 'operator' });
        const userB = second.createUser({ displayName: 'B', role: 'viewer' });
        expect(first.getUser(userB.id)?.displayName).toBe('B');
        expect(second.getUser(userA.id)?.displayName).toBe('A');
        expect(first.listUsers()).toHaveLength(2);
        // A second connection holding an immediate write lock makes a
        // store write wait out its 5s busy timeout instead of failing
        // at once, then fail cleanly with SQLITE_BUSY.
        const locker = new DatabaseSync(catalogPath);
        try {
            locker.exec('BEGIN IMMEDIATE');
            locker
                .prepare(
                    "INSERT INTO users (id, display_name, role, created_at, created_by) VALUES ('locker', 'Locker', 'viewer', '2026-01-01T00:00:00.000Z', NULL)",
                )
                .run();
            const started = Date.now();
            expect(() => first.createUser({ displayName: 'Blocked', role: 'viewer' })).toThrow(
                /database is locked/,
            );
            expect(Date.now() - started).toBeGreaterThanOrEqual(3000);
            expect(first.getUser('locker')).toBeNull();
        } finally {
            try {
                locker.exec('ROLLBACK');
            } catch {
                /* lock already released */
            }
            locker.close();
        }
        expect(first.createUser({ displayName: 'After', role: 'viewer' }).displayName).toBe(
            'After',
        );
    }, 15000);
});

describe('family-office store no-deletion guard', () => {
    it('exposes no delete/prune/expire/destroy API for financial records', () => {
        const names = new Set<string>();
        let current: object | null = FamilyOfficeStore.prototype;
        while (current !== null && current !== Object.prototype) {
            for (const name of Object.getOwnPropertyNames(current)) {
                names.add(name);
            }
            current = Object.getPrototypeOf(current) as object | null;
        }
        const forbidden = /delete|prune|expire|destroy|retire/iu;
        const matches = [...names].filter((name) => forbidden.test(name));
        // The single allowed match is session hygiene: purgeExpiredSessions
        // removes only rows past their absolute expiry, and sessions are
        // not financial records. It is pinned here so it cannot grow
        // into a financial-record deletion path unnoticed.
        expect(matches).toEqual(['purgeExpiredSessions']);
        expect([...names]).not.toContain('purgeExpiredTransactions');
        expect([...names]).not.toContain('deleteTransaction');
    });

    it('rejects DELETE on every financial table even through raw SQL', async () => {
        const root = await tempRoot();
        const store = openStore(root);
        const fixture = seedHousehold(store);
        // DELETE triggers fire per row, so every table needs at least one row.
        store.setOwnership(fixture.memberId, fixture.accountId, 10000);
        store.upsertHolding(fixture.accountId, fixture.instrumentId, 1, '2026-01-02T00:00:00.000Z');
        store.recordTransaction({
            accountId: fixture.accountId,
            instrumentId: fixture.instrumentId,
            kind: 'buy',
            quantity: 1,
            amountPaise: 10_000,
            tradeDate: '2026-01-02',
            idempotencyKey: 'guard-1',
            source: 'synthetic',
        });
        store.recordCashMovement({
            cashAccountId: fixture.cashAccountId,
            direction: 'in',
            amountPaise: 1_000,
            kind: 'deposit',
            occurredAt: '2026-01-02T00:00:00.000Z',
            idempotencyKey: 'guard-cash-1',
            source: 'synthetic',
        });
        store.recordFinding({
            accountId: fixture.accountId,
            severity: 'info',
            kind: 'note',
            detail: { note: 'Synthetic finding.' },
        });
        const raw = new DatabaseSync(store.getStatus().catalogPath);
        try {
            for (const table of [
                'users',
                'family_members',
                'institutions',
                'accounts',
                'ownerships',
                'instruments',
                'holdings',
                'transactions',
                'cash_accounts',
                'cash_movements',
                'reconciliation_findings',
                'audit_log',
            ]) {
                expect(() => raw.prepare(`DELETE FROM ${table}`).run()).toThrow(
                    /retained|append-only/,
                );
            }
        } finally {
            raw.close();
        }
    });
});

describe('family-office store backup and restore', () => {
    it('round-trips backup -> restore to identical verified state', async () => {
        const root = await tempRoot();
        const store = openStore(root);
        const fixture = seedHousehold(store);
        store.setOwnership(fixture.memberId, fixture.accountId, 10000);
        store.recordTransaction({
            accountId: fixture.accountId,
            instrumentId: fixture.instrumentId,
            kind: 'buy',
            quantity: 10,
            amountPaise: 100_000,
            tradeDate: '2026-01-02',
            idempotencyKey: 'backup-1',
            source: 'synthetic-statement',
        });
        store.recordCashMovement({
            cashAccountId: fixture.cashAccountId,
            direction: 'in',
            amountPaise: 25_000,
            kind: 'deposit',
            occurredAt: '2026-01-02T00:00:00.000Z',
            idempotencyKey: 'backup-cash-1',
            source: 'synthetic-statement',
        });
        store.recordFinding({
            accountId: fixture.accountId,
            severity: 'info',
            kind: 'note',
            detail: { note: 'Synthetic finding.' },
        });
        const portfolio = store.createPaperPortfolio({ name: 'Paper One', config: {} });
        const snapshot = store.storePaperPortfolioSnapshot(
            portfolio.id,
            buyFillReport('paper-1', 10),
        );
        const research = store.storeResearchRecord({
            id: 'research-1',
            title: 'Screen',
            kind: 'screen',
            recordedAt: '2026-01-05T00:00:00.000Z',
        });
        store.registerBacktestRun({
            runDigest: digest,
            configurationId: 'run-1',
            engineVersion: 'simulation-v2-next-bar-open',
        });
        const before = store.exportState();
        const backupPath = join(root, 'backups', 'family-office-backup.json');
        const summary = store.createBackup(backupPath);
        expect(summary.schemaVersion).toBe(3);
        expect(summary.artifactCount).toBe(2);
        expect(summary.rowCounts['transactions']).toBe(1);
        expect(() => store.createBackup(backupPath)).toThrow(/already exists/);
        const restored = FamilyOfficeStore.restoreBackup(backupPath, {
            catalogPath: join(root, 'restored', 'family-office.sqlite'),
            artifactDirectory: join(root, 'restored-artifacts'),
            repositoryRoot: join(root, 'repo'),
        });
        expect(restored.bundleDigest).toBe(summary.bundleDigest);
        expect(restored.rowCounts['transactions']).toBe(1);
        const reopened = new FamilyOfficeStore({
            catalogPath: join(root, 'restored', 'family-office.sqlite'),
            artifactDirectory: join(root, 'restored-artifacts'),
            repositoryRoot: join(root, 'repo'),
        });
        stores.push(reopened);
        expect(reopened.exportState()).toEqual(before);
        expect(reopened.verifyIntegrity().ok).toBe(true);
        expect(reopened.getPaperPortfolioSnapshot(snapshot.digest)?.stored.version).toBe(1);
        expect(reopened.getResearchRecord(research.digest)?.record['title']).toBe('Screen');
        expect(reopened.getCashAccount(fixture.cashAccountId)?.balancePaise).toBe(1_025_000);
        expect(reopened.getAuditLog().length).toBe(store.getAuditLog().length);
    });

    it('refuses restore into an existing catalog and refuses tampered bundles', async () => {
        const root = await tempRoot();
        const store = openStore(root);
        seedHousehold(store);
        const backupPath = join(root, 'backups', 'family-office-backup.json');
        store.createBackup(backupPath);
        expect(() =>
            FamilyOfficeStore.restoreBackup(backupPath, {
                catalogPath: store.getStatus().catalogPath,
                artifactDirectory: join(root, 'other-artifacts'),
                repositoryRoot: join(root, 'repo'),
            }),
        ).toThrow(/already exists/);
        const parsed = JSON.parse(await readFile(backupPath, 'utf8')) as Record<string, unknown>;
        (parsed['tables'] as Record<string, unknown[]>)['users'] = [];
        await writeFile(join(root, 'tampered.json'), JSON.stringify(parsed), 'utf8');
        expect(() =>
            FamilyOfficeStore.restoreBackup(join(root, 'tampered.json'), {
                catalogPath: join(root, 'tampered-store', 'family-office.sqlite'),
                artifactDirectory: join(root, 'tampered-artifacts'),
                repositoryRoot: join(root, 'repo'),
            }),
        ).toThrow(/digest/);
    });
});
