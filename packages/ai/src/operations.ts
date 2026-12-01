import type { AiClient, AiEnablementConfig, AiHealthStatus } from './contracts.js';
import type { AiRequestLogger, AiRequestOutcome } from './logging.js';
import { summarizeUsage, type AiUsageLedger, type UsageSummary } from './usage.js';

/**
 * One operator status object for the AI subsystem: enablement,
 * per-provider health, usage and cost visibility, and request-log
 * outcomes. It is a read-only view assembled from the pieces the
 * operator already has — it enables nothing and sends nothing.
 */
export interface AiOperationsSummary {
    readonly enabled: boolean;
    readonly enablement: AiEnablementConfig;
    readonly health: readonly AiHealthStatus[];
    readonly usage: UsageSummary;
    readonly loggedRequests: number;
    readonly loggedOutcomes: Readonly<Record<AiRequestOutcome, number>>;
    readonly droppedLogEntries: number;
}

export interface AiOperationsInputs {
    readonly client: AiClient;
    readonly enablement: AiEnablementConfig;
    readonly usageLedger: AiUsageLedger;
    readonly logger: AiRequestLogger;
}

/**
 * Assemble the operator status for AI. Health is fetched from the
 * client (whose `checkHealth` isolates a failing provider, so one
 * bad provider cannot hide the rest). Usage is the ledger's own
 * summary — cost appears only where pricing was registered.
 */
export async function summarizeAiOperations(
    inputs: AiOperationsInputs,
    signal?: AbortSignal,
): Promise<AiOperationsSummary> {
    const health = await inputs.client.checkHealth(signal);
    const entries = inputs.logger.entries();
    const loggedOutcomes: Record<AiRequestOutcome, number> = {
        success: 0,
        fallback: 0,
        failed: 0,
        rejected: 0,
    };
    for (const entry of entries) {
        loggedOutcomes[entry.outcome] += 1;
    }
    return {
        enabled: inputs.enablement.enabled,
        enablement: inputs.enablement,
        health,
        usage: summarizeUsage(inputs.usageLedger),
        loggedRequests: entries.length,
        loggedOutcomes,
        droppedLogEntries: inputs.logger.droppedEntries,
    };
}
