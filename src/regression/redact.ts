/**
 * Redaction for regression reports. Emails, phone and card numbers, passwords, tokens and similar values are
 * replaced by a short label before they reach a report, a run result or the panel. Pure text work: no storage,
 * no network. Running it twice changes nothing.
 */
import type { RegressionResult } from './types';

/** Field names (labels, ids) whose value is a credential or a secret. The value is never shown. */
export const SENSITIVE_LABEL = /\b(password|passcode|passwd|pwd|secret|token|api[-_ ]?key|otp|one[- ]time|verification code|cvv|cvc|pin|ssn)\b/i;

/** Field names whose value is personal data. */
const EMAIL_LABEL = /\be-?mail\b/i;
const PHONE_LABEL = /\b(phone|mobile|tel(?:ephone)?|whatsapp)\b/i;
const CARD_LABEL = /\b(card|credit|debit|iban|account number|routing)\b/i;
const PERSONAL_LABEL = /\b(first name|last name|full name|surname|given name|date of birth|dob|birthday|address|street|postcode|zip|passport|national id)\b/i;

/** Personal or secret field names, for masking such fields in a screenshot. */
export const PII_LABEL = new RegExp(
  [SENSITIVE_LABEL, EMAIL_LABEL, PHONE_LABEL, CARD_LABEL, PERSONAL_LABEL].map((r) => r.source).join('|'),
  'i'
);

const SENSITIVE_PARAM = '(?:token|auth|authorization|key|api[-_]?key|apikey|secret|password|passwd|pwd|pass|sig|signature|code|session|sid|access[-_]?token|refresh[-_]?token|id[-_]?token|jwt|otp|csrf|email|phone)';

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/g;
const JWT = /\beyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}(?:\.[A-Za-z0-9_-]*)?/g;
const AUTH_HEADER = /\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi;
const URL_CREDENTIALS = /(\/\/)[^/\s:@]+:[^/\s@]+@/g;
const URL_PARAM = new RegExp(`([?&;]${SENSITIVE_PARAM}=)[^&\\s"'<>]+`, 'gi');
const KEYED = /\b(pass(?:word|wd|code)?|pwd|secret|token|api[-_ ]?key|access[-_ ]?key|otp|cvv|cvc|pin)(["']?\s*[:=]\s*["']?)(?!\[)([^\s"',;&]+)/gi;
const CARD_RUN = /\b(?:\d[ -]?){13,19}\b/g;
const SSN = /\b\d{3}-\d{2}-\d{4}\b/g;
const PHONE_INTL = /(?<![\w.])\+\d{10,14}(?![\w])/g;
const PHONE_SPACED = /(?<![\w.])(?:\+\d{1,3}[ -]?)?(?:\(\d{2,4}\)[ -]?|\d{2,5}[ -])\d{3,4}[ -]\d{3,5}(?![\w])/g;
const LONG_TOKEN = /\b[A-Za-z0-9_-]{32,}\b/g;

/** Luhn check, so a long number that is not a card (an id, a timestamp) is left alone. */
function luhn(digits: string): boolean {
  let sum = 0;
  let double = false;
  for (let i = digits.length - 1; i >= 0; i -= 1) {
    let n = digits.charCodeAt(i) - 48;
    if (double) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    sum += n;
    double = !double;
  }
  return sum % 10 === 0;
}

/** Replace sensitive values inside free text: emails, tokens, secrets, card, phone and id numbers, URL credentials. */
export function redactSensitiveText(text: string): string {
  if (!text) return text;
  return text
    .replace(URL_CREDENTIALS, '$1[credentials]@')
    .replace(URL_PARAM, '$1[redacted]')
    .replace(JWT, '[token]')
    .replace(AUTH_HEADER, '$1 [token]')
    .replace(KEYED, '$1$2[redacted]')
    .replace(EMAIL, '[email]')
    .replace(CARD_RUN, (run) => {
      const digits = run.replace(/\D/g, '');
      return digits.length >= 13 && digits.length <= 19 && luhn(digits) ? '[card number]' : run;
    })
    .replace(SSN, '[id number]')
    .replace(PHONE_INTL, '[phone]')
    .replace(PHONE_SPACED, '[phone]')
    .replace(LONG_TOKEN, (word) => (/\d/.test(word) && /[A-Za-z]/.test(word) ? '[token]' : word));
}

/**
 * What a report may say about a value typed into a field. The field decides first (a password box, an email
 * box), because a value alone does not always give it away; the text rules then catch the rest.
 */
export function redactTypedValue(field: { label: string; elementType?: string }, value: string): string {
  const name = field.label;
  if (field.elementType === 'password' || SENSITIVE_LABEL.test(name)) return '(hidden)';
  if (field.elementType === 'email' || EMAIL_LABEL.test(name)) return '[email]';
  if (field.elementType === 'tel' || PHONE_LABEL.test(name)) return '[phone]';
  if (CARD_LABEL.test(name)) return '[card number]';
  if (PERSONAL_LABEL.test(name)) return '[personal data]';
  return redactSensitiveText(value);
}

/** Evidence the failing spec saved next to its screenshot (see report.ts). */
interface ContextLike {
  url?: string;
  pages?: string[];
  error?: string;
  aria?: string;
  consoleErrors?: string[];
  failedRequests?: string[];
}

export function redactContext<T extends ContextLike>(ctx: T): T {
  const text = (v: string | undefined) => (v === undefined ? v : redactSensitiveText(v));
  const list = (v: string[] | undefined) => (v === undefined ? v : v.map(redactSensitiveText));
  const out = { ...ctx };
  if (ctx.url !== undefined) out.url = text(ctx.url);
  if (ctx.pages !== undefined) out.pages = list(ctx.pages);
  if (ctx.error !== undefined) out.error = text(ctx.error);
  if (ctx.aria !== undefined) out.aria = text(ctx.aria);
  if (ctx.consoleErrors !== undefined) out.consoleErrors = list(ctx.consoleErrors);
  if (ctx.failedRequests !== undefined) out.failedRequests = list(ctx.failedRequests);
  return out;
}

/** A result with every piece of text that came from the page or from a typed value redacted. */
export function redactResult(result: RegressionResult): RegressionResult {
  const out: RegressionResult = { ...result, title: redactSensitiveText(result.title) };
  if (result.failedStep) out.failedStep = redactSensitiveText(result.failedStep);
  if (result.error) out.error = redactSensitiveText(result.error);
  if (result.steps) {
    out.steps = result.steps.map((s) => ({
      ...s,
      title: redactSensitiveText(s.title),
      ...(s.action !== undefined ? { action: redactSensitiveText(s.action) } : {}),
      ...(s.data !== undefined ? { data: redactSensitiveText(s.data) } : {}),
      ...(s.expected !== undefined ? { expected: redactSensitiveText(s.expected) } : {}),
      ...(s.verify !== undefined ? { verify: redactSensitiveText(s.verify) } : {}),
    }));
  }
  if (result.healed) {
    out.healed = result.healed.map((h) => ({
      ...h,
      selector: redactSensitiveText(h.selector),
      ...(h.stepTitle !== undefined ? { stepTitle: redactSensitiveText(h.stepTitle) } : {}),
    }));
  }
  return out;
}
