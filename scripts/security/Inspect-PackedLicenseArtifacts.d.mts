export const PINNED_LICENSE_PACKAGES: ReadonlyArray<readonly [string, string]>;
export const PINNED_LICENSE_PACKAGE_SPECS: ReadonlySet<string>;
export function lockfileIntegrityFor(
    lockfileText: string,
    name: string,
    version: string,
): string | null;
