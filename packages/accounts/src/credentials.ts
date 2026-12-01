/**
 * Secure credential storage — interfaces only.
 *
 * The framework never stores a credential itself, never logs credential
 * material, and never puts credential material in a record, a sync run,
 * an error message or a backup. A connection stores only a
 * `CredentialReference`: an opaque handle minted by the platform's secure
 * store. The connector resolves the handle to material at call time, holds
 * it only for that request, and never returns it to a caller.
 *
 * The platform store is a host responsibility (OS keychain, encrypted
 * vault, or an operator-managed secret store). This package ships only a
 * fail-closed null store: until the host supplies a real store, creating
 * a provider connection that needs credentials throws instead of falling
 * back to a file, an environment variable or a database column.
 */

export interface CredentialReference {
    /** Opaque handle minted by the secure store. Not a secret, but meaningless outside the store that minted it. */
    readonly referenceId: string;
    /** What kind of material the reference points at, for example 'kite-access-token'. Never the material itself. */
    readonly kind: string;
    /** Canonical ISO-8601 UTC timestamp the material was stored. */
    readonly storedAt: string;
}

export interface StoreCredentialInput {
    readonly providerId: string;
    readonly connectionId: string;
    /** Kind of material, for example 'kite-access-token' or 'kite-api-secret'. */
    readonly kind: string;
    /** The secret material. The store must not log it, and must not return it except through `resolve`. */
    readonly material: string;
}

export interface SecureCredentialStore {
    store(input: StoreCredentialInput): Promise<CredentialReference>;
    resolve(reference: CredentialReference): Promise<string>;
    revoke(reference: CredentialReference): Promise<void>;
}

function requireCredentialReference(value: unknown, label: string): CredentialReference {
    if (typeof value !== 'object' || value === null) {
        throw new RangeError(`${label} must be a credential reference object.`);
    }
    const reference = value as CredentialReference;
    if (typeof reference.referenceId !== 'string' || reference.referenceId.trim().length === 0) {
        throw new RangeError(`${label} referenceId must be a non-empty string.`);
    }
    if (typeof reference.kind !== 'string' || reference.kind.trim().length === 0) {
        throw new RangeError(`${label} kind must be a non-empty string.`);
    }
    if (typeof reference.storedAt !== 'string' || Number.isNaN(Date.parse(reference.storedAt))) {
        throw new RangeError(`${label} storedAt must be a valid ISO-8601 timestamp.`);
    }
    return reference;
}

export function validateCredentialReference(value: unknown): CredentialReference {
    return requireCredentialReference(value, 'Credential reference');
}

export function isCredentialReference(value: unknown): value is CredentialReference {
    try {
        requireCredentialReference(value, 'Credential reference');
        return true;
    } catch {
        return false;
    }
}

const NULL_STORE_MESSAGE =
    'No secure credential store is configured. Connect a platform credential store (OS keychain or encrypted vault) before creating provider connections that need credentials; this product never falls back to storing credential material in a file, an environment variable or a database column.';

/**
 * Fail-closed credential store: every operation throws. A host that has
 * not wired a real secure store cannot accidentally persist a token
 * somewhere unsafe — connecting simply refuses.
 */
export function createNullCredentialStore(): SecureCredentialStore {
    return {
        store(): Promise<CredentialReference> {
            return Promise.reject(new RangeError(NULL_STORE_MESSAGE));
        },
        resolve(): Promise<string> {
            return Promise.reject(new RangeError(NULL_STORE_MESSAGE));
        },
        revoke(): Promise<void> {
            return Promise.reject(new RangeError(NULL_STORE_MESSAGE));
        },
    };
}
