import { describe, expect, it } from 'vitest';
import { stepPrompt } from '../playbook';
import { isInScope } from '../safety';
import { SSO_PROVIDERS, ssoGuidance, ssoOrigins } from '../sso';

const obs = { url: 'https://app.test/', title: 'T', elements: [], headings: [], messages: [], textExcerpt: '', content: [], truncated: false };

describe('single sign-on scope', () => {
  it('lets a run visit the chosen provider and nothing else', () => {
    const extra = ssoOrigins('microsoft');
    expect(isInScope('https://login.microsoftonline.com/common/oauth2', 'https://app.test', undefined, extra)).toBe(true);
    expect(isInScope('https://accounts.google.com/signin', 'https://app.test', undefined, extra)).toBe(false);
    expect(isInScope('https://evil.test/', 'https://app.test', undefined, extra)).toBe(false);
    expect(isInScope('https://login.microsoftonline.com/', 'https://app.test')).toBe(false);
  });

  it('names the provider origins for all three supported providers', () => {
    expect(ssoOrigins('github')).toContain('https://github.com');
    expect(ssoOrigins('google')).toContain('https://accounts.google.com');
    expect(SSO_PROVIDERS).toEqual(['microsoft', 'github', 'google']);
  });
});

describe('single sign-on guidance', () => {
  const secrets = { username: 'real@user.com', password: 'hunter2' };

  it('teaches each provider flow with placeholders only', () => {
    for (const provider of SSO_PROVIDERS) {
      const text = ssoGuidance(provider, secrets);
      expect(text).toContain('{{username}}');
      expect(text).toContain('{{password}}');
      expect(text).not.toContain('hunter2');
      expect(text).not.toContain('real@user.com');
      expect(text).toContain('second factor');
    }
  });

  it('does not tell the model to sign in when no credentials were given', () => {
    expect(ssoGuidance('google', {})).toContain('do not try to sign in');
  });

  it('is part of the step prompt only when SSO is chosen', () => {
    const base = { observation: obs, recent: [], bugTitles: [], skipped: [], stepsLeft: 5 };
    expect(stepPrompt({ ...base, secrets, sso: 'github' })).toContain('GitHub single sign-on');
    expect(stepPrompt({ ...base, secrets })).not.toContain('single sign-on');
  });
});
