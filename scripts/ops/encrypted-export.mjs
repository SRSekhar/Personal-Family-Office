#!/usr/bin/env node
/**
 * Encrypted export for PFO OS portable backups (owner ruling 9A).
 *
 * Encrypts a portable JSON export (or any local file) into a
 * passphrase-protected envelope the owner can store on independent
 * media. Local only: nothing is uploaded anywhere.
 *
 * Cryptography — Node.js built-ins only, no new dependency:
 * - Key derivation: scrypt (RFC 7914), N=2^17, r=8, p=1 (OWASP
 *   recommended parameters), 16-byte random salt, 32-byte key.
 * - Cipher: AES-256-GCM, 12-byte random nonce, 16-byte auth tag.
 * - The envelope header (format, version, KDF parameters, salt,
 *   nonce, created-at) is bound as GCM additional authenticated
 *   data, so tampering with any header field fails decryption.
 *
 * Passphrase handling:
 * - Never accepted as a command-line argument (visible in process
 *   listings), never written to disk, never logged, never included
 *   in the envelope or in any report.
 * - Supplied via an environment variable (default
 *   PFO_EXPORT_PASSPHRASE, rename with --passphrase-env) or, on an
 *   interactive terminal, a no-echo prompt. Encryption asks twice.
 * - Minimum length 12 characters; shorter is refused.
 * - Derived key and passphrase buffers are zeroed after use.
 *
 * Fail-closed behaviour:
 * - Wrong passphrase or any tampering: generic authentication
 *   failure, no output file is created or left behind.
 * - Existing output files are never overwritten without --force.
 * - Outputs are written atomically (temp file in the same
 *   directory, fsync, rename) with mode 0600.
 * - KDF parameters in a presented envelope are bounds-checked
 *   before derivation so a hostile envelope cannot force unbounded
 *   memory/CPU work.
 *
 * Usage:
 *   node scripts/ops/encrypted-export.mjs encrypt --in <file> --out <file.pfoenc>
 *   node scripts/ops/encrypted-export.mjs decrypt --in <file.pfoenc> --out <file>
 *   node scripts/ops/encrypted-export.mjs verify  --in <file.pfoenc> [--json]
 * Options: --passphrase-env <NAME>  --force
 *
 * `verify` decrypts in memory only and, when the plaintext is a
 * portable workspace backup, runs the same per-record validator
 * restore uses. It writes nothing: it is the restore drill for an
 * encrypted export.
 */

import { Buffer } from 'node:buffer';
import {
    createCipheriv,
    createDecipheriv,
    randomBytes,
    scrypt,
    timingSafeEqual,
} from 'node:crypto';
import { open, readFile, rename, rm, stat } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import process from 'node:process';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

const scryptAsync = promisify(scrypt);

export const ENCRYPTED_EXPORT_FORMAT = 'PFO-ENCRYPTED-EXPORT';
export const ENCRYPTED_EXPORT_VERSION = 1;
const KDF = { name: 'scrypt', N: 131072, r: 8, p: 1, keyBytes: 32, saltBytes: 16 };
const NONCE_BYTES = 12;
const TAG_BYTES = 16;
const MIN_PASSPHRASE_LENGTH = 12;
// Refuse envelopes whose declared KDF work is outside sane bounds:
// memory is roughly 128 * N * r bytes for scrypt.
const KDF_BOUNDS = {
    minN: 16384,
    maxN: 1048576,
    maxR: 16,
    maxP: 8,
    maxMemoryBytes: 512 * 1024 * 1024,
};
// Portable exports are capped by the 10 MiB workspace payload limit;
// allow generous headroom but refuse absurd inputs rather than
// buffering unbounded data.
const MAX_PLAINTEXT_BYTES = 256 * 1024 * 1024;

export class EncryptedExportError extends Error {}

function usageError(message) {
    const error = new EncryptedExportError(message);
    error.usage = true;
    return error;
}

function assertPassphrase(passphrase) {
    if (typeof passphrase !== 'string' || passphrase.length < MIN_PASSPHRASE_LENGTH) {
        throw new EncryptedExportError(
            `Passphrase must be at least ${MIN_PASSPHRASE_LENGTH} characters.`,
        );
    }
}

function headerAad(header) {
    // Canonical AAD: fixed field order, so encrypt and decrypt agree
    // byte-for-byte regardless of JSON key order in the file.
    return Buffer.from(
        JSON.stringify([
            header.format,
            header.version,
            header.createdAt,
            header.kdf.name,
            header.kdf.N,
            header.kdf.r,
            header.kdf.p,
            header.kdf.salt,
            header.cipher.name,
            header.cipher.nonce,
        ]),
        'utf8',
    );
}

async function deriveKey(passphrase, salt, params) {
    const memory = 128 * params.N * params.r;
    const key = await scryptAsync(Buffer.from(passphrase, 'utf8'), salt, KDF.keyBytes, {
        N: params.N,
        r: params.r,
        p: params.p,
        maxmem: Math.max(64 * 1024 * 1024, memory + 32 * 1024 * 1024),
    });
    return key;
}

/** Encrypt bytes into a JSON envelope object. Passphrase is not retained. */
export async function encryptBytes(plaintext, passphrase, { createdAt = new Date() } = {}) {
    assertPassphrase(passphrase);
    if (!Buffer.isBuffer(plaintext) || plaintext.byteLength === 0) {
        throw new EncryptedExportError('Nothing to encrypt: input is empty.');
    }
    if (plaintext.byteLength > MAX_PLAINTEXT_BYTES) {
        throw new EncryptedExportError('Input exceeds the encrypted-export size limit.');
    }
    const salt = randomBytes(KDF.saltBytes);
    const nonce = randomBytes(NONCE_BYTES);
    const header = {
        format: ENCRYPTED_EXPORT_FORMAT,
        version: ENCRYPTED_EXPORT_VERSION,
        createdAt: createdAt.toISOString(),
        kdf: { name: KDF.name, N: KDF.N, r: KDF.r, p: KDF.p, salt: salt.toString('base64') },
        cipher: { name: 'aes-256-gcm', nonce: nonce.toString('base64') },
    };
    const key = await deriveKey(passphrase, salt, KDF);
    try {
        const cipher = createCipheriv('aes-256-gcm', key, nonce, { authTagLength: TAG_BYTES });
        cipher.setAAD(headerAad(header));
        const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
        return {
            ...header,
            cipher: { ...header.cipher, tag: cipher.getAuthTag().toString('base64') },
            ciphertext: ciphertext.toString('base64'),
        };
    } finally {
        key.fill(0);
    }
}

function decodeBase64(value, label, expectedBytes = null) {
    if (typeof value !== 'string' || value.length === 0 || !/^[A-Za-z0-9+/]+={0,2}$/u.test(value)) {
        throw new EncryptedExportError(`Envelope ${label} is malformed.`);
    }
    const bytes = Buffer.from(value, 'base64');
    if (expectedBytes !== null && bytes.byteLength !== expectedBytes) {
        throw new EncryptedExportError(`Envelope ${label} has an unexpected length.`);
    }
    return bytes;
}

function validateEnvelope(envelope) {
    if (!envelope || typeof envelope !== 'object' || Array.isArray(envelope)) {
        throw new EncryptedExportError('Envelope is not a JSON object.');
    }
    if (envelope.format !== ENCRYPTED_EXPORT_FORMAT) {
        throw new EncryptedExportError('Not a PFO OS encrypted export.');
    }
    if (envelope.version !== ENCRYPTED_EXPORT_VERSION) {
        throw new EncryptedExportError(
            `Unsupported encrypted-export version ${String(envelope.version)}.`,
        );
    }
    if (typeof envelope.createdAt !== 'string' || Number.isNaN(Date.parse(envelope.createdAt))) {
        throw new EncryptedExportError('Envelope createdAt is malformed.');
    }
    const { kdf, cipher } = envelope;
    if (!kdf || kdf.name !== 'scrypt' || !cipher || cipher.name !== 'aes-256-gcm') {
        throw new EncryptedExportError('Envelope declares an unsupported KDF or cipher.');
    }
    const { N, r, p } = kdf;
    const isPowerOfTwo = Number.isInteger(N) && N > 0 && (N & (N - 1)) === 0;
    if (
        !isPowerOfTwo ||
        N < KDF_BOUNDS.minN ||
        N > KDF_BOUNDS.maxN ||
        !Number.isInteger(r) ||
        r < 1 ||
        r > KDF_BOUNDS.maxR ||
        !Number.isInteger(p) ||
        p < 1 ||
        p > KDF_BOUNDS.maxP ||
        128 * N * r > KDF_BOUNDS.maxMemoryBytes
    ) {
        throw new EncryptedExportError('Envelope KDF parameters are outside accepted bounds.');
    }
    return {
        salt: decodeBase64(kdf.salt, 'salt', KDF.saltBytes),
        nonce: decodeBase64(cipher.nonce, 'nonce', NONCE_BYTES),
        tag: decodeBase64(cipher.tag, 'auth tag', TAG_BYTES),
        ciphertext: decodeBase64(envelope.ciphertext, 'ciphertext'),
    };
}

/**
 * Decrypt an envelope object. Wrong passphrase and tampering are
 * indistinguishable by design and both fail closed with the same
 * generic message.
 */
export async function decryptEnvelope(envelope, passphrase) {
    assertPassphrase(passphrase);
    const { salt, nonce, tag, ciphertext } = validateEnvelope(envelope);
    if (ciphertext.byteLength > MAX_PLAINTEXT_BYTES) {
        throw new EncryptedExportError('Envelope exceeds the encrypted-export size limit.');
    }
    const key = await deriveKey(passphrase, salt, envelope.kdf);
    try {
        const decipher = createDecipheriv('aes-256-gcm', key, nonce, {
            authTagLength: TAG_BYTES,
        });
        decipher.setAAD(headerAad(envelope));
        decipher.setAuthTag(tag);
        return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    } catch {
        throw new EncryptedExportError(
            'Decryption failed: wrong passphrase or the export has been tampered with.',
        );
    } finally {
        key.fill(0);
    }
}

/** Constant-time passphrase confirmation check for the prompt path. */
export function passphrasesMatch(first, second) {
    const a = Buffer.from(String(first), 'utf8');
    const b = Buffer.from(String(second), 'utf8');
    const match = a.byteLength === b.byteLength && timingSafeEqual(a, b);
    a.fill(0);
    b.fill(0);
    return match;
}

async function writeAtomically(path, bytes, { force }) {
    const directory = dirname(resolve(path));
    const temporary = join(
        directory,
        `.pfo-encrypted-export-${process.pid}-${randomBytes(6).toString('hex')}.tmp`,
    );
    let handle;
    try {
        handle = await open(temporary, 'wx', 0o600);
        await handle.writeFile(bytes);
        await handle.sync();
        await handle.close();
        handle = null;
        if (!force) {
            // link(2)-style no-clobber is not portable through fs
            // promises rename; check-then-rename within the same
            // directory is the documented best effort, and the temp
            // file is removed on refusal.
            try {
                await stat(path);
                throw new EncryptedExportError(
                    `Output ${basename(path)} already exists; refusing to overwrite (use --force).`,
                );
            } catch (error) {
                if (error instanceof EncryptedExportError) throw error;
                if (error?.code !== 'ENOENT') throw error;
            }
        }
        await rename(temporary, path);
    } finally {
        if (handle) await handle.close().catch(() => {});
        await rm(temporary, { force: true }).catch(() => {});
    }
}

function promptPassphrase(label) {
    return new Promise((resolvePromise, rejectPromise) => {
        const stdin = process.stdin;
        if (!stdin.isTTY) {
            rejectPromise(
                usageError(
                    'No passphrase available: set the passphrase environment variable or run interactively.',
                ),
            );
            return;
        }
        process.stderr.write(label);
        stdin.setRawMode(true);
        stdin.resume();
        stdin.setEncoding('utf8');
        let value = '';
        const cleanup = () => {
            stdin.setRawMode(false);
            stdin.pause();
            stdin.removeListener('data', onData);
            process.stderr.write('\n');
        };
        const onData = (chunk) => {
            for (const char of chunk) {
                if (char === '\r' || char === '\n') {
                    cleanup();
                    resolvePromise(value);
                    return;
                }
                if (char === '\u0003') {
                    cleanup();
                    rejectPromise(usageError('Aborted.'));
                    return;
                }
                if (char === '\u007f' || char === '\b') value = value.slice(0, -1);
                else value += char;
            }
        };
        stdin.on('data', onData);
    });
}

async function obtainPassphrase(envName, { confirm }) {
    const fromEnv = process.env[envName];
    if (typeof fromEnv === 'string' && fromEnv.length > 0) return fromEnv;
    const first = await promptPassphrase('Passphrase: ');
    if (confirm) {
        const second = await promptPassphrase('Confirm passphrase: ');
        if (!passphrasesMatch(first, second)) {
            throw new EncryptedExportError('Passphrases do not match; nothing was written.');
        }
    }
    return first;
}

function parseArgs(argv) {
    const [command, ...rest] = argv;
    if (!['encrypt', 'decrypt', 'verify'].includes(command)) {
        throw usageError('help');
    }
    const args = {
        command,
        input: null,
        output: null,
        passphraseEnv: 'PFO_EXPORT_PASSPHRASE',
        force: false,
        json: false,
    };
    for (let i = 0; i < rest.length; i += 1) {
        const arg = rest[i];
        const takeValue = (name) => {
            const value = rest[i + 1];
            if (value === undefined || value.startsWith('--')) {
                throw usageError(`${name} requires a value.`);
            }
            i += 1;
            return value;
        };
        if (arg === '--in') args.input = takeValue(arg);
        else if (arg === '--out') args.output = takeValue(arg);
        else if (arg === '--passphrase-env') args.passphraseEnv = takeValue(arg);
        else if (arg === '--force') args.force = true;
        else if (arg === '--json') args.json = true;
        else if (arg === '--passphrase') {
            throw usageError(
                '--passphrase is refused: passphrases must not appear in process listings. Use --passphrase-env or the interactive prompt.',
            );
        } else throw usageError(`Unknown argument: ${arg}`);
    }
    if (!args.input) throw usageError('--in is required.');
    if (command !== 'verify' && !args.output) throw usageError('--out is required.');
    if (command === 'verify' && args.output)
        throw usageError('verify writes nothing; --out is not accepted.');
    return args;
}

const HELP = `Encrypted export for PFO OS portable backups (local only, no upload).

Usage:
  node scripts/ops/encrypted-export.mjs encrypt --in <file> --out <file.pfoenc>
  node scripts/ops/encrypted-export.mjs decrypt --in <file.pfoenc> --out <file>
  node scripts/ops/encrypted-export.mjs verify  --in <file.pfoenc> [--json]
Options:
  --passphrase-env <NAME>  Environment variable holding the passphrase
                           (default PFO_EXPORT_PASSPHRASE). Without it,
                           an interactive no-echo prompt is used.
  --force                  Overwrite an existing output file.
Passphrases are never accepted as arguments, stored, or logged.
`;

async function readEnvelope(path) {
    let text;
    try {
        text = await readFile(path, 'utf8');
    } catch (error) {
        throw new EncryptedExportError(
            `Cannot read ${basename(path)}: ${error instanceof Error ? error.message : String(error)}`,
        );
    }
    try {
        return JSON.parse(text);
    } catch {
        throw new EncryptedExportError('Input is not a PFO OS encrypted export (not JSON).');
    }
}

async function main(argv) {
    let args;
    try {
        args = parseArgs(argv);
    } catch (error) {
        if (error?.message === 'help') {
            process.stdout.write(HELP);
            return 0;
        }
        process.stderr.write(`Usage error: ${error.message}\n`);
        return 2;
    }
    try {
        if (args.command === 'encrypt') {
            const plaintext = await readFile(args.input);
            const passphrase = await obtainPassphrase(args.passphraseEnv, { confirm: true });
            const envelope = await encryptBytes(plaintext, passphrase);
            await writeAtomically(
                args.output,
                Buffer.from(JSON.stringify(envelope, null, 2) + '\n', 'utf8'),
                { force: args.force },
            );
            process.stdout.write(
                `Encrypted ${basename(args.input)} (${plaintext.byteLength} bytes) -> ${basename(args.output)}. ` +
                    'Store the passphrase separately; without it this export cannot be recovered.\n',
            );
            return 0;
        }
        const envelope = await readEnvelope(args.input);
        const passphrase = await obtainPassphrase(args.passphraseEnv, { confirm: false });
        const plaintext = await decryptEnvelope(envelope, passphrase);
        if (args.command === 'decrypt') {
            await writeAtomically(args.output, plaintext, { force: args.force });
            process.stdout.write(
                `Decrypted ${basename(args.input)} -> ${basename(args.output)} (${plaintext.byteLength} bytes). ` +
                    'The plaintext is unencrypted household data; protect or delete it after restore.\n',
            );
            return 0;
        }
        // verify: in-memory restore drill, writes nothing.
        const report = {
            ok: true,
            format: envelope.format,
            version: envelope.version,
            createdAt: envelope.createdAt,
            plaintextBytes: plaintext.byteLength,
            backup: null,
        };
        try {
            const payload = JSON.parse(plaintext.toString('utf8'));
            if (payload && typeof payload === 'object' && 'schemaVersion' in payload) {
                const { validateBackupPayload, summarizeValidatedBackup } =
                    await import('../../apps/dashboard/backup.js');
                const validated = validateBackupPayload(payload, payload.currency ?? 'INR');
                report.backup = {
                    schemaVersion: payload.schemaVersion,
                    ...summarizeValidatedBackup(validated),
                };
            }
        } catch (error) {
            if (error instanceof SyntaxError) {
                report.backup = { note: 'Plaintext is not JSON; decrypted successfully only.' };
            } else {
                report.ok = false;
                report.backup = {
                    note: `Decrypted, but backup validation failed: ${error instanceof Error ? error.message : String(error)}`,
                };
            }
        }
        if (args.json) process.stdout.write(JSON.stringify(report, null, 2) + '\n');
        else if (report.ok && report.backup && !report.backup.note) {
            process.stdout.write(
                `PASS verify ${basename(args.input)}: decrypts, backup payload validates ` +
                    `(schema v${report.backup.schemaVersion}, ${report.plaintextBytes} bytes). Nothing written.\n`,
            );
        } else if (report.ok) {
            process.stdout.write(
                `PASS verify ${basename(args.input)}: decrypts (${report.plaintextBytes} bytes). ${report.backup.note} Nothing written.\n`,
            );
        } else {
            process.stdout.write(`FAIL verify ${basename(args.input)}: ${report.backup.note}\n`);
        }
        return report.ok ? 0 : 1;
    } catch (error) {
        if (error?.usage) {
            process.stderr.write(`Usage error: ${error.message}\n`);
            return 2;
        }
        process.stderr.write(`FAIL: ${error instanceof Error ? error.message : String(error)}\n`);
        return 1;
    }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
    process.exitCode = await main(process.argv.slice(2));
}

export { main, parseArgs };
