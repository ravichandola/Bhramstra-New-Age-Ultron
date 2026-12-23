/** Rule-based detection of typed values that should not live inline in an exported test. No AI involved. */

export type DataKind = 'email' | 'phone' | 'card' | 'otp' | 'token' | 'secret' | 'personal';

export interface Classification {
  kind: DataKind;
  /** Secrets are never written to an export; personal data keeps its recorded value as an overridable default. */
  secret: boolean;
}

const SECRET_HINT = /\b(password|passcode|secret|token|api[-_ ]?key|cvv|cvc|pin|ssn)\b/i;
const OTP_HINT = /\b(otp|one[- ]?time|verification|2fa|mfa|security code|auth(?:entication)? code)\b/i;
const PHONE_HINT = /\b(phone|mobile|tel(?:ephone)?|whatsapp)\b/i;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function passesLuhn(digits: string): boolean {
  let sum = 0;
  for (let i = 0; i < digits.length; i += 1) {
    let d = Number(digits[digits.length - 1 - i]);
    if (i % 2 === 1) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
  }
  return sum % 10 === 0;
}

/** The recorder's label shape is `Enter "<value>" in "<field>" <element type>`. */
export function fieldNameOf(label: string): string {
  return label.match(/ in "([^"]+)" [^"]*$/)?.[1] ?? '';
}

/** Returns null for ordinary text (search terms, names, free text) that should stay inline. */
export function classifyValue(value: string, field: string): Classification | null {
  const trimmed = value.trim();
  const digits = trimmed.replace(/[\s-]/g, '');
  if (/^\d{13,19}$/.test(digits) && passesLuhn(digits)) return { kind: 'card', secret: true };
  if (SECRET_HINT.test(field)) return { kind: 'secret', secret: true };
  if (/^\d{4,8}$/.test(trimmed) && OTP_HINT.test(field)) return { kind: 'otp', secret: true };
  if (EMAIL.test(trimmed)) return { kind: 'email', secret: false };
  const phoneDigits = trimmed.replace(/\D/g, '').length;
  if (/^\+?[\d\s().-]{7,20}$/.test(trimmed) && phoneDigits >= 7 && phoneDigits <= 15 && (PHONE_HINT.test(field) || trimmed.startsWith('+'))) {
    return { kind: 'phone', secret: false };
  }
  if (trimmed.length >= 24 && !/\s/.test(trimmed) && /[a-z]/i.test(trimmed) && /\d/.test(trimmed)) return { kind: 'token', secret: true };
  return null;
}
