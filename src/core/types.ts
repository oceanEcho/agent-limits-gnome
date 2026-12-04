/** Built-in ids are 'codex', 'cursor' and 'opencode-go'; agents.json may add any other. */
export type AgentId = string;

export interface LimitWindow {
    id: string;
    label: string;
    /** 0..100, may exceed 100 when the provider reports overage. */
    percent: number;
    /** Unix epoch, milliseconds. */
    resetsAt?: number;
    /** Length of the window, so that it started at `resetsAt - durationMs`. */
    durationMs?: number;
    limited: boolean;
}

export interface AgentLimits {
    agent: AgentId;
    plan?: string;
    windows: LimitWindow[];
    /**
     * True when windows are separate pools (exhausting one leaves the others usable),
     * so the panel shows each of them instead of only the worst one.
     */
    separatePools?: boolean;
    notes: string[];
    usageUrl?: string;
    /** When the underlying data was produced, epoch ms. */
    updatedAt: number;
}

export type FailureKind = 'not-installed' | 'unauthorized' | 'error';

export class ProviderError extends Error {
    constructor(readonly kind: FailureKind, message: string) {
        super(message);
        this.name = 'ProviderError';
    }
}

export interface AgentState {
    agent: AgentId;
    title: string;
    short: string;
    /** Last successful result, possibly from an earlier poll. */
    data?: AgentLimits;
    /** Set when the latest poll failed. */
    failure?: { kind: FailureKind; message: string };
    /** True when `data` is from an earlier poll because the latest one failed. */
    stale: boolean;
}
