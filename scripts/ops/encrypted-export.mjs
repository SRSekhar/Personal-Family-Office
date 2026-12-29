#!/usr/bin/env node
import { protectNewFile } from '../security/private-file.mjs';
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
 * - Derived key, passphrase, plaintext (in the CLI paths that own
 *   it), ciphertext and header buffers are zeroed after use. The
 *   passphrase itself arrives as a string (environment/prompt),
 *   which JavaScript cannot zero; only its Buffer copies are.
 *
 * Fail-closed behaviour:
 * - Wrong passphrase or any tampering: generic authentication
 *   failure, no output file is created or left behind.
 * - Existing output files are never overwritten without --force,
 *   and input and output must never be the same file (by path,
 *   symlink, or hard link), even with --force.
 * - Outputs are written atomically (temp file in the same
 *   directory, fsync, rename) with mode 0600.
 * - KDF parameters in a presented envelope are bounds-checked
 *   before derivation — memory AND total work (N*r*p) — so a
 *   hostile envelope cannot force unbounded memory/CPU work.
 * - Unknown envelope/header fields are refused: the format is
 *   closed, so nothing can be smuggled past the AAD binding.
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
import { open, readFile, realpath, rename, rm, stat } from 'node:fs/promises';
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
    maxMemoryBytes: 256 * 1024 * 1024,
    // Total scrypt work is proportional to N*r*p; bounding memory
    // alone (128*N*r) still allowed p=8 to multiply CPU eightfold.
    // 2^22 is 4x the work of the parameters this tool writes
    // (2^17 * 8 * 1), leaving headroom for a future strengthening
    // without letting a hostile envelope burn unbounded CPU.
    maxWork: 4194304,
};
// Portable exports are capped by the 10 MiB workspace payload limit;
// allow generous headroom but refuse absurd inputs rather than
// buffering unbounded data.
const MAX_PLAINTEXT_BYTES = 256 * 1024 * 1024;
// Base64 expands by 4/3; allow that plus header slack, refuse more
// before buffering an envelope file.
const MAX_ENVELOPE_BYTES = Math.ceil((MAX_PLAINTEXT_BYTES * 4) / 3) + 1024 * 1024;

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
    const passphraseBytes = Buffer.from(passphrase, 'utf8');
    try {
        return await scryptAsync(passphraseBytes, salt, KDF.keyBytes, {
            N: params.N,
            r: params.r,
            p: params.p,
            maxmem: Math.max(64 * 1024 * 1024, memory + 32 * 1024 * 1024),
        });
    } finally {
        passphraseBytes.fill(0);
    }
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
    const aad = headerAad(header);
    let ciphertext = null;
    try {
        const cipher = createCipheriv('aes-256-gcm', key, nonce, { authTagLength: TAG_BYTES });
        cipher.setAAD(aad);
        ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
        return {
            ...header,
            cipher: { ...header.cipher, tag: cipher.getAuthTag().toString('base64') },
            ciphertext: ciphertext.toString('base64'),
        };
    } finally {
        key.fill(0);
        aad.fill(0);
        salt.fill(0);
        nonce.fill(0);
        ciphertext?.fill(0);
    }
}

function decodeBase64(value, label, expectedBytes = null) {
    // Canonical base64 proven by decode/re-encode round-trip (the
    // decoder alone is lenient about whitespace, padding and the
    // URL-safe alphabet, and a regex cannot reject non-canonical
    // trailing bits).
    if (typeof value !== 'string' || value.length === 0 || value.length % 4 !== 0) {
        throw new EncryptedExportError(`Envelope ${label} is malformed.`);
    }
    const bytes = Buffer.from(value, 'base64');
    if (bytes.toString('base64') !== value) {
        bytes.fill(0);
        throw new EncryptedExportError(`Envelope ${label} is malformed.`);
    }
    if (expectedBytes !== null && bytes.byteLength !== expectedBytes) {
        bytes.fill(0);
        throw new EncryptedExportError(`Envelope ${label} has an unexpected length.`);
    }
    return bytes;
}

const ENVELOPE_FIELDS = new Set(['format', 'version', 'createdAt', 'kdf', 'cipher', 'ciphertext']);
const KDF_FIELDS = new Set(['name', 'N', 'r', 'p', 'salt']);
const CIPHER_FIELDS = new Set(['name', 'nonce', 'tag']);

function rejectUnknownFields(record, allowed, label) {
    for (const key of Object.keys(record)) {
        if (!allowed.has(key)) {
            throw new EncryptedExportError(`Envelope ${label} has unknown field ${key}.`);
        }
    }
}

function validateEnvelope(envelope) {
    if (!envelope || typeof envelope !== 'object' || Array.isArray(envelope)) {
        throw new EncryptedExportError('Envelope is not a JSON object.');
    }
    rejectUnknownFields(envelope, ENVELOPE_FIELDS, 'envelope');
    if (envelope.format !== ENCRYPTED_EXPORT_FORMAT) {
        throw new EncryptedExportError('Not a PFO OS encrypted export.');
    }
    if (envelope.version !== ENCRYPTED_EXPORT_VERSION) {
        throw new EncryptedExportError(
            `Unsupported encrypted-export version ${String(envelope.version)}.`,
        );
    }
    if (
        typeof envelope.createdAt !== 'string' ||
        Number.isNaN(Date.parse(envelope.createdAt)) ||
        new Date(envelope.createdAt).toISOString() !== envelope.createdAt
    ) {
        throw new EncryptedExportError('Envelope createdAt is malformed.');
    }
    const { kdf, cipher } = envelope;
    if (
        !kdf ||
        typeof kdf !== 'object' ||
        Array.isArray(kdf) ||
        kdf.name !== 'scrypt' ||
        !cipher ||
        typeof cipher !== 'object' ||
        Array.isArray(cipher) ||
        cipher.name !== 'aes-256-gcm'
    ) {
        throw new EncryptedExportError('Envelope declares an unsupported KDF or cipher.');
    }
    rejectUnknownFields(kdf, KDF_FIELDS, 'kdf');
    rejectUnknownFields(cipher, CIPHER_FIELDS, 'cipher');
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
        128 * N * r > KDF_BOUNDS.maxMemoryBytes ||
        N * r * p > KDF_BOUNDS.maxWork
    ) {
        throw new EncryptedExportError('Envelope KDF parameters are outside accepted bounds.');
    }
    const decoded = {};
    try {
        decoded.salt = decodeBase64(kdf.salt, 'salt', KDF.saltBytes);
        decoded.nonce = decodeBase64(cipher.nonce, 'nonce', NONCE_BYTES);
        decoded.tag = decodeBase64(cipher.tag, 'auth tag', TAG_BYTES);
        decoded.ciphertext = decodeBase64(envelope.ciphertext, 'ciphertext');
    } catch (error) {
        for (const bytes of Object.values(decoded)) bytes.fill(0);
        throw error;
    }
    return decoded;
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
        salt.fill(0);
        nonce.fill(0);
        tag.fill(0);
        ciphertext.fill(0);
        throw new EncryptedExportError('Envelope exceeds the encrypted-export size limit.');
    }
    const key = await deriveKey(passphrase, salt, envelope.kdf);
    const aad = headerAad(envelope);
    try {
        const decipher = createDecipheriv('aes-256-gcm', key, nonce, {
            authTagLength: TAG_BYTES,
        });
        decipher.setAAD(aad);
        decipher.setAuthTag(tag);
        return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    } catch {
        throw new EncryptedExportError(
            'Decryption failed: wrong passphrase or the export has been tampered with.',
        );
    } finally {
        key.fill(0);
        aad.fill(0);
        salt.fill(0);
        nonce.fill(0);
        tag.fill(0);
        ciphertext.fill(0);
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
        protectNewFile(temporary);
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

// Argument values are never echoed back in usage errors: a value
// after '=' may be a passphrase pasted by mistake, and stderr ends
// up in logs. Only the flag name is shown.
function redactArgument(arg) {
    const equals = arg.indexOf('=');
    return equals === -1 ? arg : `${arg.slice(0, equals)}=<redacted>`;
}

function parseArgs(argv) {
    const [command, ...rest] = argv;
    if (command === undefined || ['help', '--help', '-h'].includes(command)) {
        throw usageError('help');
    }
    if (!['encrypt', 'decrypt', 'verify'].includes(command)) {
        throw usageError('Unknown command. Run with --help for usage.');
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
        else if (arg === '--passphrase' || arg.startsWith('--passphrase=')) {
            throw usageError(
                '--passphrase is refused: passphrases must not appear in process listings. Use --passphrase-env or the interactive prompt.',
            );
        } else if (arg.startsWith('--')) {
            throw usageError(`Unknown argument: ${redactArgument(arg)}`);
        } else throw usageError('Unknown argument.');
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

async function assertDistinctInputOutput(input, output) {
    const refuse = () => {
        throw new EncryptedExportError(
            `Input and output are the same file (${basename(input)}); refusing to overwrite the input.`,
        );
    };
    if (resolve(input) === resolve(output)) refuse();
    const [inputDetails, outputDetails] = await Promise.all([
        stat(input).catch(() => null),
        stat(output).catch(() => null),
    ]);
    if (
        inputDetails &&
        outputDetails &&
        inputDetails.dev === outputDetails.dev &&
        inputDetails.ino !== 0 &&
        inputDetails.ino === outputDetails.ino
    ) {
        refuse();
    }
    // Symlink aliases whose stat identity is unavailable (ino 0 on
    // some platforms) still resolve to one canonical path.
    const [inputReal, outputReal] = await Promise.all([
        realpath(input).catch(() => null),
        realpath(output).catch(() => null),
    ]);
    if (inputReal !== null && inputReal === outputReal) refuse();
}

async function readEnvelope(path) {
    let text;
    try {
        const details = await stat(path);
        if (!details.isFile() || details.size > MAX_ENVELOPE_BYTES) {
            throw new EncryptedExportError('Input exceeds the encrypted-export size limit.');
        }
        text = await readFile(path, 'utf8');
    } catch (error) {
        if (error instanceof EncryptedExportError) throw error;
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

/**
 * Inspect decrypted plaintext for `verify`: a portable backup is
 * validated with the restore validator; other plaintext (non-JSON,
 * or JSON that is not a backup) is a successful decrypt-only drill.
 * Only a SyntaxError from parsing the plaintext itself means "not
 * JSON" — a SyntaxError (or any error) from loading or running the
 * validator is a validation failure, never a pass.
 */
export async function inspectVerifiedPlaintext(
    plaintext,
    loadBackupValidator = () => import('../../apps/dashboard/backup.js'),
) {
    let payload;
    try {
        payload = JSON.parse(plaintext.toString('utf8'));
    } catch (error) {
        if (error instanceof SyntaxError) {
            return {
                ok: false,
                backup: { note: 'Plaintext is not JSON; decrypted but NOT a restorable backup. Verify FAILED.' },
            };
        }
        return {
            ok: false,
            backup: {
                note: `Decrypted, but backup validation failed: ${error instanceof Error ? error.message : String(error)}`,
            },
        };
    }
    if (
        !payload ||
        typeof payload !== 'object' ||
        Array.isArray(payload) ||
        !('schemaVersion' in payload)
    ) {
        return {
            ok: false,
            backup: {
                note: 'Plaintext is JSON but not a portable workspace backup; verify FAILED.',
            },
        };
    }
    if (plaintext.length > 32 * 1024 * 1024) {
        return { ok: false, backup: { note: 'Decrypted backup exceeds the 32 MiB restore cap; verify FAILED.' } };
    }
    try {
        const { validateBackupPayload, summarizeValidatedBackup } = await loadBackupValidator();
        // Expected currency is the workspace currency, fixed — never
        // the payload's own claim, which would validate any currency
        // against itself.
        const validated = validateBackupPayload(payload, 'INR');
        return {
            ok: true,
            backup: {
                schemaVersion: payload.schemaVersion,
                ...summarizeValidatedBackup(validated),
            },
        };
    } catch (error) {
        return {
            ok: false,
            backup: {
                note: `Decrypted, but backup validation failed: ${error instanceof Error ? error.message : String(error)}`,
            },
        };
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
        if (args.output) await assertDistinctInputOutput(args.input, args.output);
        if (args.command === 'encrypt') {
            const details = await stat(args.input).catch(() => null);
            if (!details?.isFile() || details.size > MAX_PLAINTEXT_BYTES) {
                throw new EncryptedExportError(
                    'Input is missing or exceeds the encrypted-export size limit.',
                );
            }
            const plaintext = await readFile(args.input);
            const plaintextBytes = plaintext.byteLength;
            try {
                const passphrase = await obtainPassphrase(args.passphraseEnv, { confirm: true });
                const envelope = await encryptBytes(plaintext, passphrase);
                await writeAtomically(
                    args.output,
                    Buffer.from(JSON.stringify(envelope, null, 2) + '\n', 'utf8'),
                    { force: args.force },
                );
            } finally {
                plaintext.fill(0);
            }
            process.stdout.write(
                `Encrypted ${basename(args.input)} (${plaintextBytes} bytes) -> ${basename(args.output)}. ` +
                    'Store the passphrase separately; without it this export cannot be recovered.\n',
            );
            return 0;
        }
        const envelope = await readEnvelope(args.input);
        const passphrase = await obtainPassphrase(args.passphraseEnv, { confirm: false });
        const plaintext = await decryptEnvelope(envelope, passphrase);
        if (args.command === 'decrypt') {
            const plaintextBytes = plaintext.byteLength;
            try {
                await writeAtomically(args.output, plaintext, { force: args.force });
            } finally {
                plaintext.fill(0);
            }
            process.stdout.write(
                `Decrypted ${basename(args.input)} -> ${basename(args.output)} (${plaintextBytes} bytes). ` +
                    'The plaintext is unencrypted household data; protect or delete it after restore.\n',
            );
            return 0;
        }
        // verify: in-memory restore drill, writes nothing.
        const inspected = await inspectVerifiedPlaintext(plaintext);
        const report = {
            ok: inspected.ok,
            format: envelope.format,
            version: envelope.version,
            createdAt: envelope.createdAt,
            plaintextBytes: plaintext.byteLength,
            backup: inspected.backup,
        };
        plaintext.fill(0);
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
