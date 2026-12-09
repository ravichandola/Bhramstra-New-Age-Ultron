export type LlmErrorKind = 'auth' | 'rate-limit' | 'quota' | 'bad-request' | 'server' | 'network' | 'bad-output';

export class AgentLlmError extends Error {
  constructor(
    readonly kind: LlmErrorKind,
    message: string,
    readonly status?: number
  ) {
    super(message);
    this.name = 'AgentLlmError';
  }
}

export function errorFromStatus(status: number, provider: string, detail: string): AgentLlmError {
  const tail = detail ? ` (${detail.slice(0, 160)})` : '';
  if (status === 401 || status === 403) return new AgentLlmError('auth', `${provider} rejected this API key${tail}`, status);
  if (status === 429) return new AgentLlmError('rate-limit', `${provider} rate limit or quota reached. Wait a moment and retry${tail}`, status);
  if (status >= 500) return new AgentLlmError('server', `${provider} is having trouble right now${tail}`, status);
  return new AgentLlmError('bad-request', `${provider} refused the request${tail}`, status);
}
