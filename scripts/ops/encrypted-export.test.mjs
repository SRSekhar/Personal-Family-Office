import { assertPrivateFilePermissions } from '../tests/private-file-permissions.mjs';
import { execFile } from 'node:child_process';
import { Buffer } from 'node:buffer';
import { mkdtemp, readFile, readdir, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import {
    decryptEnvelope,
    encryptBytes,
    inspectVerifiedPlaintext,
    ENCRYPTED_EXPORT_FORMAT,
} from './encrypted-export.mjs';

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
        await assertPrivateFilePermissions(encrypted, true);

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
        await assertPrivateFilePermissions(output, true);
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

    it('verify FAILS non-backup JSON instead of passing a decrypt-only drill', async () => {
        const directory = await tempDir();
        const input = join(directory, 'note.json');
        const encrypted = join(directory, 'note.json.pfoenc');
        await writeFile(input, JSON.stringify({ hello: 'synthetic' }), 'utf8');
        expect((await runCli(['encrypt', '--in', input, '--out', encrypted])).code).toBe(0);

        const verified = await runCli(['verify', '--in', encrypted]);
        expect(verified.code).not.toBe(0);
        expect(verified.stdout).not.toContain('PASS verify');
        expect(verified.stdout).toContain('not a portable workspace backup');
        expect(verified.stderr).toBe('');

        const verifiedJson = await runCli(['verify', '--in', encrypted, '--json']);
        expect(verifiedJson.code).not.toBe(0);
        const report = JSON.parse(verifiedJson.stdout);
        expect(report.ok).toBe(false);
        expect(report.backup.note).toContain('not a portable workspace backup');
    }, 60000);

    it('only a plaintext parse SyntaxError means not-JSON; validator SyntaxError fails', async () => {
        const notJson = await inspectVerifiedPlaintext(Buffer.from('not json at all', 'utf8'));
        expect(notJson.ok).toBe(false);
        expect(notJson.backup.note).toContain('not JSON');

        const brokenValidator = await inspectVerifiedPlaintext(
            Buffer.from(JSON.stringify({ schemaVersion: 16 }), 'utf8'),
            async () => {
                throw new SyntaxError('synthetic validator load failure');
            },
        );
        expect(brokenValidator.ok).toBe(false);
        expect(brokenValidator.backup.note).toContain('backup validation failed');
    });

    it('redacts --passphrase=<value> and unknown flag values, and rejects unknown commands', async () => {
        const secret = 'synthetic-secret-value';
        const passphraseEquals = await runCli([
            'encrypt',
            '--in',
            'in.json',
            '--out',
            'out.pfoenc',
            `--passphrase=${secret}`,
        ]);
        expect(passphraseEquals.code).toBe(2);
        expect(passphraseEquals.stderr).toContain('process listings');
        expect(passphraseEquals.stderr).not.toContain(secret);

        const unknownFlag = await runCli(['encrypt', `--bogus=${secret}`]);
        expect(unknownFlag.code).toBe(2);
        expect(unknownFlag.stderr).toContain('--bogus=<redacted>');
        expect(unknownFlag.stderr).not.toContain(secret);

        const unknownCommand = await runCli(['encrpyt']);
        expect(unknownCommand.code).toBe(2);
        expect(unknownCommand.stderr).toContain('Unknown command');

        const help = await runCli(['--help']);
        expect(help.code).toBe(0);
        expect(help.stdout).toContain('Usage:');
    }, 60000);

    it('refuses same input/output even with --force, including symlink aliases', async () => {
        const directory = await tempDir();
        const input = join(directory, 'backup.json');
        const original = JSON.stringify(BACKUP);
        await writeFile(input, original, 'utf8');

        const samePath = await runCli(['encrypt', '--in', input, '--out', input, '--force']);
        expect(samePath.code).not.toBe(0);
        expect(samePath.stderr).toContain('same file');
        expect(await readFile(input, 'utf8')).toBe(original);

        const alias = join(directory, 'alias.json');
        await symlink(input, alias);
        const symlinkAlias = await runCli(['encrypt', '--in', input, '--out', alias, '--force']);
        expect(symlinkAlias.code).not.toBe(0);
        expect(symlinkAlias.stderr).toContain('same file');
        expect(await readFile(input, 'utf8')).toBe(original);

        const encrypted = join(directory, 'backup.json.pfoenc');
        expect((await runCli(['encrypt', '--in', input, '--out', encrypted])).code).toBe(0);
        const envelopeBefore = await readFile(encrypted, 'utf8');
        const decryptSame = await runCli([
            'decrypt',
            '--in',
            encrypted,
            '--out',
            encrypted,
            '--force',
        ]);
        expect(decryptSame.code).not.toBe(0);
        expect(decryptSame.stderr).toContain('same file');
        expect(await readFile(encrypted, 'utf8')).toBe(envelopeBefore);
    }, 60000);
});

it('publishes exactly one competing CLI output and allows explicit replacement', async () => {
    const dir = await tempDir();
    const out = join(dir, 'winner.enc');
    const inputs = [JSON.stringify(BACKUP), JSON.stringify(BACKUP, null, 2)];
    const args = inputs.map((_, i) => ['encrypt', '--in', join(dir, i + '.json'), '--out', out]);
    await Promise.all(args.map((a, i) => writeFile(a[2], inputs[i])));
    const results = await Promise.all(args.map(a => runCli(a)));
    expect(results.filter(r => r.code === 0)).toHaveLength(1);
    const loser = results.findIndex(r => r.code !== 0);
    expect(results[loser].stderr).toMatch(/already exists/);
    const plaintext = async () => (await decryptEnvelope(
        JSON.parse(await readFile(out, 'utf8')), PASSPHRASE)).toString();
    expect(await plaintext()).toBe(inputs[1 - loser]);
    expect((await runCli([...args[loser], '--force'])).code).toBe(0);
    expect(await plaintext()).toBe(inputs[loser]);
}, 120000);

it('preserves an existing forced destination if staging ACL setup fails', async () => {
    const dir = await tempDir();
    const input = join(dir, 'input.json');
    const output = join(dir, 'existing.enc');
    await writeFile(input, JSON.stringify(BACKUP));
    await writeFile(output, 'preserved');
    const preload = join(dir, 'deny.cjs');
    await writeFile(preload, `
        process.env.SystemRoot ||= '/windows';
        Object.defineProperty(process, 'platform', { value: 'win32' });
        require('node:child_process').execFileSync = name => {
            if (name.endsWith('whoami.exe')) return 'S-1-5-18';
            throw Error('export ACL denied');
        };
        require('node:module').syncBuiltinESMExports();
    `);
    const result = await runCli(['encrypt', '--in', input, '--out', output, '--force'], {
        NODE_OPTIONS: '--require=' + JSON.stringify(preload.replaceAll('\\', '/')),
    });
    expect(result.code).toBe(1);
    expect(result.stderr).toContain('export ACL denied');
    expect(await readFile(output, 'utf8')).toBe('preserved');
    expect((await readdir(dir)).sort()).toEqual(['deny.cjs', 'existing.enc', 'input.json']);
}, 30000);
