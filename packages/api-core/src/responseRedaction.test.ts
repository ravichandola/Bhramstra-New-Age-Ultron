import { describe, expect, it } from 'vitest';
import { createResponseRedactor } from './responseRedaction.ts';

const request = { url: 'http://127.0.0.1/', headers: [] };

describe('Workbench response redaction (NFR-SEC-01)', () => {
  it('masks credential header values and preserves all original row positions and casing', () => {
    const headers: [string, string][] = [
      ['Set-Cookie', 'fixture=session-value'],
      ['X-Trace', 'trace-1'],
      ['set-cookie', 'another=another-session-value'],
      ['Proxy-Authorization', 'Basic fixture'],
      ['X-RefreshToken', 'fixture-refresh-token'],
      ['X-Trace', 'trace-2'],
    ];
    const redactor = createResponseRedactor(request, []);
    expect(redactor.headers(headers)).toEqual([
      ['Set-Cookie', '[redacted]'],
      ['X-Trace', 'trace-1'],
      ['set-cookie', '[redacted]'],
      ['Proxy-Authorization', '[redacted]'],
      ['X-RefreshToken', '[redacted]'],
      ['X-Trace', 'trace-2'],
    ]);
    expect(headers[0]?.[1]).toBe('fixture=session-value');
  });

  it('masks outgoing Bearer values, cookie values and decoded Basic credentials wherever they are echoed', () => {
    const basic = 'Zml4dHVyZS11c2VyOmZpeHR1cmUtcGFzcw==';
    const redactor = createResponseRedactor({
      ...request,
      headers: [
        ['Authorization', 'Bearer fixture-token'],
        ['Proxy-Authorization', `Basic ${basic}`],
        ['Cookie', 'session=fixture-session; preference="fixture-preference"'],
      ],
    }, []);
    expect(redactor.text(`Bearer fixture-token | fixture-token | Basic ${basic} | ${basic}`))
      .toBe('[redacted] | [redacted] | [redacted] | [redacted]');
    expect(redactor.text('fixture-user:fixture-pass fixture-pass fixture-session fixture-preference'))
      .toBe('[redacted] [redacted] [redacted] [redacted]');
  });

  it('masks repeated credential query values in their decoded and original wire forms', () => {
    const redactor = createResponseRedactor({
      ...request,
      url: 'http://127.0.0.1/?accessToken=fixture+first&accessToken=%66ixture%20second&query=keep',
    }, []);
    expect(redactor.headers([['Location', 'fixture first;%66ixture%20second;fixture second;keep']]))
      .toEqual([['Location', '[redacted];[redacted];[redacted];keep']]);
  });

  it('masks returned cookies and tokens reflected in an ordinary header and the body preview', () => {
    const headers: [string, string][] = [
      ['X-Echo', 'fixture-response-session fixture-response-token /public'],
      ['Set-Cookie', 'session="fixture-response-session"; Path=/public; SameSite=Lax'],
      ['X-Access-Token', 'fixture-response-token'],
    ];
    const redactor = createResponseRedactor(request, [], headers);
    expect(redactor.headers(headers)).toEqual([
      ['X-Echo', '[redacted] [redacted] /public'],
      ['Set-Cookie', '[redacted]'],
      ['X-Access-Token', '[redacted]'],
    ]);
    expect(redactor.text('fixture-response-token fixture-response-session /public Lax'))
      .toBe('[redacted] [redacted] /public Lax');
  });

  it('masks raw, URL escaped, form-encoded and JSON-escaped forms of a resolved value', () => {
    const secret = 'fixture "+/[]';
    const form = new URLSearchParams([['value', secret]]).toString().slice('value='.length);
    const redactor = createResponseRedactor(request, [secret, '']);
    expect(redactor.text([secret, encodeURIComponent(secret), form, JSON.stringify(secret).slice(1, -1)].join(' | ')))
      .toBe('[redacted] | [redacted] | [redacted] | [redacted]');
  });

  it('redacts a credential reflected into a response header name', () => {
    const redactor = createResponseRedactor(request, ['fixture-canary']);
    expect(redactor.headers([['X-fixture-canary', 'unrelated']])).toEqual([['X-[redacted]', 'unrelated']]);
  });

  it('masks overlaps between two known credentials', () => {
    const redactor = createResponseRedactor(request, ['fixture-abcd', 'abcde-finish']);
    expect(redactor.text('before fixture-abcde-finish after')).toBe('before [redacted] after');
  });

  it('masks a trailing credential prefix only when a preview was truncated', () => {
    const redactor = createResponseRedactor(request, ['fixture-secret']);
    expect(redactor.text('public fixture-se', true)).toBe('public [redacted]');
    expect(redactor.text('fixture-se', true)).toBe('[redacted]');
    expect(redactor.text('public fixture-se')).toBe('public fixture-se');
    expect(redactor.text('public information', true)).toBe('public information');
  });

  it('handles self-overlapping credential prefixes and a cut inside an encoded escape', () => {
    const redactor = createResponseRedactor(request, ['aaaab', 'fixture+private']);
    expect(redactor.text('safe aaaaa', true)).toBe('safe a[redacted]');
    expect(redactor.text('safe fixture%2', true)).toBe('safe [redacted]');
  });
});
