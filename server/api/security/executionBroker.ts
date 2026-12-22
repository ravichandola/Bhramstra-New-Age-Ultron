import type { ManagedDispatch } from '../../../packages/api-contracts/src/executionPolicy.ts';

type SafeResult = { outcome: 'completed'; fields: Record<string, string | number | boolean | null> }
  | { outcome: 'blocked' | 'needs_attention'; reason: string };
export interface ManagedExecutionPorts {
  /** Loads through the assigned worker identity; only the opaque dispatch id comes from a queue. */
  load(jobId: string, signal: AbortSignal): Promise<ManagedDispatch | null>;
  /** Checks current actor membership, grant, approval, environment and policy, not cached claims. */
  authorize(job: ManagedDispatch, phase: 'claim' | 'secret' | 'dispatch', signal: AbortSignal): Promise<boolean>;
  checkDestination(url: string, signal: AbortSignal): Promise<boolean>;
  secret(job: ManagedDispatch, signal: AbortSignal): Promise<{ value: string; version: string } | null>;
  /** Trusted transport: public HTTPS, pinned address, no redirects/scripts/proxy or caller headers. */
  send(request: { url: string; method: string; headers: [string, string][] }, options: { signal: AbortSignal; redirects: false; maxResponseBytes: number }): Promise<string>;
  finish(jobId: string, result: SafeResult, secretVersion?: string): Promise<void>;
}

/** No retry: a network exception after handoff may represent a delivered write. */
export async function executeManagedJob(jobId: string, ports: ManagedExecutionPorts, signal: AbortSignal): Promise<SafeResult> {
  let handedOff = false;
  let version: string | undefined;
  let result: SafeResult;
  try {
    const job = await ports.load(jobId, signal);
    const allowed = async (phase: 'claim' | 'secret' | 'dispatch') => !signal.aborted && job !== null && await ports.authorize(job, phase, signal);
    if (!job || !await allowed('claim')) result = { outcome: 'blocked', reason: 'authorization_denied' };
    else {
      const approval = job.approval;
      const target = new URL(approval.url);
      if (target.protocol !== 'https:' || target.username || target.password || target.search || target.hash
        || !['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(approval.method)
        || !['Authorization', 'X-Api-Key'].includes(approval.injectionHeader)
        || !['', 'Bearer '].includes(approval.injectionPrefix)) {
        result = { outcome: 'blocked', reason: 'template_denied' };
      } else if (!await ports.checkDestination(approval.url, signal)) result = { outcome: 'blocked', reason: 'destination_denied' };
      else if (!await allowed('secret')) result = { outcome: 'blocked', reason: 'authorization_denied' };
      else {
        const secret = await ports.secret(job, signal);
        if (!secret || !secret.value || /[\r\n]/.test(secret.value)) result = { outcome: 'blocked', reason: 'secret_unavailable' };
        else if (!await allowed('dispatch')) result = { outcome: 'blocked', reason: 'authorization_denied' };
        else {
          version = secret.version;
          handedOff = true;
          const body = await ports.send({ url: approval.url, method: approval.method,
            headers: [[approval.injectionHeader, approval.injectionPrefix + secret.value]] },
          { signal, redirects: false, maxResponseBytes: 65_536 });
          if (Buffer.byteLength(body) > 65_536) result = { outcome: 'blocked', reason: 'response_omitted' };
          else {
            const parsed: unknown = JSON.parse(body);
            const fields: Record<string, string | number | boolean | null> = Object.create(null) as Record<string, string | number | boolean | null>;
            if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
              for (const [key, allowedValues] of Object.entries(approval.outputEnums)) {
                const value: unknown = Object.hasOwn(parsed, key) ? (parsed as Record<string, unknown>)[key] : undefined;
                if (allowedValues.some((candidate) => candidate === value)
                  && (value === null || ['string', 'number', 'boolean'].includes(typeof value))
                  && !JSON.stringify(value).includes(secret.value)) fields[key] = value as string | number | boolean | null;
              }
            }
            result = { outcome: 'completed', fields };
          }
        }
      }
    }
  } catch { result = { outcome: handedOff ? 'needs_attention' : 'blocked', reason: handedOff ? 'dispatch_ambiguous' : 'provider_unavailable' }; }
  await ports.finish(jobId, result, version);
  return result;
}
