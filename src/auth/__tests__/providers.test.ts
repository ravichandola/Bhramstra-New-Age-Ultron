import type { User } from '@supabase/supabase-js';
import { describe, expect, it } from 'vitest';
import { profileFromUser } from '../providers';

const user = (over: Partial<User>): User =>
  ({ id: 'u1', aud: 'authenticated', created_at: '', app_metadata: {}, user_metadata: {}, ...over }) as User;

describe('profileFromUser', () => {
  it('reads the name and picture each provider sends', () => {
    expect(profileFromUser(user({ email: 'a@x.com', app_metadata: { provider: 'google' }, user_metadata: { full_name: 'Asha Rao', picture: 'p.png' } })))
      .toEqual({ id: 'u1', method: 'google', name: 'Asha Rao', email: 'a@x.com', avatarUrl: 'p.png' });
    expect(profileFromUser(user({ app_metadata: { provider: 'azure' }, user_metadata: { name: 'Dev Patel' } })).method).toBe('microsoft');
    expect(profileFromUser(user({ app_metadata: { provider: 'github' }, user_metadata: { user_name: 'devp', avatar_url: 'a.png' } })))
      .toMatchObject({ method: 'github', name: 'devp', avatarUrl: 'a.png' });
  });

  it('falls back to the email name for email accounts', () => {
    expect(profileFromUser(user({ email: 'ravi.k@shop.in', app_metadata: { provider: 'email' } }))).toMatchObject({ method: 'email', name: 'ravi.k' });
  });
});

describe('signInWithProvider start failures', () => {
  it('says which switch to turn on when Supabase has the provider off', async () => {
    const { vi } = await import('vitest');
    vi.resetModules();
    vi.doMock('../../backend/supabase', () => ({
      supabase: () => ({ auth: { signInWithOAuth: async () => ({ data: { url: 'https://x.supabase.co/auth/v1/authorize?provider=azure' }, error: null }) } }),
    }));
    (globalThis as { chrome?: unknown }).chrome = {
      identity: { getRedirectURL: () => 'https://id.chromiumapp.org/', launchWebAuthFlow: async () => { throw new Error('Authorization page could not be loaded.'); } },
    };
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ msg: 'Unsupported provider: provider is not enabled' }), { status: 400 })
    );
    const { signInWithProvider } = await import('../providers');
    await expect(signInWithProvider('microsoft')).rejects.toThrow('Microsoft sign-in is switched off. Turn it on in Supabase');
    fetchSpy.mockRestore();
    delete (globalThis as { chrome?: unknown }).chrome;
    vi.doUnmock('../../backend/supabase');
  });
});

describe('signInWithProvider while another window is open', () => {
  it('asks the person to close the earlier sign-in window', async () => {
    const { vi } = await import('vitest');
    vi.resetModules();
    vi.doMock('../../backend/supabase', () => ({
      supabase: () => ({ auth: { signInWithOAuth: async () => ({ data: { url: 'https://x.supabase.co/auth/v1/authorize?provider=azure' }, error: null }) } }),
    }));
    (globalThis as { chrome?: unknown }).chrome = {
      identity: { getRedirectURL: () => 'https://id.chromiumapp.org/', launchWebAuthFlow: async () => { throw new Error('Only one web auth flow is allowed at a time.'); } },
    };
    const { signInWithProvider } = await import('../providers');
    await expect(signInWithProvider('microsoft')).rejects.toThrow('A sign-in window is already open');
    delete (globalThis as { chrome?: unknown }).chrome;
    vi.doUnmock('../../backend/supabase');
  });
});
