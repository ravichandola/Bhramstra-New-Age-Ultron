/**
 * Failure fingerprinting for Jira duplicate detection.
 * Normalizes the first line of the error by stripping numbers, UUIDs/IDs, and timestamps.
 */

export function normalizeErrorLine(error: string): string {
  const firstLine = error.split(/\r?\n/)[0] ?? '';
  return firstLine
    .replace(/\d{4}-\d{2}-\d{2}[T\s]\d{2}:\d{2}:\d{2}(\.\d+)?Z?/g, '<time>')
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '<uuid>')
    .replace(/\d+/g, '<n>')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

export async function testCaseFailureFingerprint(input: {
  testCaseId: string;
  failedStep: string;
  error: string;
}): Promise<string> {
  const raw = ['tc', input.testCaseId, input.failedStep.trim(), normalizeErrorLine(input.error)].join('\n');
  return sha256Hex(raw);
}

export async function sessionFailureFingerprint(input: {
  origin: string;
  path: string;
  expectationOrStep: string;
  error: string;
}): Promise<string> {
  const raw = ['session', input.origin.trim(), input.path.trim(), input.expectationOrStep.trim(), normalizeErrorLine(input.error)].join('\n');
  return sha256Hex(raw);
}
