/**
 * Whether a field's name, id or label says it holds a secret. Matched on whole words, so `user_pin`, `cardNumber` and
 * `otp1` count while `shipping_city`, `mapping` and `pincode` (a postal code) do not. A false match is not harmless:
 * the value is masked, so the replay types nothing into an ordinary field.
 */
const SENSITIVE_WORDS = new Set([
  'password', 'passwd', 'passcode', 'pwd', 'otp', 'pin', 'cvv', 'cvc', 'csc', 'ssn', 'secret', 'token',
  'card', 'credit', 'creditcard', 'cardnumber', 'cardno', 'ccnum', 'ccnumber',
]);

/**
 * Unambiguous secret fragments for all-lowercase compound names with no separator (such as `newpassword`,
 * `clientsecret`, `apitoken`, `creditcardnumber`, `otpcode`, `userpin`). Short substring traps (`pin`, `card`, `otp`)
 * stay whole-word only, so `shipping_city`, `pincode`, `mapping`, `discard` and `spotprice` remain ordinary.
 */
const SENSITIVE_FRAGMENTS = [
  'password', 'passwd', 'passcode', 'secret', 'token', 'cvv', 'cvc', 'ssn',
  'creditcard', 'debitcard', 'cardnum', 'cardno', 'ccnum',
  'otpcode', 'smsotp', 'emailotp', 'userpin', 'atmpin', 'loginpin', 'txnpin', 'cardpin',
];

const SAFE_WORDS = new Set(['secretary', 'secretariat']);

/** Lower-case words of an attribute value: split on punctuation, camelCase and letter/digit boundaries. */
export function fieldWords(text: string): string[] {
  return text
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .replace(/([a-zA-Z])(\d)|(\d)([a-zA-Z])/g, (_m, a, b, c, d) => (a ? `${a} ${b}` : `${c} ${d}`))
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

function isSensitiveWord(word: string): boolean {
  if (SENSITIVE_WORDS.has(word)) return true;
  if (SAFE_WORDS.has(word)) return false;
  return SENSITIVE_FRAGMENTS.some((fragment) => word.includes(fragment));
}

export function isSensitiveFieldName(...hints: readonly string[]): boolean {
  return hints.some((hint) => fieldWords(hint).some(isSensitiveWord));
}
