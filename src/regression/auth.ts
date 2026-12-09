import type { TestCase } from '../testcase/types';
import type { Suite } from './types';

export const PROFILE_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/i;

/** Stable profile name for an origin, e.g. https://staging.example.com:8443 -> staging.example.com_8443. */
export function profileForOrigin(origin: string): string | null {
  try {
    const url = new URL(origin);
    const name = `${url.hostname}${url.port ? `_${url.port}` : ''}`.toLowerCase().replace(/[^a-z0-9._-]/g, '-');
    return PROFILE_RE.test(name) ? name : null;
  } catch {
    return null;
  }
}

/** The address a login belongs to: the suite's base URL, else the address its first test case was recorded on. */
export function suiteOrigin(suite: Pick<Suite, 'baseUrl' | 'items'>, testCases: readonly TestCase[]): string | null {
  if (suite.baseUrl) return suite.baseUrl;
  const first = [...suite.items].sort((a, b) => a.order - b.order)[0];
  const session = testCases.find((t) => t.id === first?.testCaseId)?.recording?.session;
  const raw = session?.baseUrl ?? (session?.origin?.startsWith('http') ? session.origin : undefined);
  try {
    return raw ? new URL(raw).origin : null;
  } catch {
    return null;
  }
}
