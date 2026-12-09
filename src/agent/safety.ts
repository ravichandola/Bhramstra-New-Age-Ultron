/**
 * Controls the agent must not use without the tester's say-so. This is a text heuristic, so it errs on the side of
 * asking: a false alarm costs one click, a missed "Delete account" costs real data.
 */
const RISKY: Array<[RegExp, string]> = [
  [/\b(delete|remove|erase|destroy|discard|clear all|wipe|reset)\b/i, 'deletes or resets data'],
  [/\b(pay|payment|purchase|buy now|place (the )?order|checkout|check out|confirm order|subscribe|upgrade|donate|transfer|withdraw)\b/i, 'spends or moves money'],
  [/\b(log ?out|sign ?out)\b/i, 'ends the session'],
  [/\b(unsubscribe|deactivate|close account|cancel (my )?(plan|subscription|account)|terminate)\b/i, 'closes or cancels an account'],
  [/\b(send|publish|post|submit for approval|invite|share)\b/i, 'sends something to other people'],
];

export function classifyRisk(label: string): string | undefined {
  const text = label.trim();
  if (!text) return undefined;
  for (const [pattern, reason] of RISKY) {
    if (pattern.test(text)) return reason;
  }
  return undefined;
}

/**
 * True when `url` stays on the origin the run started on, or on one of the extra origins the tester allowed (the
 * sign-in provider's, for SSO). Non-http(s) targets are never in scope.
 */
export function isInScope(url: string, scopeOrigin: string, base?: string, extraOrigins: readonly string[] = []): boolean {
  try {
    const parsed = new URL(url, base);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    return parsed.origin === scopeOrigin || extraOrigins.includes(parsed.origin);
  } catch {
    return false;
  }
}
