import type { ProviderContext } from './io.js';
import type { AgentId, AgentLimits } from './types.js';

export interface Provider {
    id: AgentId;
    title: string;
    /** Two-letter tag shown in the panel. */
    short: string;
    /** Throws ProviderError for expected failures. */
    fetch(ctx: ProviderContext): Promise<AgentLimits>;
}
