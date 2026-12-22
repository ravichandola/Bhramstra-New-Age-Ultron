const credentialName = /(?:^|[-_.])(?:[a-z]*(?:token|secret)|xapikey|apikey|auth|authorization|cookie|credentials?|password|passwd|pwd|secret|token|api[-_]?key|key|signature|sig|jwt|bearer|session|sid|otp|pin)(?:$|[-_.])/i;

/** True for a header, query or variable name that normally carries a credential (Authorization, X-Api-Key, apiToken). */
export function isCredentialName(name: string): boolean {
  const separated = name.replace(/([a-z0-9])([A-Z])/g, '$1-$2').replace(/([A-Z])([A-Z][a-z])/g, '$1-$2');
  return credentialName.test(separated);
}

const referenceOnly = /\{\{[^{}]*\}\}/g;
const authorizationValue = /\b(?:bearer|basic|digest)\s+[A-Za-z0-9._~+/=-]{8,}/i;
const jwt = /\beyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]*/;
const vendorKey = /\b(?:sk-[A-Za-z0-9]{16,}|(?:sk|pk|rk)_(?:live|test)_[A-Za-z0-9]{8,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|xox[abprs]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16}|AIza[A-Za-z0-9_-]{30,})/;

/**
 * True when text looks like a pasted credential value (an Authorization value, a JWT, a well-known key format).
 * `{{name}}` references are ignored, so a check can say `Bearer {{token}}`. A guard, not proof: the rule is that
 * saved requests carry names, never values.
 */
export function looksLikeCredentialLiteral(text: string): boolean {
  const plain = text.replace(referenceOnly, '');
  return authorizationValue.test(plain) || jwt.test(plain) || vendorKey.test(plain);
}
