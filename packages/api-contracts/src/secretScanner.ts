import { isCredentialName, looksLikeCredentialLiteral } from './credentialNames.ts';

export type SecretFindingClass =
  | 'authorization_header'
  | 'jwt_token'
  | 'vendor_api_key'
  | 'private_key'
  | 'url_userinfo'
  | 'credential_assignment';

export type SecretFindingConfidence = 'high' | 'uncertain';
export type SecretFindingAction = 'block' | 'warn' | 'excepted';

export interface SecretScanFinding {
  /** Safe field path or line locator only. Never contains the matched value. */
  location: string;
  findingClass: SecretFindingClass;
  confidence: SecretFindingConfidence;
  action: SecretFindingAction;
  /** Suggested vault reference placeholder to replace the value. */
  replacement: string;
  message: string;
}

export interface SecretScanException {
  location: string;
  findingClass: SecretFindingClass;
  /** ISO-8601 UTC expiry timestamp. Expired exceptions never suppress findings. */
  expiresAt: string;
}

export interface SecretScanResult {
  allowed: boolean;
  blockedCount: number;
  warningCount: number;
  findings: SecretScanFinding[];
}

const REFERENCE_ONLY = /\{\{[^{}]*\}\}/g;
const PRIVATE_KEY_HEADER = /-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY-----/;
const URL_USERINFO = /\bhttps?:\/\/[^/\s:@]+:[^/\s@]+@/i;
const AUTHORIZATION_LITERAL = /\b(?:bearer|basic|digest)\s+[A-Za-z0-9._~+/=-]{8,}/i;
const JWT_LITERAL = /\beyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]*/;
const VENDOR_KEY_LITERAL =
  /\b(?:sk-[A-Za-z0-9]{16,}|(?:sk|pk|rk)_(?:live|test)_[A-Za-z0-9]{8,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|xox[abprs]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16}|AIza[A-Za-z0-9_-]{30,})/;

const SAFE_META_KEYS = new Set([
  'secret',
  'secrets',
  'secretname',
  'secretref',
  'secretkey',
  'secretslot',
  'secretprefix',
  'blockhardcodedsecrets',
  'key',
  'name',
  'label',
  'description',
  'reason',
  'findingclass',
]);

const NON_SECRET_PLACEHOLDER = /^(?:true|false|null|none|undefined|\*{3,}|\[redacted\]|<[^>]+>)$/i;

/** Builds a safe `{{secret.NAME}}` vault reference from a field path or key name. */
export function suggestVaultReference(location: string): string {
  const leaf = location.split(/[.[\]/:\s]+/).filter(Boolean).pop() ?? 'API_CREDENTIAL';
  const normalized = leaf.replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '').toUpperCase();
  const safe = normalized && /^[A-Z]/.test(normalized) ? normalized : `SECRET_${normalized || 'VALUE'}`;
  return `{{secret.${safe.slice(0, 64)}}}`;
}

function safeLocationLabel(location: string): string {
  const cleaned = location.replace(/[\r\n\t\x00-\x1f]/g, '').trim();
  return cleaned.slice(0, 160) || 'root';
}

function isPlaceholderOnly(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed || NON_SECRET_PLACEHOLDER.test(trimmed)) return true;
  const stripped = trimmed
    .replace(REFERENCE_ONLY, '')
    .replace(/\b(?:bearer|basic|digest|env:[A-Z0-9_]+)\b/gi, '')
    .replace(/[\s"',;:(){}[\]]+/g, '');
  return stripped === '';
}

function detectLiteralClass(value: string): { findingClass: SecretFindingClass; confidence: SecretFindingConfidence } | null {
  const plain = value.replace(REFERENCE_ONLY, '');
  if (!plain.trim()) return null;
  if (PRIVATE_KEY_HEADER.test(plain)) return { findingClass: 'private_key', confidence: 'high' };
  if (URL_USERINFO.test(plain)) return { findingClass: 'url_userinfo', confidence: 'high' };
  if (VENDOR_KEY_LITERAL.test(plain)) return { findingClass: 'vendor_api_key', confidence: 'high' };
  if (JWT_LITERAL.test(plain)) return { findingClass: 'jwt_token', confidence: 'high' };
  if (AUTHORIZATION_LITERAL.test(plain)) return { findingClass: 'authorization_header', confidence: 'high' };
  if (looksLikeCredentialLiteral(value)) return { findingClass: 'vendor_api_key', confidence: 'high' };
  return null;
}

function isExcepted(
  location: string,
  findingClass: SecretFindingClass,
  exceptions: readonly SecretScanException[],
  nowMs: number,
): boolean {
  return exceptions.some((entry) => {
    if (entry.location !== location || entry.findingClass !== findingClass) return false;
    const expiry = Date.parse(entry.expiresAt);
    return Number.isFinite(expiry) && expiry > nowMs;
  });
}

function pushFinding(
  out: SecretScanFinding[],
  rawLocation: string,
  findingClass: SecretFindingClass,
  confidence: SecretFindingConfidence,
  exceptions: readonly SecretScanException[],
  nowMs: number,
): void {
  const location = safeLocationLabel(rawLocation);
  const replacement = suggestVaultReference(location);
  const excepted = isExcepted(location, findingClass, exceptions, nowMs);
  const action: SecretFindingAction = excepted ? 'excepted' : confidence === 'high' ? 'block' : 'warn';
  const label = findingClass.replace(/_/g, ' ');
  out.push({
    location,
    findingClass,
    confidence,
    action,
    replacement,
    message:
      action === 'excepted'
        ? `Excepted ${label} finding at ${location}.`
        : action === 'block'
          ? `Blocked possible ${label} at ${location}. Replace with ${replacement}.`
          : `Review credential-named field at ${location}. Replace with ${replacement} if it holds a real value.`,
  });
}

function scanNode(
  node: unknown,
  path: string,
  out: SecretScanFinding[],
  exceptions: readonly SecretScanException[],
  nowMs: number,
): void {
  if (out.length >= 100) return;
  if (typeof node === 'string') {
    const detected = detectLiteralClass(node);
    if (detected) pushFinding(out, path, detected.findingClass, detected.confidence, exceptions, nowMs);
    return;
  }
  if (Array.isArray(node)) {
    for (let i = 0; i < node.length; i++) {
      scanNode(node[i], `${path}[${i}]`, out, exceptions, nowMs);
      if (out.length >= 100) return;
    }
    return;
  }
  if (!node || typeof node !== 'object') return;

  const record = node as Record<string, unknown>;
  // Handle key/value rows common in Postman, OpenAPI, environments, and headers arrays.
  if (typeof record.key === 'string' && typeof record.value === 'string' && isCredentialName(record.key)) {
    const rowPath = path ? `${path}.${record.key}` : record.key;
    const detected = detectLiteralClass(record.value);
    if (detected) {
      pushFinding(out, rowPath, detected.findingClass, detected.confidence, exceptions, nowMs);
    } else if (!isPlaceholderOnly(record.value)) {
      pushFinding(out, rowPath, 'credential_assignment', 'uncertain', exceptions, nowMs);
    }
  }

  for (const [key, value] of Object.entries(record)) {
    if (out.length >= 100) return;
    if (key === 'value' && typeof value === 'string' && typeof record.key === 'string' && isCredentialName(record.key)) {
      continue;
    }
    if (key === 'key' && typeof record.value === 'string') {
      continue;
    }
    const childPath = path ? `${path}.${key}` : key;
    if (typeof value === 'string') {
      const detected = detectLiteralClass(value);
      if (detected) {
        pushFinding(out, childPath, detected.findingClass, detected.confidence, exceptions, nowMs);
        continue;
      }
      if (!SAFE_META_KEYS.has(key.toLowerCase()) && isCredentialName(key) && !isPlaceholderOnly(value)) {
        pushFinding(out, childPath, 'credential_assignment', 'uncertain', exceptions, nowMs);
        continue;
      }
      continue;
    }
    scanNode(value, childPath, out, exceptions, nowMs);
  }
}

export interface SecretScanOptions {
  /** Base location prefix (for example a file path or export name). */
  source?: string;
  /** Narrowly reviewed expiring synthetic exceptions. */
  exceptions?: readonly SecretScanException[];
  /** Injectable clock for deterministic expiry tests. */
  now?: () => number;
}

/**
 * Offline secret scanner covering JSON structures (Postman, OpenAPI, environments, datasets, AI drafts)
 * and raw text (cURL, scripts, YAML, exports). Never echoes matched values and never calls external services.
 */
export function scanPayloadForSecrets(payload: unknown, options: SecretScanOptions = {}): SecretScanResult {
  const source = options.source ? safeLocationLabel(options.source) : '';
  const exceptions = options.exceptions ?? [];
  const nowMs = (options.now ?? Date.now)();
  const findings: SecretScanFinding[] = [];

  if (typeof payload === 'string') {
    let parsedJson = false;
    const trimmed = payload.trim();
    if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
      try {
        scanNode(JSON.parse(trimmed), source, findings, exceptions, nowMs);
        parsedJson = true;
      } catch {
        // Fall through to line-based scanning for malformed drafts or cURL fragments.
      }
    }
    if (!parsedJson) {
      const lines = payload.replace(/\r\n/g, '\n').split('\n');
      for (let i = 0; i < lines.length && findings.length < 100; i++) {
        const line = lines[i]!;
        const lineLoc = source ? `${source}:L${i + 1}` : `line:${i + 1}`;
        const detected = detectLiteralClass(line);
        if (detected) {
          pushFinding(findings, lineLoc, detected.findingClass, detected.confidence, exceptions, nowMs);
          continue;
        }
        const kv = /^\s*(?:-\s*|export\s+)?["']?([A-Za-z0-9_.-]+)["']?\s*[:=]\s*["']?([^"'\s#]+)["']?/.exec(line);
        if (kv && !SAFE_META_KEYS.has(kv[1]!.toLowerCase()) && isCredentialName(kv[1]!) && !isPlaceholderOnly(kv[2]!)) {
          const fieldLoc = source ? `${source}:${kv[1]!}` : `line:${i + 1}.${kv[1]!}`;
          pushFinding(findings, fieldLoc, 'credential_assignment', 'uncertain', exceptions, nowMs);
        }
      }
    }
  } else {
    scanNode(payload, source, findings, exceptions, nowMs);
  }

  const blockedCount = findings.filter((f) => f.action === 'block').length;
  const warningCount = findings.filter((f) => f.action === 'warn').length;
  return {
    allowed: blockedCount === 0,
    blockedCount,
    warningCount,
    findings,
  };
}
