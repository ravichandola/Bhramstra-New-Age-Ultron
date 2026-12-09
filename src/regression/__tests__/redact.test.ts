import { describe, expect, it } from 'vitest';
import { redactContext, redactSensitiveText, redactTypedValue } from '../redact';

describe('redactSensitiveText', () => {
  it('hides emails, tokens, secrets, cards, phones and URL credentials', () => {
    const out = redactSensitiveText(
      'user a.b+c@example.com password=hunter2 Bearer abcdefgh12345678 card 4111 1111 1111 1111 call +919876543210 https://u:p@x.io/?token=abc123&q=1'
    );
    expect(out).not.toMatch(/example\.com|hunter2|abcdefgh|4111|9876543210|u:p@|abc123/);
    expect(out).toContain('[email]');
    expect(out).toContain('q=1');
  });
  it('leaves ordinary text and non-card numbers alone, and is idempotent', () => {
    const text = 'Click Add to cart, order 1234567890123 total 42';
    expect(redactSensitiveText(text)).toBe(text);
    const once = redactSensitiveText('mail me@x.com pin: 1234');
    expect(redactSensitiveText(once)).toBe(once);
  });
});

describe('redactTypedValue', () => {
  it('decides by field first', () => {
    expect(redactTypedValue({ label: 'Password' }, 'x')).toBe('(hidden)');
    expect(redactTypedValue({ label: 'Work e-mail' }, 'anything')).toBe('[email]');
    expect(redactTypedValue({ label: 'Mobile number' }, '98')).toBe('[phone]');
    expect(redactTypedValue({ label: 'Card number' }, '1')).toBe('[card number]');
    expect(redactTypedValue({ label: 'Search' }, 'shoes')).toBe('shoes');
  });
});

describe('redactContext', () => {
  it('cleans every evidence field', () => {
    const c = redactContext({ url: 'https://a.io/?token=zzz', error: 'bad me@x.com', consoleErrors: ['secret=abc'], failedRequests: ['GET /?email=a@b.co'] });
    expect(JSON.stringify(c)).not.toMatch(/zzz|me@x|abc|a@b\.co/);
  });
});
