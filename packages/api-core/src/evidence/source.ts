import { redactedExchangeSchema, type RedactedExchange } from '@bhramastra/api-contracts';

export type ExchangeSourceResult =
  | { status: 'ready'; exchanges: RedactedExchange[] }
  /** Nothing is connected: the extension capture (Browser platform C2) is off or not built. */
  | { status: 'needs_capture'; exchanges: [] }
  | { status: 'unavailable'; exchanges: [] };

/**
 * Where redacted exchanges of a recorded step come from. The real implementation lives in the extension and reads
 * the Browser platform capture core (C2) over the EVIDENCE_CANDIDATES bridge message. Until then the Console uses
 * the in-memory fake below. Implementations return redacted exchanges only: no bodies, cookies or authorization.
 */
export interface EvidenceExchangeSource {
  exchangesForStep(stepRef: string): Promise<ExchangeSourceResult>;
}

export interface FakeSourceOptions { connected?: boolean; exchanges?: RedactedExchange[] }

/** An in-memory source for tests and for the Console while C2 does not exist. Validates what it is given. */
export function createFakeExchangeSource(options: FakeSourceOptions = {}): EvidenceExchangeSource {
  const exchanges = (options.exchanges ?? []).map((e) => redactedExchangeSchema.parse(e));
  const connected = options.connected ?? false;
  return {
    async exchangesForStep(stepRef) {
      if (!connected) return { status: 'needs_capture', exchanges: [] };
      return { status: 'ready', exchanges: exchanges.filter((e) => e.stepRef === stepRef) };
    },
  };
}
