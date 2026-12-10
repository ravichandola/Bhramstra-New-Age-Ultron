// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  buildInviteEmail, escapeHtml, expiryDate, inviteSubject, inviteText, oneLine, safeHttpsUrl, type InviteDetails,
} from '../functions/_shared/inviteEmail';

const base: InviteDetails & { to: string } = {
  to: 'neha@acme.in',
  workspaceName: 'Acme QA',
  role: 'reviewer',
  inviterName: 'Ravi Chandola',
  expiresAt: '2026-12-17T10:00:00Z',
  installUrl: 'https://chromewebstore.google.com/detail/bhramastra/abc',
};

describe('invite email', () => {
  it('says who invited whom to which workspace and role, and how to join', () => {
    const mail = buildInviteEmail(base);
    expect(mail.to).toBe('neha@acme.in');
    expect(mail.subject).toBe('Ravi Chandola invited you to Acme QA on Bhramastra');
    for (const part of [mail.text, mail.html]) {
      expect(part).toContain('Ravi Chandola');
      expect(part).toContain('Acme QA');
      expect(part).toContain('Reviewer');
      expect(part).toContain('neha@acme.in');
      expect(part).toContain('https://chromewebstore.google.com/detail/bhramastra/abc');
      expect(part).toContain('17 December 2026');
      expect(part).toContain('Join Acme QA');
    }
    expect(mail.text).toContain('2. Open the Bhramastra side panel and sign in with this email address (neha@acme.in).');
  });

  it('escapes everything a person typed', () => {
    const mail = buildInviteEmail({
      ...base,
      to: 'x"><img src=x onerror=alert(1)>@acme.in',
      workspaceName: '<script>alert("ws")</script>',
      inviterName: `O'Brien & <b>Co</b>`,
    });
    expect(mail.html).not.toContain('<script>');
    expect(mail.html).not.toContain('<b>Co</b>');
    expect(mail.html).not.toContain('<img');
    expect(mail.html).toContain('&lt;script&gt;alert(&quot;ws&quot;)&lt;/script&gt;');
    expect(mail.html).toContain('O&#39;Brien &amp; &lt;b&gt;Co&lt;/b&gt;');
    // The text part is plain text, so it keeps the characters as typed.
    expect(mail.text).toContain(`O'Brien & <b>Co</b>`);
  });

  it('drops install links that are not https', () => {
    for (const bad of ['javascript:alert(1)', 'http://example.com', 'data:text/html,hi', 'not a url', '']) {
      const mail = buildInviteEmail({ ...base, installUrl: bad });
      expect(mail.html).not.toContain('href=');
      expect(mail.html).not.toContain('javascript:');
      expect(mail.text).toContain('ask Ravi Chandola for the install link');
    }
    expect(safeHttpsUrl(' https://example.com/x ')).toBe('https://example.com/x');
    expect(safeHttpsUrl('https://a.com/"><script>')).toBe('https://a.com/%22%3E%3Cscript%3E');
  });

  it('keeps names to one short line so they cannot break the subject', () => {
    expect(inviteSubject({ ...base, inviterName: 'Ravi\r\nBcc: evil@x.com' })).toBe('Ravi Bcc: evil@x.com invited you to Acme QA on Bhramastra');
    expect(oneLine('a'.repeat(200))).toHaveLength(80);
    expect(inviteSubject({ ...base, inviterName: '  ', workspaceName: '' })).toBe('Your workspace admin invited you to a Bhramastra workspace on Bhramastra');
  });

  it('writes one shared message when no address is given', () => {
    const text = inviteText({ ...base, to: undefined, role: 'tester', installUrl: null });
    expect(text).toContain('sign in with the email address this invite was sent to');
    expect(text).toContain('as Tester. You can record test cases and submit them for review.');
    expect(text).not.toContain('neha@acme.in');
  });

  it('escapes the five HTML characters and formats the expiry date', () => {
    expect(escapeHtml(`<a href="x">'&'</a>`)).toBe('&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;');
    expect(expiryDate('2026-01-05T00:00:00Z')).toBe('5 January 2026');
    expect(expiryDate('nonsense')).toBe('in 7 days');
  });
});
