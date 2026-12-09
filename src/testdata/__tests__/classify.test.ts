import { describe, expect, it } from 'vitest';
import { classifyValue, fieldNameOf } from '../classify';

describe('classifyValue', () => {
  it.each([
    ['4111 1111 1111 1111', 'Number', { kind: 'card', secret: true }],
    ['4111-1111-1111-1111', '', { kind: 'card', secret: true }],
    ['hunter2', 'API key', { kind: 'secret', secret: true }],
    ['482913', 'Verification code', { kind: 'otp', secret: true }],
    ['ravi@example.com', 'Email', { kind: 'email', secret: false }],
    ['+91 98765 43210', 'Contact', { kind: 'phone', secret: false }],
    ['98765 43210', 'Mobile number', { kind: 'phone', secret: false }],
    ['sk9aZ3kQp0LmN7vB2xC4dE6fG8', 'Field', { kind: 'token', secret: true }],
  ])('classifies %s', (value, field, expected) => {
    expect(classifyValue(value, field)).toEqual(expected);
  });

  it.each([
    ['4111 1111 1111 1112', 'Number'], // fails Luhn
    ['red shoes', 'Search'],
    ['482913', 'Quantity'], // digits but no OTP hint
    ['12345678', 'Order id'], // phone-length digits without a phone hint
    ['Ravi Kumar', 'Full name'],
  ])('leaves ordinary text alone: %s', (value, field) => {
    expect(classifyValue(value, field)).toBeNull();
  });
});

describe('fieldNameOf', () => {
  it('reads the field from recorder labels', () => {
    expect(fieldNameOf('Enter "a@b.co" in "Email address" text box')).toBe('Email address');
    expect(fieldNameOf('Click on "Pay" button')).toBe('');
  });
});
