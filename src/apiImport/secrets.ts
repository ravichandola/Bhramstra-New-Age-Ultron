/**
 * Credentials never leave an importer: whatever a preview, a saved case or an export shows has been through here.
 * A secret becomes a `{{name}}` placeholder that the tester fills in from their own environment.
 */
import { isObj } from './object';

const SECRET_NAME = /(authorization|cookie|token|secret|passw(or)?d|passwd|\bpwd\b|api[-_]?key|apikey|access[-_]?key|private[-_]?key|credential|signature|session[-_]?id|^session$|^sig$|^key$|^auth$)/i;
/** Short words that only count as a whole word, so that "businessName" is not read as an SSN. */
const SHORT_SECRET = /(^|[_-])(otp|pin|cvv|cvc|ssn)($|[_-])/i;

/** Values that look like credentials whatever their field is called. */
const SECRET_VALUE = /(eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]+|\b(sk|pk|rk)[-_](live|test|proj)?[-_]?[A-Za-z0-9]{16,}|\bgh[pousr]_[A-Za-z0-9]{20,}|\bAKIA[0-9A-Z]{16}\b|\bxox[abprs]-[A-Za-z0-9-]{10,}|\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,})/g;

const ONLY_PLACEHOLDERS = /^(\s*(Bearer|Basic|Token|ApiKey)?\s*\{\{[^{}]+\}\})+\s*$/i;

export const isSecretName = (name: string): boolean => SECRET_NAME.test(name) || SHORT_SECRET.test(name.replace(/([a-z0-9])([A-Z])/g, '$1_$2'));

export const placeholder = (name: string): string => `{{${name.replace(/[{}]/g, '').trim().replace(/\s+/g, '_') || 'value'}}}`;

/** Free text (names, descriptions, raw bodies) with credential-looking parts replaced. */
export function redactText(text: string): string {
  return text
    .replace(SECRET_VALUE, '{{secret}}')
    .replace(/(\/\/)[^/@\s]+:[^/@\s]+@/g, '$1')
    .replace(/([A-Za-z_-]*(?:passw(?:or)?d|secret|token|api[-_]?key)[A-Za-z_-]*["']?\s*[:=]\s*)(["'])(?!\{\{)[^"'\n]*\2/gi, '$1$2{{secret}}$2');
}

/** A named value, redacted by its name or by its shape. Objects and arrays are walked. */
export function redactValue(name: string, value: unknown, depth = 0): unknown {
  if (depth > 20) return '…';
  if (Array.isArray(value)) return value.map((item) => redactValue(name, item, depth + 1));
  if (isObj(value)) return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, redactValue(key, item, depth + 1)]));
  if (value === null || value === undefined || typeof value === 'boolean') return value;
  const text = String(value);
  if (isSecretName(name) && text !== '') return ONLY_PLACEHOLDERS.test(text) ? value : placeholder(name);
  return typeof value === 'string' ? redactText(value) : value;
}

export const redactStrings = (values: Record<string, string>): Record<string, string> =>
  Object.fromEntries(Object.entries(values).map(([name, value]) => [name, String(redactValue(name, value))]));
