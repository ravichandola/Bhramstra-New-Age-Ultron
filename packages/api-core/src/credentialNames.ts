const credentialName = /(?:^|[-_.])(?:[a-z]*(?:token|secret)|xapikey|apikey|auth|authorization|cookie|credentials?|password|passwd|pwd|secret|token|api[-_]?key|key|signature|sig|jwt|bearer|session|sid|otp|pin)(?:$|[-_.])/i;

/** True for a header, query or variable name that normally carries a credential (Authorization, X-Api-Key, apiToken). */
export function isCredentialName(name: string): boolean {
  const separated = name.replace(/([a-z0-9])([A-Z])/g, '$1-$2').replace(/([A-Z])([A-Z][a-z])/g, '$1-$2');
  return credentialName.test(separated);
}
