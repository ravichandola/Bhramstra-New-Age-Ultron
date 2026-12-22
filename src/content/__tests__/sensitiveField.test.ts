import { describe, expect, it } from 'vitest';
import { fieldWords, isSensitiveFieldName } from '../sensitiveField';

describe('fieldWords', () => {
  it('splits punctuation, camelCase, acronyms and digits', () => {
    expect(fieldWords('shipping_city')).toEqual(['shipping', 'city']);
    expect(fieldWords('creditCardNumber')).toEqual(['credit', 'card', 'number']);
    expect(fieldWords('OTPInput')).toEqual(['otp', 'input']);
    expect(fieldWords('pin1 otp-2')).toEqual(['pin', '1', 'otp', '2']);
    expect(fieldWords('')).toEqual([]);
  });
});

describe('isSensitiveFieldName', () => {
  it.each(['user_pin', 'pin', 'cardNumber', 'card-number', 'otp1', 'OTPCode', 'cvv', 'ssn', 'api token', 'client_secret', 'password', 'ccnum', 'creditcard'])(
    'treats %s as secret',
    (name) => expect(isSensitiveFieldName(name)).toBe(true)
  );

  it.each(['shipping_city', 'shipping_address', 'pincode', 'mapping', 'opinion', 'spinner', 'description', 'shopping_list', 'cc_email', 'accountHolder'])(
    'treats %s as an ordinary field',
    (name) => expect(isSensitiveFieldName(name)).toBe(false)
  );

  it('looks at every hint it is given', () => {
    expect(isSensitiveFieldName('field_7', '', 'Card number')).toBe(true);
    expect(isSensitiveFieldName()).toBe(false);
  });
});
