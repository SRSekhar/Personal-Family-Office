export function generateLicenseInventory(pnpmStoreDirectory: string): Promise<string>;
export function generateLicenseInventoryReport(pnpmStoreDirectory: string): Promise<{
    markdown: string;
    reviewRequired: string[];
    unpinnedFlagged: string[];
}>;
