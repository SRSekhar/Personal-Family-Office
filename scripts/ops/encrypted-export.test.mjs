import { execFile } from 'node:child_process';
import { Buffer } from 'node:buffer';
import { mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { decryptEnvelope, encryptBytes, ENCRYPTED_EXPORT_FORMAT } from './encrypted-export.mjs';

const CLI = join(dirname(fileURLToPath(import.meta.url)), 'encrypted-export.mjs');
const PASSPHRASE = 'correct horse battery staple 9A';
const temporaryDirectories = [];
afterEach(async () => {
    await Promise.all(
        temporaryDirectories
            .splice(0)
            .map((directory) => rm(directory, { recursive: true, force: true })),
    );
});

async function tempDir() {
    const directory = await mkdtemp(join(tmpdir(), 'pfo-encrypted-export-'));
    temporaryDirectories.push(directory);
    return directory;
}

function runCli(args, env = {}) {
    return new Promise((resolvePromise) => {
        execFile(
            process.execPath,
            [CLI, ...args],
            {
                timeout: 120000,
                env: { ...process.env, PFO_EXPORT_PASSPHRASE: PASSPHRASE, ...env },
            },
            (error, stdout, stderr) => {
                resolvePromise({
                    code: error ? (typeof error.code === 'number' ? error.code : 1) : 0,
                    stdout,
                    stderr,
                });
            },
        );
    });
}

// Minimal schema-v16 portable backup fixture (synthetic).
const BACKUP = {
    schemaVersion: 16,
    currency: 'INR',
    exportedAt: '2026-12-19T00:00:00.000Z',
    records: [{ id: 'r1', name: 'Savings', category: 'Cash', type: 'asset', value: 1000 }],
    goals: [],
    cashFlowEntries: [],
    budgets: [],
    historicalSnapshots: [],
    investmentAccounts: [],
    investmentInstruments: [],
    investmentTransactions: [],
    investmentValuations: [],
    investmentCashAccounts: [],
    investmentCashMovements: [],
    investmentCashTransfers: [],
    investmentCashStatements: [],
    investmentAllocationPolicies: [],
    investmentConcentrationPolicies: [],
    investmentExposureClassifications: [],
    investmentExposurePolicies: [],
    investmentDrawdownSnapshots: [],
    investmentDrawdownCalendars: [],
    investmentStatementEvidence: [],
    familyMembers: [],
    familyInstitutions: [],
    familyAccounts: [],
    familyManualHoldings: [],
    familyLiabilities: [],
    ledgerImportTemplates: [],
    ledgerPendingReviewQueue: [],
    ledgerReconciliationHistory: [],
    investmentCorporateActions: [],
    accountLinks: [],
    ledgerCorrectionProposals: [],
    ledgerReconciliationFindings: [],
    investmentLedgerImportOutcomes: [],
};

// scrypt at production parameters takes a noticeable fraction of a
// second per derivation; CLI tests spawn real processes. 60 s budgets
// follow the ops-test convention and change no assertion.
describe('encrypted export', () => {
    it('round-trips bytes and binds the header as authenticated data', async () => {
        const plaintext = Buffer.from(JSON.stringify(BACKUP), 'utf8');
        const envelope = await encryptBytes(plaintext, PASSPHRASE);
        expect(envelope.format).toBe(ENCRYPTED_EXPORT_FORMAT);
        expect(envelope.kdf).toMatchObject({ name: 'scrypt', N: 131072, r: 8, p: 1 });
        expect(JSON.stringify(envelope)).not.toContain(PASSPHRASE);
        expect(JSON.stringify(envelope)).not.toContain('Savings');
        const restored = await decryptEnvelope(envelope, PASSPHRASE);
        expect(restored.equals(plaintext)).toBe(true);

        const tamperedHeader = JSON.parse(JSON.stringify(envelope));
        tamperedHeader.createdAt = '2020-01-01T00:00:00.000Z';
        await expect(decryptEnvelope(tamperedHeader, PASSPHRASE)).rejects.toThrow(
            /wrong passphrase or the export has been tampered/u,
        );
        const tamperedCiphertext = JSON.parse(JSON.stringify(envelope));
        const bytes = Buffer.from(tamperedCiphertext.ciphertext, 'base64');
        bytes[0] ^= 1;
        tamperedCiphertext.ciphertext = bytes.toString('base64');
        await expect(decryptEnvelope(tamperedCiphertext, PASSPHRASE)).rejects.toThrow(
            /wrong passphrase or the export has been tampered/u,
        );
    }, 60000);

    it('refuses weak passphrases and hostile KDF parameters', async () => {
        await expect(encryptBytes(Buffer.from('x'), 'short')).rejects.toThrow(/at least 12/u);
        const envelope = await encryptBytes(Buffer.from('payload'), PASSPHRASE);
        const hostile = JSON.parse(JSON.stringify(envelope));
        hostile.kdf.N = 2 ** 30;
        await expect(decryptEnvelope(hostile, PASSPHRASE)).rejects.toThrow(
            /outside accepted bounds/u,
        );
        const downgraded = JSON.parse(JSON.stringify(envelope));
        downgraded.kdf.N = 1024;
        await expect(decryptEnvelope(downgraded, PASSPHRASE)).rejects.toThrow(
            /outside accepted bounds/u,
        );
    }, 60000);

    it('refuses unknown envelope fields, excess KDF work and non-canonical base64', async () => {
        const envelope = await encryptBytes(Buffer.from('payload'), PASSPHRASE);
        const clone = () => JSON.parse(JSON.stringify(envelope));
        const unknownTop = clone();
        unknownTop.comment = 'smuggled';
        await expect(decryptEnvelope(unknownTop, PASSPHRASE)).rejects.toThrow(
            /unknown field comment/,
        );
        const unknownKdf = clone();
        unknownKdf.kdf.extra = 1;
        await expect(decryptEnvelope(unknownKdf, PASSPHRASE)).rejects.toThrow(
            /unknown field extra/,
        );
        const unknownCipher = clone();
        unknownCipher.cipher.iv = unknownCipher.cipher.nonce;
        await expect(decryptEnvelope(unknownCipher, PASSPHRASE)).rejects.toThrow(
            /unknown field iv/,
        );
        // Memory stays in bounds (128*N*r) but total work N*r*p is 8x
        // the written parameters: refused before derivation.
        const heavyWork = clone();
        heavyWork.kdf.p = 8;
        await expect(decryptEnvelope(heavyWork, PASSPHRASE)).rejects.toThrow(
            /outside accepted bounds/,
        );
        const nonCanonical = clone();
        nonCanonical.kdf.salt = nonCanonical.kdf.salt.replace(/.$/, ' ');
        await expect(decryptEnvelope(nonCanonical, PASSPHRASE)).rejects.toThrow(/malformed/);
    }, 60000);

    it('verify validates against INR, not the payload currency claim', async () => {
        const directory = await tempDir();
        const input = join(directory, 'backup.json');
        const encrypted = join(directory, 'backup.json.pfoenc');
        await writeFile(input, JSON.stringify({ ...BACKUP, currency: 'USD' }), 'utf8');
        expect((await runCli(['encrypt', '--in', input, '--out', encrypted])).code).toBe(0);
        const verified = await runCli(['verify', '--in', encrypted, '--json']);
        expect(verified.code).toBe(1);
        const report = JSON.parse(verified.stdout);
        expect(report.ok).toBe(false);
        expect(report.backup.note).toMatch(/currency must be INR/);
    }, 60000);

    it('CLI encrypts, verifies as an in-memory drill, and decrypts', async () => {
        const directory = await tempDir();
        const input = join(directory, 'backup.json');
        const encrypted = join(directory, 'backup.json.pfoenc');
        const output = join(directory, 'restored.json');
        await writeFile(input, JSON.stringify(BACKUP), 'utf8');

        const encryptedRun = await runCli(['encrypt', '--in', input, '--out', encrypted]);
        expect(encryptedRun.code).toBe(0);
        expect(encryptedRun.stdout).not.toContain(PASSPHRASE);
        expect((await stat(encrypted)).mode & 0o777).toBe(0o600);

        const verified = await runCli(['verify', '--in', encrypted, '--json']);
        expect(verified.code).toBe(0);
        const report = JSON.parse(verified.stdout);
        expect(report.ok).toBe(true);
        expect(report.backup.schemaVersion).toBe(16);
        expect(report.backup.recordCount).toBe(1);
        // Verify writes nothing: only the two files we created exist.
        expect((await readdir(directory)).sort()).toEqual(['backup.json', 'backup.json.pfoenc']);

        const decrypted = await runCli(['decrypt', '--in', encrypted, '--out', output]);
        expect(decrypted.code).toBe(0);
        expect(JSON.parse(await readFile(output, 'utf8'))).toEqual(BACKUP);
        expect((await stat(output)).mode & 0o777).toBe(0o600);
    }, 60000);

    it('wrong passphrase fails closed and leaves no output file', async () => {
        const directory = await tempDir();
        const input = join(directory, 'backup.json');
        const encrypted = join(directory, 'backup.json.pfoenc');
        const output = join(directory, 'restored.json');
        await writeFile(input, JSON.stringify(BACKUP), 'utf8');
        expect((await runCli(['encrypt', '--in', input, '--out', encrypted])).code).toBe(0);

        const wrong = await runCli(['decrypt', '--in', encrypted, '--out', output], {
            PFO_EXPORT_PASSPHRASE: 'wrong passphrase entirely',
        });
        expect(wrong.code).toBe(1);
        expect(wrong.stderr).toContain('wrong passphrase or the export has been tampered');
        expect(wrong.stderr).not.toContain('wrong passphrase entirely');
        await expect(stat(output)).rejects.toMatchObject({ code: 'ENOENT' });
        // No temp litter either.
        expect((await readdir(directory)).sort()).toEqual(['backup.json', 'backup.json.pfoenc']);
    }, 60000);

    it('refuses overwrite without --force and refuses passphrase arguments', async () => {
        const directory = await tempDir();
        const input = join(directory, 'backup.json');
        const encrypted = join(directory, 'backup.json.pfoenc');
        await writeFile(input, JSON.stringify(BACKUP), 'utf8');
        expect((await runCli(['encrypt', '--in', input, '--out', encrypted])).code).toBe(0);
        const again = await runCli(['encrypt', '--in', input, '--out', encrypted]);
        expect(again.code).toBe(1);
        expect(again.stderr).toContain('refusing to overwrite');
        const forced = await runCli(['encrypt', '--in', input, '--out', encrypted, '--force']);
        expect(forced.code).toBe(0);

        const argvPassphrase = await runCli([
            'encrypt',
            '--in',
            input,
            '--out',
            join(directory, 'other.pfoenc'),
            '--passphrase',
            PASSPHRASE,
        ]);
        expect(argvPassphrase.code).toBe(2);
        expect(argvPassphrase.stderr).toContain('process listings');
    }, 60000);
});
