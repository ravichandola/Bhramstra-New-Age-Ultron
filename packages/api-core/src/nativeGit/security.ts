import {
  isCredentialName,
  looksLikeCredentialLiteral,
  type GitFileFormat,
  type GitSecretFinding,
} from '@bhramastra/api-contracts';

const NON_VALUE_SECRET_KEYS = new Set([
  'secret',
  'secrets',
  'secretprefix',
  'secretname',
  'secretref',
  'secretkey',
  'secretslot',
  'blockhardcodedsecrets',
]);

const isSecretMetadataKey = (key: string): boolean => NON_VALUE_SECRET_KEYS.has(key.toLowerCase());

const filledValue = (value: unknown): value is string =>
  typeof value === 'string'
  && !/^(?:true|false|null)$/i.test(value.trim())
  && value
    .replace(/\{\{[^{}]*\}\}/g, '')
    .replace(/\b(?:bearer|basic|digest|token|env:[A-Z0-9_]+)\b/gi, '')
    .replace(/[\s"',;:(){}[\]]+/g, '') !== '';

function scanJsonNode(path: string, node: unknown, keyPath: string, out: GitSecretFinding[]): void {
  if (Array.isArray(node)) {
    node.forEach((item, index) => scanJsonNode(path, item, `${keyPath}[${index}]`, out));
    return;
  }
  if (typeof node === 'string') {
    if (looksLikeCredentialLiteral(node)) {
      out.push({
        path,
        key: keyPath.split('.').pop() ?? 'value',
        line: null,
        reason: 'Looks like a pasted credential. Replace with a {{variable}} or secret reference.',
      });
    }
    return;
  }
  if (!node || typeof node !== 'object') return;

  const record = node as Record<string, unknown>;
  if (typeof record.key === 'string' && typeof record.value === 'string' && isCredentialName(record.key) && filledValue(record.value)) {
    out.push({
      path,
      key: record.key,
      line: null,
      reason: `"${record.key}" looks like a credential name with a hardcoded value. Use a secret slot or {{variable}}.`,
    });
  }

  for (const [key, value] of Object.entries(record)) {
    if (key === 'value' && typeof value === 'string' && typeof record.key === 'string' && isCredentialName(record.key)) {
      continue;
    }
    // Skip the metadata label field of `{ key: "Accept", value: "application/json" }` rows
    // (their `value` is checked against `record.key` immediately above).
    if (key === 'key' && typeof record.value === 'string') {
      continue;
    }
    if (!isSecretMetadataKey(key) && isCredentialName(key) && filledValue(value)) {
      out.push({
        path,
        key,
        line: null,
        reason: `"${key}" looks like a credential name with a hardcoded value. Never commit secrets to Git.`,
      });
      continue;
    }
    scanJsonNode(path, value, keyPath ? `${keyPath}.${key}` : key, out);
  }
}

function unquoteYamlScalar(raw: string): string {
  const trimmed = raw.trim();
  if ((trimmed.startsWith('"') && trimmed.endsWith('"')) || (trimmed.startsWith("'") && trimmed.endsWith("'"))) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

/**
 * Scans human-readable YAML/JSON repo files for accidental secret values.
 * Never echoes the detected value in any finding message.
 */
export function scanFileForSecrets(
  path: string,
  content: string,
  format: GitFileFormat,
): GitSecretFinding[] {
  const findings: GitSecretFinding[] = [];
  if (format === 'json') {
    try {
      const parsed = JSON.parse(content);
      scanJsonNode(path, parsed, '', findings);
      return findings;
    } catch {
      // Fall through to line scanning when JSON is malformed mid-edit.
    }
  }

  const lines = content.replace(/\r\n/g, '\n').split('\n');
  let pendingKeyName: string | null = null;

  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i]!;
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;

    // Detect YAML key/value pairs inside lists: `- key: Authorization` followed by `value: Bearer ...`
    const pairKeyMatch = trimmed.match(/^(?:-\s+)?key:\s*(.+)$/);
    if (pairKeyMatch) {
      pendingKeyName = unquoteYamlScalar(pairKeyMatch[1]!);
      continue;
    }

    const kvMatch = trimmed.match(/^(?:-\s+)?["']?([A-Za-z0-9_.-]+)["']?:\s*(.+)$/);
    if (!kvMatch) {
      if (looksLikeCredentialLiteral(trimmed)) {
        findings.push({
          path,
          key: 'line',
          line: i + 1,
          reason: 'This line looks like a hardcoded credential or token.',
        });
      }
      continue;
    }

    const key = kvMatch[1]!;
    const value = unquoteYamlScalar(kvMatch[2]!);
    if (!value || value === '{}' || value === '[]' || value === '|' || value === '>') {
      pendingKeyName = null;
      continue;
    }

    if (key === 'value' && pendingKeyName && isCredentialName(pendingKeyName) && filledValue(value)) {
      findings.push({
        path,
        key: pendingKeyName,
        line: i + 1,
        reason: `"${pendingKeyName}" looks like a credential name with a hardcoded value. Use a {{variable}} or secret reference.`,
      });
      pendingKeyName = null;
      continue;
    }

    if (!isSecretMetadataKey(key) && isCredentialName(key) && filledValue(value)) {
      findings.push({
        path,
        key,
        line: i + 1,
        reason: `"${key}" looks like a credential name with a hardcoded value. Never commit secrets to Git.`,
      });
      pendingKeyName = null;
      continue;
    }

    if (looksLikeCredentialLiteral(value)) {
      findings.push({
        path,
        key,
        line: i + 1,
        reason: 'The value looks like a pasted credential or token. Use a secret reference instead.',
      });
    }
    pendingKeyName = null;
  }

  return findings;
}

/** Scans an entire map of repository files for secret leaks. */
export function scanFilesForSecrets(
  files: Record<string, { content: string; format: GitFileFormat }>,
): GitSecretFinding[] {
  const findings: GitSecretFinding[] = [];
  for (const path of Object.keys(files).sort()) {
    const file = files[path]!;
    findings.push(...scanFileForSecrets(path, file.content, file.format));
  }
  return findings;
}
