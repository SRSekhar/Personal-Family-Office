import { Buffer } from 'node:buffer';
import { createHash, timingSafeEqual } from 'node:crypto';

/** @param {unknown} value @returns {value is Record<string, unknown>} */
export function isPlainObject(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Verify one store document's own internal checksum. The five
 * stores use three envelope shapes, all SHA-256 over canonical
 * JSON: {version, checksum, state} (workforce, committee,
 * automation), {version, accounts, checksum} (paper) and
 * {version, watchlist, checksum} (research watchlist). Returns
 * true only when the envelope shape, version and checksum all
 * verify; structural validation of the state itself remains each
 * store's own load path, which fails closed on next startup.
 * @param {string} storeId
 * @param {Buffer} bytes
 * @param {(value: unknown) => string} canonicalJson
 */
export function verifyEnvelope(storeId, bytes, canonicalJson) {
    /** @type {unknown} */
    let document;
    try {
        document = JSON.parse(bytes.toString('utf8'));
    } catch {
        return false;
    }
    if (!isPlainObject(document) || document['version'] !== 1
        || typeof document['checksum'] !== 'string'
        || !/^[0-9a-f]{64}$/u.test(document['checksum'])) {
        return false;
    }
    let payload;
    if (storeId === 'paperPortfolios') {
        if (Object.keys(document).sort().join(',') !== 'accounts,checksum,version'
            || !Array.isArray(document['accounts'])) return false;
        payload = { version: document['version'], accounts: document['accounts'] };
    } else if (storeId === 'researchWatchlist') {
        if (Object.keys(document).sort().join(',') !== 'checksum,version,watchlist'
            || !isPlainObject(document['watchlist'])) return false;
        payload = { version: document['version'], watchlist: document['watchlist'] };
    } else {
        if (Object.keys(document).sort().join(',') !== 'checksum,state,version'
            || !isPlainObject(document['state'])) return false;
        payload = document['state'];
    }
    const expected = Buffer.from(
        createHash('sha256').update(canonicalJson(payload), 'utf8').digest('hex'),
        'utf8',
    );
    const actual = Buffer.from(document['checksum'], 'utf8');
    return expected.length === actual.length && timingSafeEqual(expected, actual);
}
